/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { replyTo, writer, type WriterOptions } from './comments';
import { type Box, Desk } from './desk';
import { h, scopeOf } from './dom';
import { currentLines, follow, hunkInstead, type Spot } from './follow';
import type { NewComment, ReviewComment, ReviewData, ReviewHost, ReviewThread, Side } from './host';
import { inlineText } from './markdown';
import { type Change, leadOf, type Passage, type Review, rowsFor, threadsFor } from './model';

/** A comment being written in a change: the name of its slot, and its line unless the reader has to choose one. */
export interface OpenComment { what: string; line?: { side: Side; line: number } }

/** What writing needs from the screen around it. */
export interface WritingContext {
	host: ReviewHost;
	root(): HTMLElement;
	data(): ReviewData;
	review(): Review;
	view(): 'tour' | 'files';
	/** Draw these changes again. */
	redraw(changes: Change[]): void;
	/** Put the focus on a change or a paragraph, when a box there is gone. */
	focus(on: { change?: Change; passage?: Passage }): void;
	refuse(why: string): void;
	posted(thread: ReviewThread): void;
	replied(thread: ReviewThread, comment: ReviewComment): void;
	commented(state: 'started' | 'posted' | 'given up', on: string): void;
}

/** A comment on lines of code. */
interface LineBox extends Box {
	kind: 'line';
	id: string;
	/** The lines, and the state of the review their numbers belong to. */
	spot: Spot;
	review: Review;
	/** The lines are gone: the reader has to choose again, in this hunk if there is still one. */
	asks: boolean;
	home?: Change;
	show(): void;
}

interface ReplyBox extends Box {
	kind: 'reply';
	thread: ReviewThread;
	where: string;
}

/** A comment on a paragraph. */
interface TextBox extends Box {
	kind: 'text';
	passage: string;
	asks: boolean;
	quote: string;
	show(): void;
}

/** Where a change is, for a reply in it: the same after most updates. */
export const whereOf = (c: Change): string => c.passage ? `${c.passage.id}|${c.edit}` : c.edit;

export const STALE = 'The pull request no longer has this line as it is shown here. All changes (a) has the present lines.';

/**
 * Every comment and reply being written. The texts themselves are kept by the
 * `Desk`; here is what each is about, also after an update of the tour.
 */
export class Writing {
	readonly desk: Desk;
	private boxes: (LineBox | ReplyBox | TextBox)[] = [];
	private count = 0;

	constructor(private readonly ctx: WritingContext) {
		this.desk = new Desk(() => ctx.root());
	}

	private get lines(): LineBox[] {
		return this.boxes.filter((b): b is LineBox => b.kind === 'line');
	}

	// ------------------------------------------------------------ for the drawing

	in(change: Change): OpenComment[] {
		return this.lines.filter(b => (b.asks ? b.home : b.spot.change) === change)
			.map(b => ({ what: b.id, line: b.asks ? undefined : { side: b.spot.side, line: b.spot.endLine } }));
	}

	busy(change: Change): boolean {
		const threads = () => [...threadsFor(change, this.ctx.data().threads ?? []).values()].flat();
		return this.in(change).length > 0 || this.boxes.some(b => b.kind === 'reply'
			&& (b.where === whereOf(change) || !this.placeOf(b) && threads().some(t => t.id === b.thread.id)));
	}

	/** The paragraphs with something open. */
	passages(): Passage[] {
		return this.boxes.flatMap(b => this.placeOf(b) ?? []);
	}

	private placeOf(b: LineBox | ReplyBox | TextBox): Passage | undefined {
		const { passages, changes } = this.ctx.review();
		return b.kind === 'line' ? (b.asks ? b.home : b.spot.change)?.passage
			: b.kind === 'text' ? passages.find(p => p.id === b.passage)
				: changes.find(c => whereOf(c) === b.where)?.passage ?? passages.find(p => p.id === b.where);
	}

	// ------------------------------------------------------------ after an update

	/** The tour or the pull request is another one now: find for each text what it is about. */
	follow(): void {
		const now = this.ctx.review();
		for (const b of this.boxes) {
			if (b.kind === 'line') {
				// What was not found before is looked for again: the tour may only have been broken for a moment.
				const found = follow(b.spot, b.review, now);
				if (found) {
					b.spot = found;
					b.review = now;
				}
				b.asks = !found;
				b.home = found ? undefined : hunkInstead(b.spot.change, b.spot.change.passage ? now.changes : now.files.flatMap(f => f.changes));
				b.show();
			} else if (b.kind === 'text') {
				b.asks = !now.passages.some(p => p.id === b.passage && p.source);
				b.show();
			}
		}
	}

	// ------------------------------------------------------------ opening

	/** Go on with what is open in a hunk. False when nothing is. */
	goOn(change: Change): boolean {
		const mine = this.lines.filter(b => (b.asks ? b.home : b.spot.change) === change);
		const box = mine.find(b => b === this.desk.active) ?? mine[mine.length - 1];
		box?.area.focus({ preventScroll: true });
		return !!box;
	}

