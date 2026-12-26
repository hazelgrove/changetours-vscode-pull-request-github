/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { type CommentContext, threadElement } from './comments';
import { h, icon, plural, scopeOf } from './dom';
import { languageOf, splitTokens, startState, type Token, tokenizeLine } from './highlight';
import type { ReviewHost, ReviewNote, ReviewThread, Side } from './host';
import { type LinkActions, parseInline, renderInline } from './markdown';
import { type Change, isOpen, isPiece, isViewed, type Row, rowsFor, segments, type SideLine, stretches, threadsFor } from './model';
import { noteElement } from './notes';
import { type Range, toRanges } from './reading';
import type { OpenComment } from './writing';

/** Height of a line of code; the same in review.css. */
export const LINE = 20;
/** Lines drawn at once. */
const CHUNK = 60;
const MORE = 20;

/** Draws what is near the visible part and drops it again when it is far. */
export class Drawer {
	private readonly items = new Map<Element, { draw(): void; clear(): void; drawn: boolean }>();
	private readonly observer: IntersectionObserver;

	constructor(root: HTMLElement) {
		this.observer = new IntersectionObserver(entries => {
			for (const e of entries) {
				const item = this.items.get(e.target);
				if (item && item.drawn !== e.isIntersecting) {
					item.drawn = e.isIntersecting;
					if (e.isIntersecting) {
						item.draw();
					} else {
						item.clear();
					}
				}
			}
		}, { root, rootMargin: '1200px 0px' });
	}

	watch(el: Element, draw: () => void, clear: () => void = () => { }): void {
		this.items.set(el, { draw, clear, drawn: false });
		this.observer.observe(el);
	}

	/** Draw now, without waiting for the next frame. */
	draw(el: Element): void {
		const item = this.items.get(el);
		if (item && !item.drawn) {
			item.drawn = true;
			item.draw();
		}
	}

	forget(within: Element): void {
		for (const el of [...this.items.keys()]) {
			if (within.contains(el)) {
				this.items.delete(el);
				this.observer.unobserve(el);
			}
		}
	}

	stop(): void {
		this.observer.disconnect();
		this.items.clear();
	}
}

/** What a change needs from the screen around it. */
export interface ChangeContext extends CommentContext {
	host: ReviewHost;
	drawer: Drawer;
	links: LinkActions;
	viewed: ReadonlySet<string>;
	threads(): ReviewThread[];
	/** Findings with a row in this change; `home` where it is counted. */
	notesOn(change: Change): { note: ReviewNote; row: number; home: boolean }[];
	/** The short name of a file. */
	nameOf(file: string): string;
	unavailable(): { comments?: string; files?: string };
	/** Folds opened by hand, by change; kept when a change is drawn again. */
	opened: Map<string, Set<number>>;
	/** Comments being written in this change. */
	writing(change: Change): OpenComment[];
	/** Where this change is, for replies in it. */
	whereOf(change: Change): string;
	/** Somebody is writing in it, so it must not be folded away. */
	busy(change: Change): boolean;
	/** Draw something within an element again without touching what is being written there. */
	keep(redraw: () => void, within: HTMLElement): void;
	/** Its Viewed box was clicked, which left it `on`. */
	clickViewed(change: Change, on: boolean): void;
	openFile(change: Change, row?: number): void;
	/** Its lines were folded or opened. */
	folded(change: Change, open: boolean): void;
	/** How much of a change was read, while it is not viewed. */
	readOf(change: Change): { read: number; of: number } | undefined;
	/** Whether this piece shows what is on a row that no piece of its hunk has. */
	strayHere(change: Change, row: number): boolean;
	/** The button that says what a change was worth. */
	feedbackButton(change: Change): HTMLElement | undefined;
}

const tokensOf = new WeakMap<Row[], Token[][] | null>();

function tokensFor(rows: Row[], file: string): Token[][] | null {
	let out = tokensOf.get(rows);
	if (out === undefined) {
		const id = languageOf(file);
		out = null;
		if (id) {
			// Removed and added lines are two texts; each has its own open comments.
			let before = startState(id, rows.filter(r => r.kind !== 'add').map(r => r.text));
			let after = startState(id, rows.filter(r => r.kind !== 'del').map(r => r.text));
			out = rows.map(r => {
				if (r.kind === 'gap') {
					before = after = startState(id, []);
					return [];
				}
				const line = tokenizeLine(id, r.text, r.kind === 'del' ? before : after);
				if (r.kind !== 'add') {
					before = line.state;
				}
				if (r.kind !== 'del') {
					after = line.state;
				}
				return line.tokens;
			});
		}
		tokensOf.set(rows, out);
	}
	return out;
}

function lineElement(row: Row, index: number, tokens: Token[] | undefined, focus: boolean): HTMLElement {
	const el = document.createElement('div');
	el.className = `ctr-l ${row.kind}${focus ? ' is-focus' : ''}`;
	el.dataset.r = String(index);
	const number = document.createElement('span');
	number.className = 'ctr-n';
	// Numbers and signs are drawn by CSS, so that copied code is only code.
	number.dataset.n = String(row.new ?? row.old ?? '');
	const text = document.createElement('span');
	text.className = 'ctr-t';
	const emit = (kind: string, s: string, inside: boolean) => {
		if (!kind && !inside) {
			text.append(s);
			return;
		}
		const span = document.createElement('span');
		span.className = (kind && `tk-${kind}`) + (inside ? ' is-changed' : '');
		span.textContent = s;
		text.append(span);
	};
	const [from, to] = row.mark ?? [0, 0];
	splitTokens(tokens ?? [['', row.text]], from, to, emit);
	text.append('\n');
	el.append(number, text);
	return el;
}

export function codeBlock(text: string, language: string): HTMLElement {
	const pre = h('pre', { class: 'ctr-block', tabindex: 0 });
	const id = languageOf(language);
	let state = id ? startState(id, []) : undefined;
	for (const line of text.split('\n')) {
		if (id) {
			const r = tokenizeLine(id, line, state);
			state = r.state;
			for (const [kind, s] of r.tokens) {
				pre.append(kind ? h('span', { class: `tk-${kind}` }, s) : s);
			}
		} else {
			pre.append(line);
		}
		pre.append('\n');
	}
	return pre;
}

/** `opened` has this for a hunk the author folded and the reader opened. */
const BODY = -1;

/** A click on a button that shows more lines does not take the focus from somebody who writes. */
const staysWriting = (e: MouseEvent) => {
	const at = e.currentTarget as HTMLElement;
	if (scopeOf(at).activeElement?.closest('.ctr-writer')) {
		e.preventDefault();
	}
};

interface Chunk { from: number; to: number; el: HTMLElement }

/** One hunk: a line that names it and the lines that matter. */
export class ChangeView {
	readonly element: HTMLElement;
	private readonly body = h('div', { class: 'ctr-lines' });
	private readonly checkbox: HTMLInputElement;
	private readonly rows: Row[];
	private readonly wider?: HTMLButtonElement;
	private readonly head: HTMLElement;
	private readonly read = h('span', { class: 'ctr-dim ctr-read', title: 'Read so far. The rest was not in view, or not long enough.' });
	private chunks: Chunk[] = [];
	/** Of a piece: shows the whole hunk, and the piece alone again. */
	private all: HTMLElement | undefined;
	private around: { above: Row[]; below: Row[]; top: boolean; end: boolean } = { above: [], below: [], top: false, end: false };