	/** Write about these lines. `chosen`: the reader pointed at them, and does not only want to comment on the hunk. */
	onLines(spot: Spot, chosen: boolean): Box | undefined {
		if (!currentLines(this.ctx.review(), spot)) {
			this.ctx.refuse(STALE);
			return undefined;
		}
		const { change } = spot;
		const { file, previousFile } = change.hunk;
		const { active } = this.desk;
		// A text that asks for its line gets this one.
		const asking = this.lines.filter(b => b.asks && (b.home ? chosen && [file, previousFile].includes(b.spot.change.hunk.file) : true));
		const here = this.lines.filter(b => !b.asks && b.spot.change === change);
		const box = asking.find(b => b === active) ?? asking[0] ?? here.find(b => b === active) ?? here[here.length - 1] ?? this.lineBox(spot);
		this.put(box, spot);
		return box;
	}

	private put(box: LineBox, spot: Spot): void {
		const before = box.asks ? box.home : box.spot.change;
		box.spot = spot;
		box.review = this.ctx.review();
		box.asks = false;
		box.home = undefined;
		box.show();
		this.ctx.redraw([...new Set([...before ? [before] : [], spot.change])]);
	}

	private lineBox(spot: Spot): LineBox {
		const { hunk } = spot.change;
		const say = h('p', { class: 'ctr-writer-asks', role: 'alert' });
		const quote = h('code', { class: 'ctr-writer-quote' });
		const number = (which: 'startLine' | 'endLine', label: string) => {
			const input = h('input', { type: 'number', min: 1, 'aria-label': label });
			input.addEventListener('change', () => {
				const n = parseInt(input.value, 10);
				const change = box.asks ? box.home : box.spot.change;
				if (!(n > 0) || !change) {
					box.show();
					return;
				}
				const other = box.asks ? n : box.spot[which === 'startLine' ? 'endLine' : 'startLine'];
				const wanted = { change, side: box.spot.side, startLine: which === 'startLine' ? n : Math.min(n, other), endLine: which === 'endLine' ? n : Math.max(n, other) };
				if (currentLines(this.ctx.review(), wanted)) {
					this.put(box, wanted);
				} else {
					this.ctx.refuse(STALE);
					box.show();
				}
			});
			return input;
		};
		const first = number('startLine', 'First line');
		const last = number('endLine', 'Last line');
		const side = document.createTextNode('');
		const now = document.createTextNode('');
		const numbers = h('div', { class: 'ctr-writer-lines' }, side, first, ' to ', last, now);
		const box: LineBox = {
			...this.write({
				label: `Comment on ${hunk.file}`, submit: 'Comment', about: h('div', {}, say, quote, numbers),
				send: async body => {
					const { change, side } = box.spot;
					const lines = !box.asks && currentLines(this.ctx.review(), box.spot);
					if (!lines) {
						throw new Error('choose its line first.');
					}
					const target: NewComment = {
						file: side === 'old' ? change.hunk.previousFile ?? change.hunk.file : change.hunk.file,
						previousFile: change.hunk.previousFile, side, ...lines, body,
					};
					const thread = await this.ctx.host.postComment!(target);
					this.ctx.commented('posted', `${target.file}:${target.endLine}`);
					this.close(box, () => this.ctx.posted(thread));
				},
				cancel: () => {
					this.ctx.commented('given up', `${box.spot.change.hunk.file}:${box.spot.endLine}`);
					this.close(box);
				},
			}),
			kind: 'line', id: `lines ${++this.count}`, spot, review: this.ctx.review(), asks: false,
			place: () => ({ what: box.id, where: '' }),
			homeless: () => box.asks && !box.home,
			show: () => {
				const { startLine, endLine } = box.spot;
				box.allow(!box.asks);
				say.hidden = quote.hidden = !box.asks;
				numbers.hidden = box.asks && !box.home;
				const text = !box.asks ? '' : `The ${startLine === endLine ? 'line this was about is' : 'lines this was about are'} gone or changed. ${box.home ? 'Click the number of the line it is about now, or write it here.' : `Click the number of the line it is about now. It was in ${box.spot.change.hunk.file}.`}`;
				if (say.textContent !== text) {
					say.textContent = text;
				}
				quote.textContent = rowsFor(box.spot.change.hunk).filter(r => { const n = box.spot.side === 'new' ? r.new : r.old; return n !== undefined && n >= startLine && n <= endLine; }).slice(0, 3).map(r => r.text).join('\n');
				side.data = box.spot.side === 'old' ? 'Removed lines ' : 'Lines ';
				const at = box.asks ? undefined : currentLines(this.ctx.review(), box.spot);
				now.data = at && at.endLine !== endLine ? ` (now ${at.startLine} to ${at.endLine})` : '';
				const active = scopeOf(box.form).activeElement;
				for (const [input, n] of [[first, startLine], [last, endLine]] as const) {
					const value = box.asks ? '' : String(n);
					// Not under the hands of somebody typing a number.
					if (input.dataset.n !== value || input !== active) {
						input.value = input.dataset.n = value;
					}
				}
			},
		};
		this.open(box);
		this.ctx.commented('started', `${hunk.file}:${spot.endLine}`);
		return box;
	}