	constructor(readonly change: Change, private readonly ctx: ChangeContext, options: { name?: 'first' | 'again'; note?: Node; folded?: boolean }) {
		const { hunk } = change;
		this.rows = rowsFor(hunk);
		const line = hunk.startLine || this.rows[0]?.old || 0;
		this.checkbox = h('input', { type: 'checkbox', 'aria-label': `Viewed: ${hunk.file} line ${line}`, title: 'Viewed (v)', on: { change: () => ctx.clickViewed(change, this.checkbox.checked) } });
		const files = ctx.unavailable().files;
		if (ctx.host.loadLines && change.hunk.startLine > 0) {
			this.wider = h('button', { type: 'button', class: 'ctr-tool', title: 'Show lines around (w)', 'aria-label': 'Show lines around', on: { mousedown: staysWriting, click: () => void this.widen() } }, icon('unfold'));
		}
		const moved = hunk.previousFile && hunk.previousFile !== hunk.file;
		const summary = hunk.summary?.trim();
		const piece = isPiece(change) ? stretches(change) : undefined;
		if (piece) {
			this.all = h('button', { type: 'button', class: 'ctr-link ctr-all', on: { mousedown: staysWriting, click: () => this.toggleFolds() } });
		}
		const where = (s: { from: number; to: number }) => s.from === s.to ? `${s.from}` : `${s.from}\u2013${s.to}`;
		const names = [...new Set(piece?.flatMap(s => s.defines ?? []))];
		this.head = h('header', { class: 'ctr-change-head' },
			h('label', { class: 'ctr-check' }, this.checkbox),
			h('div', { class: 'ctr-change-name' },
				// Another piece of the same file is no second file: its name stands back.
				options.name && h('span', { class: `ctr-path${piece && options.name === 'again' ? ' is-again' : ''}`, title: hunk.file }, h('span', { class: 'ctr-name' }, ctx.nameOf(hunk.file))),
				piece
					? h('span', { class: 'ctr-line is-piece' }, `${piece.length === 1 && piece[0].from === piece[0].to ? 'line' : 'lines'} ${piece.map(where).join(', ')}`)
					: h('span', { class: 'ctr-dim ctr-line' }, this.rows.every(r => r.kind === 'add') && line === 1 ? 'new file' : line > 0 ? `line ${line}` : 'removed'),
				names.length > 0 && h('code', { class: 'ctr-defines' }, names.slice(0, 3).join(', ') + (names.length > 3 ? ', \u2026' : '')),
				this.all,
				!piece && h('span', { class: 'ctr-count' }, change.added > 0 && h('span', { class: 'ctr-plus' }, `+${change.added}`), change.removed > 0 && h('span', { class: 'ctr-minus' }, `\u2212${change.removed}`)),
				this.read,
				options.name === 'first' && moved && h('span', { class: 'ctr-dim ctr-from' }, `was ${hunk.previousFile}`),
				change.stale && h('span', { class: 'ctr-stale', title: 'The pull request has another version of this hunk now, or none.' }, 'Changed since the tour was written'),
			),
			h('div', { class: 'ctr-tools' },
				this.wider,
				ctx.host.openFile && h('button', { type: 'button', class: 'ctr-tool', disabled: !!files, title: files ?? 'Open the file (o)', 'aria-label': 'Open the file', on: { click: () => ctx.openFile(change) } }, icon('open')),
				ctx.feedbackButton(change),
			),
			(summary || options.note) && h('div', { class: 'ctr-summary' }, summary && renderInline(parseInline(summary), ctx.links), options.note),
		);
		this.element = h('article', { class: 'ctr-change', tabindex: -1, 'aria-label': `${hunk.file}, line ${line}` }, this.head, this.body);
		this.element.dataset.id = change.id;
		this.element.classList.toggle('is-next-piece', !!piece && options.name === 'again');
		// Where every line is new, a colour on every line says nothing.
		this.body.classList.toggle('is-only', change.added === 0 || change.removed === 0 && this.rows.every(r => r.kind !== 'same'));
		this.body.hidden = !!options.folded && !this.opened.has(BODY) && !ctx.busy(change);
		if (this.body.hidden) {
			this.unfoldButton();
		}
		this.refreshMark();
		this.render();
	}

	private unfoldButton(): void {
		const button = h('button', { type: 'button', class: 'ctr-fold', on: { click: () => { this.showBody(); this.ctx.folded(this.change, true); } } }, plural(this.rows.length, 'line'));
		this.element.append(button);
	}

	/** Open a hunk the author folded as a whole. */
	showBody(): boolean {
		if (!this.body.hidden) {
			return false;
		}
		this.body.hidden = false;
		this.opened.add(BODY);
		this.element.querySelector(':scope > .ctr-fold')?.remove();
		return true;
	}

	refreshMark(): void {
		const done = this.change.marks.filter(m => this.ctx.viewed.has(m)).length;
		this.checkbox.checked = isViewed(this.change, this.ctx.viewed);
		this.checkbox.indeterminate = done > 0 && !this.checkbox.checked;
		const read = this.ctx.readOf(this.change);
		// Of a hunk that is viewed only what is still folded matters.
		const text = read && read.read > 0 && read.read < read.of && !(this.checkbox.checked && this.showsAll()) ? `${read.read} of ${plural(read.of, 'line')} seen` : '';
		if (this.read.textContent !== text) {
			this.read.textContent = text;
		}
	}

	/** Whether no line that is to be read is folded. */
	private showsAll(): boolean {
		const shown = this.shownRows();
		const only = isPiece(this.change) ? this.change.focus : undefined;
		return rowsFor(this.change.hunk).every((r, i) => r.kind !== 'add' && r.kind !== 'del' || !!only && !only.has(i) || shown.some(([a, b]) => i >= a && i < b));
	}

	/** Which rows are on the screen between two heights, below the header that covers them. */
	rowsBetween(top: number, bottom: number): Range[] {
		const head = this.head.getBoundingClientRect();
		// Without a height it is folded away, or no longer in the page.
		if (this.body.hidden || head.height === 0) {
			return [];
		}
		if (this.rows.length === 0) {
			const box = this.element.getBoundingClientRect();
			return box.top < bottom && box.bottom > top ? [[0, 1]] : [];
		}
		const from = Math.max(top, head.bottom);
		const seen: number[] = [];
		for (const c of this.chunks) {
			const y = c.el.getBoundingClientRect().top;
			// A line counts when at least three quarters of it can be seen.
			const last = Math.min(c.to - c.from, Math.floor((bottom - y) / LINE + 0.25));
			for (let i = Math.max(0, Math.ceil((from - y) / LINE - 0.25)); i < last; i++) {
				seen.push(c.from + i);
			}
		}
		return toRanges(seen);
	}

	/** The rows that are not in a fold. */
	shownRows(): Range[] {
		return this.body.hidden ? [] : this.chunks.map(c => [c.from, c.to]);
	}

	private get opened(): Set<number> {
		const key = this.change.marks.join();
		let set = this.ctx.opened.get(key);
		if (!set) {
			this.ctx.opened.set(key, set = new Set());
		}
		return set;
	}

	private keep(threads: Map<number, ReviewThread[]>): number[] {
		// A piece has the threads on its own lines. An open one that no piece has is shown at the first.
		const wanted = [...threads].filter(([row, list]) => !this.all || this.change.focus.has(row) || list.some(t => !t.resolved) && this.ctx.strayHere(this.change, row));
		const out = [...wanted.map(([row]) => row), ...this.ctx.notesOn(this.change).filter(n => n.home && isOpen(n.note)).map(n => n.row)];
		for (const { line } of this.ctx.writing(this.change)) {
			if (line) {
				out.push(this.rowOf(line.side, line.line));
			}
		}
		return out.filter(i => i >= 0);
	}

	private rowOf(side: Side, line: number): number {
		return this.rows.findIndex(r => (side === 'new' ? r.new : r.old) === line);
	}

	/** Draw the lines, folds, threads and the places of comments being written. */
	render(): void {
		this.ctx.keep(() => this.drawLines(), this.body);
	}