	reply(thread: ReviewThread, where: string): void {
		const open = this.boxes.find(b => b.kind === 'reply' && b.thread.id === thread.id && b.where === where);
		if (open) {
			open.area.focus();
			return;
		}
		const on = `${thread.file}:${thread.endLine}`;
		const view = this.ctx.view();
		const present = () => (this.ctx.data().threads ?? []).find(t => t.id === box.thread.id);
		const [first] = thread.comments;
		const box: ReplyBox = {
			...this.write({
				label: 'Reply', submit: 'Reply',
				about: h('p', { class: 'ctr-writer-asks ctr-writer-only-tray' }, `Reply to ${first?.author ?? 'a comment'} on ${on}, which is not shown here any more: `, h('q', {}, (first?.body ?? '').slice(0, 120))),
				send: async body => {
					const to = present() ?? box.thread;
					const comment = await this.ctx.host.reply!(to, body);
					this.ctx.commented('posted', on);
					// By now there may be a newer list of threads.
					this.close(box, () => this.ctx.replied(present() ?? to, comment));
				},
				cancel: () => {
					this.ctx.commented('given up', on);
					this.close(box);
				},
			}),
			kind: 'reply', thread, where,
			place: () => ({ what: replyTo(thread.id), where }),
			homeless: () => !present() || this.ctx.view() === view,
		};
		this.open(box);
		this.ctx.commented('started', on);
		this.desk.keep(() => { });
		box.area.focus();
	}

	onText(p: Passage): void {
		const texts = this.boxes.filter((b): b is TextBox => b.kind === 'text');
		const box = texts.find(b => !b.asks && b.passage === p.id) ?? texts.find(b => b.asks) ?? this.textBox(p);
		box.passage = p.id;
		box.asks = false;
		box.quote = inlineText(leadOf(p));
		box.show();
		this.desk.keep(() => { });
		box.area.focus();
	}

	private textBox(p: Passage): TextBox {
		const say = h('p', { class: 'ctr-writer-asks', role: 'alert' });
		const box: TextBox = {
			...this.write({
				label: 'Comment on this paragraph', submit: 'Comment', about: say,
				send: async body => {
					const { tourFile } = this.ctx.data();
					const source = this.ctx.review().passages.find(x => x.id === box.passage)?.source;
					if (!tourFile || !source || box.asks) {
						throw new Error('choose its paragraph first.');
					}
					const thread = await this.ctx.host.postComment!({ file: tourFile, side: 'new', ...source, body });
					this.ctx.commented('posted', box.passage);
					this.close(box, () => this.ctx.posted(thread));
				},
				cancel: () => {
					this.ctx.commented('given up', box.passage);
					this.close(box);
				},
			}),
			kind: 'text', passage: p.id, asks: false, quote: '',
			place: () => ({ what: `text ${box.passage}`, where: '' }),
			homeless: () => box.asks || this.ctx.view() === 'tour',
			show: () => {
				box.allow(!box.asks);
				say.hidden = !box.asks;
				const text = box.asks ? `The paragraph this was about is gone or changed. Press Shift+C at the one it is about now, or its button. It was: \u201c${box.quote}\u201d` : '';
				if (say.textContent !== text) {
					say.textContent = text;
				}
			},
		};
		this.open(box);
		this.ctx.commented('started', p.id);
		return box;
	}

	// ------------------------------------------------------------ closing

	private write(o: WriterOptions) {
		return writer({
			...o, send: async body => {
				const off = this.ctx.data().unavailable?.comments;
				if (off) {
					throw new Error(off);
				}
				await o.send(body);
			}
		});
	}

	private open(box: LineBox | ReplyBox | TextBox): void {
		this.boxes.push(box);
		this.desk.add(box);
	}

	/** Sent or dropped. */
	private close(box: LineBox | ReplyBox | TextBox, then?: () => void): void {
		if (!this.boxes.includes(box)) {
			// Dropped while it was on its way.
			then?.();
			return;
		}
		const active = scopeOf(this.ctx.root()).activeElement;
		// Somebody who goes on writing elsewhere is left alone.
		const inside = !active || active === document.body || box.form.contains(active);
		const change = box.kind === 'line' ? box.asks ? box.home : box.spot.change : box.kind === 'reply' ? this.ctx.review().changes.find(c => whereOf(c) === box.where) : undefined;
		const place = this.placeOf(box);
		this.boxes = this.boxes.filter(b => b !== box);
		this.desk.remove(box);
		this.ctx.redraw(change ? [change] : []);
		then?.();
		if (inside) {
			this.ctx.focus({ change, passage: place });
		}
	}
}