	private drawLines(): void {
		this.ctx.drawer.forget(this.body);
		this.chunks = [];
		const { change, rows } = this;
		const threads = threadsFor(change, this.ctx.threads());
		const notes = new Map<number, ReviewNote[]>();
		for (const { note, row } of this.ctx.notesOn(change)) {
			notes.set(row, [...notes.get(row) ?? [], note]);
		}
		const writing = this.ctx.writing(change).map(w => ({ slot: this.ctx.slot(w.what, ''), row: w.line ? Math.max(0, this.rowOf(w.line.side, w.line.line)) : -1 }));
		const parts = segments(rows, change.focus, this.keep(threads), this.opened);

		const width = Math.max(1, ...rows.map(r => r.text.length + (r.text.includes('\t') ? 3 * r.text.split('\t').length : 0)));
		const scroll = h('div', { class: 'ctr-x' });
		let run: HTMLElement = h('div', { class: 'ctr-run' });
		run.style.minWidth = `calc(${width + 1}ch + var(--ctr-gutter))`;
		// Without a line they stand first, and ask for one.
		const out: HTMLElement[] = writing.filter(w => w.row === -1 || rows.length === 0).map(w => w.slot);
		const chunk = (list: Row[], from: number, to: number, own: boolean) => {
			for (let a = from; a < to; a += CHUNK) {
				const b = Math.min(to, a + CHUNK);
				const el = h('div', { class: 'ctr-chunk' });
				el.style.height = `${(b - a) * LINE}px`;
				this.ctx.drawer.watch(el, () => {
					const tokens = own ? tokensFor(rows, change.hunk.file) : tokensFor(list, change.hunk.file);
					el.replaceChildren(...list.slice(a, b).map((r, i) => lineElement(r, own ? a + i : -1, tokens?.[a + i], own && change.focus.has(a + i))));
				}, () => el.replaceChildren());
				if (own) {
					this.chunks.push({ from: a, to: b, el });
				}
				run.append(el);
			}
		};
		// Code scrolls sideways; what stands between the lines does not.
		const breakRun = (el: HTMLElement) => {
			if (run.childElementCount > 0) {
				const box = scroll.cloneNode() as HTMLElement;
				box.append(run);
				out.push(box);
				const next = run.cloneNode() as HTMLElement;
				run = next;
			}
			out.push(el);
		};
		chunk(this.around.above, 0, this.around.above.length, false);
		if (this.all) {
			const open = !parts.some(p => p.fold);
			this.all.textContent = open ? 'only these' : `of ${rows.length}`;
			this.all.title = open ? 'Show only these lines (e)' : 'Show all lines (e)';
		}
		for (const part of parts) {
			// What is before and after a piece is one click away in its head.
			if (part.fold && this.all && (part.from === 0 || part.to === rows.length)) {
				continue;
			}
			if (part.fold) {
				const n = part.to - part.from;
				breakRun(h('button', { type: 'button', class: 'ctr-fold', 'data-from': part.from, on: { mousedown: staysWriting, click: () => this.open(part.from) } }, plural(n, part.from === 0 && part.to === rows.length ? 'line' : 'more line')));
				continue;
			}
			let from = part.from;
			for (let i = part.from; i < part.to; i++) {
				const here = threads.get(i) ?? [];
				const found = notes.get(i) ?? [];
				if (here.length === 0 && found.length === 0 && !writing.some(w => w.row === i)) {
					continue;
				}
				chunk(rows, from, i + 1, true);
				from = i + 1;
				found.forEach(n => breakRun(noteElement(n, this.ctx.links)));
				here.forEach(t => breakRun(threadElement(t, this.ctx.whereOf(change), this.ctx)));
				writing.filter(w => w.row === i).forEach(w => breakRun(w.slot));
			}
			chunk(rows, from, part.to, true);
		}
		chunk(this.around.below, 0, this.around.below.length, false);
		if (run.childElementCount > 0) {
			const box = scroll.cloneNode() as HTMLElement;
			box.append(run);
			out.push(box);
		}
		if (rows.length === 0) {
			out.push(h('p', { class: 'ctr-dim ctr-none' }, 'No lines to show for this change.'));
		}
		this.body.replaceChildren(...out);
		this.syncSideways();
	}

	/** Pieces of one hunk scroll sideways together. */
	private syncSideways(): void {
		const boxes = [...this.body.querySelectorAll<HTMLElement>('.ctr-x')];
		if (boxes.length < 2) {
			return;
		}
		for (const box of boxes) {
			box.addEventListener('scroll', () => {
				for (const other of boxes) {
					if (other !== box && other.scrollLeft !== box.scrollLeft) {
						other.scrollLeft = box.scrollLeft;
					}
				}
			}, { passive: true });
		}
	}

	private open(from: number): void {
		this.opened.add(from);
		this.render();
		this.ctx.folded(this.change, true);
		// The button that had the focus is gone. Somebody who writes goes on writing.
		if (!scopeOf(this.element).activeElement?.closest('.ctr-writer')) {
			this.element.focus({ preventScroll: true });
		}
	}

	private folds(): number[] {
		return segments(this.rows, this.change.focus, this.keep(threadsFor(this.change, this.ctx.threads())), new Set()).filter(s => s.fold).map(s => s.from);
	}

	/** Open every fold, or close them again. */
	toggleFolds(): void {
		if (this.showBody()) {
			this.ctx.folded(this.change, true);
			return;
		}
		const folds = this.folds();
		const all = folds.every(f => this.opened.has(f));
		folds.forEach(f => all ? this.opened.delete(f) : this.opened.add(f));
		this.render();
		if (folds.length > 0) {
			this.ctx.folded(this.change, !all);
		}
	}

	/** Make a row visible; returns its distance from the top of the hunk. */
	reveal(row: number): number {
		this.showBody();
		if (!this.chunks.some(c => row >= c.from && row < c.to)) {
			const fold = segments(this.rows, this.change.focus, this.keep(threadsFor(this.change, this.ctx.threads())), this.opened).filter(s => s.fold && s.from <= row).map(s => s.from).pop();
			if (fold !== undefined) {
				this.open(fold);
			}
		}
		const c = this.chunks.find(x => row >= x.from && row < x.to);
		if (!c) {
			return 0;
		}
		this.ctx.drawer.draw(c.el);
		return c.el.getBoundingClientRect().top - this.element.getBoundingClientRect().top + (row - c.from) * LINE;
	}

	flash(row: number): void {
		const line = this.body.querySelector(`[data-r="${row}"]`);
		line?.classList.add('is-found');
	}

	async widen(): Promise<void> {
		const { hunk } = this.change;
		const { around } = this;
		const numbers = this.rows.map(r => r.new).filter((n): n is number => n !== undefined);
		if (!this.ctx.host.loadLines || numbers.length === 0) {
			return;
		}
		const first = around.above[0]?.new ?? numbers[0];
		const last = around.below[around.below.length - 1]?.new ?? numbers[numbers.length - 1];
		const load = async (startLine: number, endLine: number): Promise<Row[]> => {
			if (endLine < startLine) {
				return [];
			}
			const lines = await this.ctx.host.loadLines!({ file: hunk.file, previousFile: hunk.previousFile, side: 'new', startLine, endLine });
			return lines.map((text, i) => ({ kind: 'same', new: startLine + i, text }));
		};
		this.showBody();
		this.wider!.disabled = true;
		try {
			const [above, below] = await Promise.all([load(Math.max(1, first - MORE), first - 1), load(last + 1, last + MORE)]);
			this.around = { above: [...above, ...around.above], below: [...around.below, ...below], top: first - above.length <= 1, end: below.length < MORE };
			this.wider!.disabled = this.around.top && this.around.end;
			if (this.wider!.disabled) {
				this.wider!.title = 'The whole file is shown';
			}
			this.render();
		} catch (e) {
			this.wider!.disabled = false;
			this.wider!.title = `The lines around could not be loaded: ${e instanceof Error ? e.message : e}`;
			this.wider!.classList.add('is-failed');
		}
	}

	/** The lines a new comment is about when none were chosen: the last the tour points at, else the first changed one. */
	defaultLine(): SideLine | undefined {
		const focus = [...this.change.focus].filter(i => this.rows[i].kind !== 'gap');
		const row = this.rows[focus[focus.length - 1] ?? this.rows.findIndex(r => r.kind === 'add' || r.kind === 'del')] ?? this.rows[0];
		return row && (row.new !== undefined ? { side: 'new', line: row.new } : { side: 'old', line: row.old! });
	}

	lineOf(row: number): SideLine | undefined {
		const r = this.rows[row];
		return !r || r.kind === 'gap' ? undefined : r.new !== undefined ? { side: 'new', line: r.new } : { side: 'old', line: r.old! };
	}
}
