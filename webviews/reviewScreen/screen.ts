/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { type ChangeContext, ChangeView, codeBlock, Drawer, LINE } from './change';
import { threadElement } from './comments';
import { h, icon, plural, scopeOf } from './dom';
import { captionOf, type Example, liveExample, parseInfo } from './example';
import { feedbackButton, FeedbackStrip, Strip } from './feedback';
import type { Appearance, Feedback, Layout, MarkedBy, MountedReview, ReadingEvent, ReadingRules, ReviewData, ReviewHost, ReviewMemory, ReviewNote, ReviewThread, ReviewUpdate, SavedPosition, Side } from './host';
import { helpDialog, KEYS } from './keys';
import { inlineText, type LinkActions, renderBlocks, renderInline, renderTable } from './markdown';
import {
	allPassages, buildReview, type Change, counterpart, type FileEntry, findPlace, type Hit, isOpen, isPiece, isSection, isTests, isViewed, leadOf, linesToRead,
	markSet, type Passage, type Place, type Placed, type PlacedNote, placeNotes, progressOf, type Review, rowOfNote, rowsFor, savePlace, type Section,
} from './model';
import { noteElement } from './notes';
import { plotData, type PlotFigure, plotFigure } from './plot';
import { partsOf, type Range, READING, Reading, showRanges, type Thing } from './reading';
import { Recorder } from './record';
import { searchDialog } from './search';
import { type Target, Watcher } from './watch';
import { whereOf, Writing } from './writing';
import type { MarkChanges } from '../../src/common/tourMarks';

/** Where the eye reads: this far below the top of the screen. */
const TOP = 20;
const EYE = 90;
/** Below this width text and code share one column. */
const NARROW = 900;
/** From this width the outline stands beside them. */
const WIDE = 1160;

type View = 'tour' | 'files';

/** An element the reading position can be at. */
interface Stop { el: HTMLElement; passage: Passage }

type Move = Extract<ReadingEvent, { type: 'move' }>['how'];

/** A box that ticked by itself less than this long ago may still have been seen empty. */
const UNSEEN = 1000;
/** Keys that go somewhere. */
const MOVES = new Set(['nextPassage', 'previousPassage', 'nextSection', 'previousSection', 'nextChange', 'previousChange', 'viewed', 'nextUnviewed', 'nextNote', 'previousNote', 'tests', 'files', 'start', 'end', 'back']);

export class Screen implements MountedReview {
	private readonly root: HTMLElement;
	private readonly bar: HTMLElement;
	private readonly outline = h('nav', { class: 'ctr-outline', 'aria-label': 'Outline' });
	private readonly scroller = h('main', { class: 'ctr-scroll', tabindex: -1 });
	private readonly page = h('div', { class: 'ctr-page' });
	private readonly status = h('div', { class: 'ctr-sr', role: 'status' });
	private readonly placeButton: HTMLButtonElement;
	private readonly progress = h('span', { class: 'ctr-progress' });
	private readonly progressLine = h('i', {});
	private readonly tabs: Record<View, HTMLButtonElement>;
	private readonly layoutButton: HTMLButtonElement;
	private readonly drawer: Drawer;
	private readonly resize: ResizeObserver;
	private readonly dark = window.matchMedia('(prefers-color-scheme: dark)');

	private data: ReviewData;
	private review: Review;
	private viewed: Set<string>;
	private readonly by: Map<string, MarkedBy>;
	/** Cleared by hand, which reading respects. */
	private readonly cleared: Set<string>;
	/** What reading marked, one entry for each time. */
	private readonly automatic: string[][] = [];
	/** What was done to the marks since the host last heard of it. */
	private unsaved: MarkChanges = { viewed: {}, cleared: [] };
	private readMoreSince = false;
	private readonly rules: ReadingRules;
	private readonly reading?: Reading;
	private readonly watcher?: Watcher;
	private readonly recorder?: Recorder;
	private readonly strip = new Strip();
	private readonly feedback?: FeedbackStrip;
	/** A key is being dealt with; it is the reason of whatever moves. */
	private inKey = false;
	private layout: Layout;
	private keysOn: boolean;
	private view: View = 'tour';
	private place: Place = { passage: 0 };
	/** In All changes: the file and the change in it. */
	private file = 0;
	private fileChange?: Change;
	private history: { view: View; saved?: SavedPosition; file: number; fileChange?: Change; top: number }[] = [];

	private stops: Stop[] = [];
	private fileStops: HTMLElement[] = [];
	private views = new Map<Change, ChangeView>();
	private examples: Example[] = [];
	private plots: PlotFigure[] = [];
	private asides: { el: HTMLElement; passage: Passage; index: number }[] = [];
	private marks: (() => void)[] = [];
	/** When each mark was set other than by this reader here: by reading, or on another screen. */
	private readonly unasked = new Map<string, number>();
	/** The pointer is down on a Viewed box, */
	private pressing = false;
	/** and until it is up, what may draw the box anew waits: a click on a replaced box is lost. */
	private held?: Omit<ReviewUpdate, 'marks'>;
	private readonly opened = new Map<string, Set<number>>();
	private readonly toggled = new Map<string, boolean>();
	private readonly writing: Writing;
	private steadying = false;
	private notes: Placed;
	/** The finding last gone to. */
	private note?: PlacedNote;
	private readonly outside = h('div', { class: 'ctr-outside' });
	private readonly ctx: ChangeContext;
	private readonly links: LinkActions;
	private dialog?: HTMLDialogElement;
	/** The search box, while it is open. */
	private search?: { again(): void };
	private expectedTop = -1;
	/** Where the reader or we scrolled to last. */
	private top = 0;
	/** Until then, scrolling is the reader's. */
	private readerUntil = 0;
	private lastFocus?: HTMLElement;
	/** What lost the focus last, and when. */
	private lost?: { el: HTMLElement; at: number };
	private frame = 0;
	private timer?: ReturnType<typeof setTimeout>;
	private single = false;
	/** The screen has no size at the moment. */
	private gone = false;
	/** Where the place was on the screen when it last had one, */
	private offset = TOP;
	/** and the width it was laid out for. */
	private width = 0;

	constructor(container: HTMLElement, private readonly host: ReviewHost, initial: ReviewData) {
		this.data = { ...initial };
		this.review = buildReview(this.data);
		this.notes = placeNotes(this.review, this.data.notes ?? []);
		const { memory } = initial;
		this.viewed = markSet(memory?.viewed ?? [], this.review);
		// Marks of an older kind were replaced. Whoever stores them hears of it.
		const known = new Set(memory?.viewed);
		this.unsaved = { viewed: Object.fromEntries([...this.viewed].filter(m => !known.has(m)).map(m => [m, 'hand'])), cleared: [...known].filter(m => !this.viewed.has(m)) };
		this.by = new Map(Object.entries(memory?.by ?? {}));
		this.cleared = new Set(memory?.cleared);
		this.rules = { ...READING, ...(initial.reading || {}) };
		if (initial.reading !== false) {
			this.reading = new Reading(this.rules);
			this.reading.restore(memory?.read ?? {});
		}
		if (host.record) {
			this.recorder = new Recorder(events => host.record!(events));
			this.recorder.add({ type: 'open', format: 1, start: new Date().toISOString(), title: this.review.doc.title, headSha: this.headSha(), rules: this.reading ? this.rules : false });
		}
		if (host.feedback) {
			this.feedback = new FeedbackStrip(this.strip, f => {
				if (f.withdrawn) {
					this.recorder?.add({ type: 'feedback', id: f.id, kind: f.kind, withdrawn: true });
				}
				return host.feedback!(f);
			}, () => this.scroller.focus({ preventScroll: true }));
		}
		this.layout = initial.memory?.layout ?? 'auto';
		this.keysOn = initial.memory?.keys ?? true;
		this.links = { follow: href => this.follow(href) };

		const short = (long: string, rest: string) => h('span', {}, long, h('span', { class: 'ctr-long' }, rest));
		const tab = (view: View, label: string | Node) => h('button', { type: 'button', title: view === 'files' ? 'All changes (a)' : 'The tour (a)', on: { click: () => this.show(view) } }, label);
		this.tabs = { tour: tab('tour', 'Tour'), files: tab('files', short('All', ' changes')) };
		this.placeButton = h('button', { type: 'button', class: 'ctr-place', title: 'Back to this paragraph', on: { click: () => this.goHere() } });
		this.layoutButton = h('button', { type: 'button', class: 'ctr-tool', on: { click: () => this.toggleLayout() } });
		this.bar = h('header', { class: 'ctr-bar' },
			h('button', { type: 'button', class: 'ctr-tool ctr-outline-button', title: 'Outline (s)', 'aria-label': 'Outline', on: { click: () => this.toggleOutline() } }, icon('outline')),
			this.placeButton,
			this.progress,
			h('div', { class: 'ctr-tabs', role: 'group', 'aria-label': 'View' }, this.tabs.tour, this.tabs.files),
			h('button', { type: 'button', class: 'ctr-tool', title: 'Find (/)', 'aria-label': 'Find', on: { click: () => this.find() } }, icon('search')),
			this.layoutButton,
			h('button', { type: 'button', class: 'ctr-tool ctr-help-button', title: 'Keys (?)', 'aria-label': 'Keys', on: { click: () => this.help() } }, '?'),
			h('div', { class: 'ctr-progress-line', 'aria-hidden': 'true' }, this.progressLine),
		);
		this.scroller.append(this.page);
		this.writing = new Writing({
			host, root: () => this.root, data: () => this.data, review: () => this.review, view: () => this.view,
			redraw: changes => this.steady(() => this.writing.desk.keep(() => changes.forEach(c => this.views.get(c)?.render()))),
			focus: ({ change, passage }) => {
				const el = change ? this.views.get(change)?.element : passage && this.view === 'tour' ? this.elementOf(passage) : undefined;
				if (el) {
					this.focus(el);
				}
			},
			refuse: why => this.refuse(why),
			posted: thread => this.setThreads([...(this.data.threads ?? []).filter(t => t.id !== thread.id), thread]),
			replied: (thread, comment) => {
				if (!thread.comments.some(c => c.id === comment.id)) {
					thread.comments.push(comment);
				}
				this.setThreads([...this.data.threads ?? []]);
			},
			commented: (state, on) => this.recorder?.add({ type: 'comment', state, on }),
		});
		this.root = h('div', { class: 'ctr' }, this.bar, h('div', { class: 'ctr-body' }, this.outline, this.scroller), ...this.writing.desk.elements, this.strip.element, this.status);
		this.applyAppearance();
		container.append(this.root);

		this.drawer = new Drawer(this.scroller);
		const screen = this;
		this.ctx = {
			host, drawer: this.drawer, links: this.links, opened: this.opened,
			get viewed() { return screen.viewed; },
			threads: () => this.data.threads ?? [],
			notesOn: change => (this.data.notes ?? []).flatMap(note => {
				const row = change.stale ? -1 : rowOfNote(change, note);
				return row === -1 ? [] : [{ note, row, home: this.placed().some(p => p.note === note && p.change === change) }];
			}),
			nameOf: file => this.review.names.get(file) ?? file,
			unavailable: () => this.data.unavailable ?? {},
			canReply: !!host.reply, unfolded: new Set(), whereOf,
			writing: c => this.writing.in(c),
			busy: c => this.writing.busy(c),
			keep: (redraw, within) => this.steady(() => this.writing.desk.keep(redraw, within)),
			slot: (what, where) => this.writing.desk.slot(what, where),
			reply: (thread, where) => this.steady(() => this.writing.reply(thread, where)),
			clickViewed: (change, on) => this.askViewed(change.marks, on),
			openFile: (c, row) => this.openFile(c, row),
			folded: (c, open) => {
				this.recorder?.add({ type: 'fold', what: this.nameOf(c), open });
				this.watcher?.look();
			},
			strayHere: (c, row) => {
				const pieces = this.review.changes.filter(x => x.edit === c.edit);
				return pieces[0] === c && !pieces.some(x => x.focus.has(row));
			},
			readOf: c => this.reading && { read: this.reading.count(c.marks.join()), of: linesToRead(c) },
			feedbackButton: c => this.feedback && feedbackButton(() => this.root, kind => this.give(kind, { change: c })),
		};
		if (this.reading || this.recorder) {
			this.watcher = new Watcher(this.scroller, this.rules, this.reading, {
				covered: () => !!this.dialog?.open || this.root.classList.contains('show-outline'),
				read: things => this.readMore(things),
				viewed: this.recorder && ((view, from, to) => {
					const names = (kind: Target['kind']) => [...new Set(view.filter(v => v.target.kind === kind).map(v => v.target.name))];
					this.recorder!.add({
						type: 'view', from: this.recorder!.time(from),
						hunks: view.filter(v => v.target.kind === 'hunk').map(v => ({ hunk: v.target.name, lines: showRanges(v.ranges) })),
						paragraphs: names('paragraph'), examples: names('example'),
					}, to);
				}),
			});
		}

		this.single = this.isSingle();
		this.applyLayout();
		this.draw();
		const saved = initial.memory?.position;
		const place = findPlace(this.review, saved);
		if (saved && place) {
			// It may have no size yet, and go there when it has.
			this.offset = saved.offset;
			this.goTo(place, { offset: saved.offset });
		} else {
			this.setPlace({ passage: 0, change: this.review.passages[0]?.changes[0] });
		}

		for (const type of ['wheel', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointermove', 'keydown']) {
			this.root.addEventListener(type, this.onReader, { passive: true, capture: true });
		}
		document.addEventListener('keydown', this.onReader, true);
		this.root.addEventListener('focusin', e => { this.lastFocus = e.target as HTMLElement; });
		this.root.addEventListener('focusout', e => { this.lost = { el: e.target as HTMLElement, at: performance.now() }; });
		window.addEventListener('blur', this.onWindow);
		window.addEventListener('focus', this.onWindow);
		this.scroller.addEventListener('scroll', this.onScroll, { passive: true });
		this.scroller.addEventListener('pointerdown', this.onPointerDown);
		this.scroller.addEventListener('click', this.onClick);
		this.root.addEventListener('pointerdown', this.onPress);
		window.addEventListener('pointerup', this.onRelease, true);
		window.addEventListener('pointercancel', this.onRelease, true);
		window.addEventListener('contextmenu', this.onRelease, true);
		window.addEventListener('blur', this.onRelease);
		document.addEventListener('keydown', this.onKey);
		window.addEventListener('pagehide', this.onLeave);
		document.addEventListener('visibilitychange', this.onLeave);
		this.dark.addEventListener('change', this.onDark);
		this.resize = new ResizeObserver(() => this.onResize());
		this.resize.observe(this.root);
	}

	// ------------------------------------------------------------ interface

	update({ marks, ...changes }: ReviewUpdate): void {
		if (marks) {
			this.markedElsewhere(marks);
		}
		if (Object.keys(changes).length === 0) {
			return;
		}
		if (this.pressing) {
			this.held = { ...this.held, ...changes };
		} else {
			this.steady(() => this.take(changes));
		}
	}

	private readonly onPress = (e: PointerEvent) => {
		this.pressing ||= e.button === 0 && !!(e.target as Element).closest('.ctr-check');
	};

	private readonly onRelease = () => {
		if (this.pressing) {
			// The click comes right after the pointer is up, and before this.
			setTimeout(() => {
				this.pressing = false;
				const { held } = this;
				this.held = undefined;
				if (held) {
					this.steady(() => this.take(held));
				}
			});
		}
	};

	private take(changes: Omit<ReviewUpdate, 'marks'>): void {
		const keys = Object.keys(changes) as (keyof typeof changes)[];
		const rebuild = keys.some(k => (k === 'tour' || k === 'pullRequest') && changes[k] !== this.data[k]);
		const redraw = rebuild || keys.some(k => (k === 'unavailable' || k === 'tourFile') && JSON.stringify(changes[k]) !== JSON.stringify(this.data[k]));
		const saved = this.saved();
		const top = this.scroller.scrollTop;
		const oldNotes = this.data.notes ?? [];
		const oldThreads = this.data.threads ?? [];
		const file = this.review.files[this.file]?.file;
		const edit = this.fileChange?.edit;
		Object.assign(this.data, changes);
		if (rebuild) {
			this.review = buildReview(this.data);
			for (const f of this.review.files) {
				if (this.view === 'files' || f.described && (this.expanded.has(f.described.id + '/' + f.file) || !f.described.description?.group && this.expanded.has(f.described.id))) {
					f.load?.();
				}
			}
			this.notes = placeNotes(this.review, this.data.notes ?? []);
			this.note = undefined;
			this.viewed = markSet(this.viewed, this.review);
			this.place = findPlace(this.review, saved) ?? { passage: 0 };
			this.file = Math.max(0, this.review.files.findIndex(f => f.file === file));
			this.fileChange = this.review.files[this.file]?.changes.find(c => c.edit === edit);
			this.history = [];
			this.writing.follow();
			// The author's folding does not hide what somebody is writing.
			for (const p of this.writing.passages()) {
				for (let s = p.section; s; s = s.parent) {
					if (s.folded && !this.toggled.has(s.id)) {
						this.toggled.set(s.id, false);
					}
				}
			}
			this.search?.again();
		}
		if (redraw) {
			if (keys.includes('notes')) {
				this.notes = placeNotes(this.review, this.data.notes ?? []);
			}
			this.draw();
			if (this.view === 'tour') {
				if (rebuild) {
					this.goTo(this.place, { offset: saved?.offset, quiet: true });
				} else {
					this.scrollTo(top);
				}
			} else {
				this.scrollTo(top);
			}
			this.save();
		} else {
			if (keys.includes('threads')) {
				this.setThreads(this.data.threads ?? [], oldThreads);
			}
			if (keys.includes('notes')) {
				this.setNotes(oldNotes);
			}
		}
		if (keys.includes('appearance')) {
			this.applyAppearance();
			this.examples.forEach(e => e.setAppearance(this.appearance()));
		}
	}

	unmount(): void {
		this.strip.close();
		this.watcher?.stop();
		this.recorder?.add({ type: 'close' });
		this.recorder?.flush();
		this.flush();
		cancelAnimationFrame(this.frame);
		document.removeEventListener('keydown', this.onKey);
		document.removeEventListener('keydown', this.onReader, true);
		window.removeEventListener('blur', this.onWindow);
		window.removeEventListener('pointerup', this.onRelease, true);
		window.removeEventListener('pointercancel', this.onRelease, true);
		window.removeEventListener('contextmenu', this.onRelease, true);
		window.removeEventListener('blur', this.onRelease);
		window.removeEventListener('focus', this.onWindow);
		window.removeEventListener('pagehide', this.onLeave);
		document.removeEventListener('visibilitychange', this.onLeave);
		this.dark.removeEventListener('change', this.onDark);
		this.resize.disconnect();
		this.stopAsides();
		this.drawer.stop();
		this.dialog?.close();
		this.root.remove();
	}

	// ------------------------------------------------------------ appearance

	private appearance(): Appearance {
		return this.data.appearance ?? (this.dark.matches ? 'dark' : 'light');
	}

	private applyAppearance(): void {
		this.root.dataset.appearance = this.data.appearance ?? 'auto';
	}

	private readonly onDark = () => {
		if (!this.data.appearance) {
			this.examples.forEach(e => e.setAppearance(this.appearance()));
		}
	};

	private isGone(): boolean {
		return this.root.clientWidth === 0 || this.root.clientHeight === 0;
	}

	private isSingle(): boolean {
		return this.layout === 'single' || this.root.clientWidth < NARROW;
	}

	private applyLayout(): void {
		const width = this.width = this.root.clientWidth;
		this.root.classList.toggle('is-single', this.single);
		this.root.classList.toggle('is-narrow', width < NARROW);
		this.root.classList.toggle('is-wide', width >= WIDE);
		const label = this.layout === 'single' ? 'Text beside the code (l)' : 'Text and code in one column (l)';
		this.layoutButton.title = label;
		this.layoutButton.setAttribute('aria-label', label);
		this.layoutButton.replaceChildren(icon(this.layout === 'single' ? 'columns' : 'column'));
	}

	private onResize(): void {
		// Not shown: VS Code takes a hidden editor's size away, and with it goes
		// the scroll position. Everything waits for the size to come back.
		if (this.isGone()) {
			this.gone = true;
			if (window.innerWidth > 0) {
				// Only we are hidden. An open dialog would go on blocking the page around us.
				this.dialog?.close();
			}
			return;
		}
		if (this.gone) {
			this.gone = false;
			const { offset, top } = this;
			this.single = this.isSingle();
			this.applyLayout();
			this.fitText();
			this.scrollTo(this.view === 'tour' ? this.scroller.scrollTop + this.offsetOfPlace() - offset : top);
			return;
		}
		const single = this.isSingle();
		// From before: by now the text has other line breaks, and the place has moved.
		const { offset } = this;
		const changed = single !== this.single;
		this.single = single;
		this.applyLayout();
		this.fitText();
		if (changed && this.view === 'tour') {
			this.goTo(this.place, { offset, quiet: true });
		}
	}

	private toggleLayout(): void {
		this.layout = this.layout === 'single' ? 'auto' : 'single';
		const offset = this.offsetOfPlace();
		this.single = this.isSingle();
		this.applyLayout();
		this.fitText();
		if (this.view === 'tour') {
			this.goTo(this.place, { offset, quiet: true });
		}
		this.save();
	}

	private toggleOutline(open?: boolean): void {
		if (this.root.classList.contains('is-wide')) {
			this.root.classList.toggle('no-outline', open === undefined ? undefined : !open);
		} else {
			this.root.classList.toggle('show-outline', open);
			if (this.root.classList.contains('show-outline')) {
				(this.outline.querySelector<HTMLElement>('[aria-current]') ?? this.outline.querySelector('button'))?.focus();
			}
		}
	}

	// ------------------------------------------------------------ drawing

	private stopAsides(): void {
		this.examples.forEach(e => e.unmount());
		this.plots.forEach(p => p.unmount());
		this.examples = [];
		this.plots = [];
		this.asides = [];
	}

	private draw(): void {
		this.writing.desk.keep(() => this.drawAll());
		this.fitText();
		this.refreshMarks();
		this.watcher?.watch(this.targets());
	}

	private drawAll(): void {
		this.stopAsides();
		this.drawer.forget(this.page);
		this.views.clear();
		this.stops = [];
		this.fileStops = [];
		this.marks = [];
		this.root.dataset.view = this.view;
		for (const v of ['tour', 'files'] as View[]) {
			this.tabs[v].setAttribute('aria-pressed', String(v === this.view));
		}
		if (this.view === 'tour') {
			this.drawTour();
			this.drawOutline();
		} else {
			this.drawFiles();
			this.drawFileList();
		}
	}

	private drawTour(): void {
		const { review } = this;
		const out: HTMLElement[] = [];
		const { doc } = review;
		// Prose before the first section opens the tour, beside the story in short.
		const intro: Passage[] = [];
		for (const x of review.order) {
			if (isSection(x) || x.changes.length > 0 || x.asides.length > 0) {
				break;
			}
			intro.push(x);
		}
		const files = new Set(review.changes.map(c => c.hunk.file)).size;
		const added = review.files.reduce((n, f) => n + f.added, 0);
		const removed = review.files.reduce((n, f) => n + f.removed, 0);
		const where = doc.prOwner && doc.prRepo && doc.prNumber ? `${doc.prOwner}/${doc.prRepo}#${doc.prNumber}` : undefined;
		const link = where && this.link(`https://github.com/${doc.prOwner}/${doc.prRepo}/pull/${doc.prNumber}`, where);
		const found = h('span', {});
		this.marks.push(() => {
			const n = new Set((this.data.notes ?? []).filter(isOpen).map(x => x.id)).size;
			found.replaceChildren(...n === 0 ? [] : [' \u00b7 ', h('button', { type: 'button', class: 'ctr-link', title: 'To the first one (f)', on: { click: () => this.moveNote(1) } }, plural(n, 'finding'))]);
		});
		out.push(h('section', { class: 'ctr-row ctr-opening' },
			h('div', { class: 'ctr-text' },
				h('h1', {}, doc.title),
				review.changes.length > 0 && h('p', { class: 'ctr-dim ctr-meta' }, link, link && ' · ', `${plural(review.changes.length, 'change')} in ${plural(files, 'file')} · `, h('span', { class: 'ctr-plus' }, `+${added.toLocaleString('en')}`), ' ', h('span', { class: 'ctr-minus' }, `\u2212${removed.toLocaleString('en')}`), found),
				review.error && h('p', { class: 'ctr-error', role: 'alert' }, review.error),
				this.notice(),
				...intro.map(p => this.passageText(p, 'ctr-stop')),
			),
			this.story(),
		));
		for (const x of review.order.slice(intro.length)) {
			out.push(isSection(x) ? this.sectionHead(x) : this.passageRow(x));
		}
		out.push(this.ending());
		this.page.replaceChildren(...out);
		this.applyFolding();
	}

	private link(url: string, text: string): HTMLElement {
		const a = h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
		a.addEventListener('click', e => {
			if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
				if (this.follow(url)) {
					e.preventDefault();
				}
			}
		});
		return a;
	}

	/** What the pull request did since the tour was written. */
	private notice(): HTMLElement | undefined {
		const { stale, changedSince } = this.review;
		const described = new Set(changedSince.map(f => f.file));
		const missing = this.review.missing.filter(c => !described.has(c.hunk.file));
		if (!stale.length && !missing.length && !changedSince.length) {
			return undefined;
		}
		return h('p', { class: 'ctr-notice' },
			stale.length > 0 && h('span', {}, `${plural(stale.length, 'change')} in this tour ${stale.length === 1 ? 'is' : 'are'} different in the pull request now. `),
			stale.length > 0 && h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.jump(() => this.goTo({ passage: stale[0].passage!.index, change: stale[0] }, { change: true })) } }, 'Go to the first'),
			stale.length > 0 && missing.length > 0 && ' ',
			missing.length > 0 && h('span', {}, `${plural(missing.length, 'change')} of the pull request ${missing.length === 1 ? 'is' : 'are'} not in the tour. `),
			missing.length > 0 && h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.goToMissing(missing[0]) } }, 'Show'),
			changedSince.length > 0 && (stale.length > 0 || missing.length > 0) && ' ',
			changedSince.length > 0 && h('span', {}, `${plural(changedSince.length, 'described file')} changed since this tour was written. `),
			changedSince.length > 0 && h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.jump(() => this.showDescription(changedSince[0])) } }, 'Show'),
			this.host.refresh && ' ',
			this.host.refresh && h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.host.refresh!() } }, 'Check again'),
		);
	}

	private showDescription(file: FileEntry): void {
		const p = file.described!;
		this.unfoldAroundIn(p);
		this.goTo({ passage: p.index });
		if (p.description?.group) {
			const row = this.elementOf(p);
			if (!this.expanded.has(p.id)) {
				row.querySelector<HTMLButtonElement>('.ctr-file-item-toggle')!.click();
			}
			const child = row.querySelectorAll<HTMLButtonElement>('.ctr-file-item-body .ctr-file-item-toggle')[p.description.files.indexOf(file)];
			child.scrollIntoView({ block: 'nearest' });
			this.focus(child);
		}
	}

	private goToMissing(first = this.review.missing[0]): void {
		this.jump(() => this.showInFiles(first));
	}

	/** Headings and first sentences: the tour in a page. */
	private story(): HTMLElement | undefined {
		const top = this.review.sections;
		if (top.length === 0) {
			return undefined;
		}
		return h('div', { class: 'ctr-code' }, h('ol', { class: 'ctr-story', 'aria-label': 'The tour in short' }, ...top.map(s => {
			const lead = s.passages.map(leadOf).find(l => l.length > 0) ?? [];
			const button = h('button', { type: 'button', on: { click: () => this.jump(() => this.goToSection(s)) } }, renderInline(s.title));
			return h('li', { class: `depth-${Math.min(s.depth, 3)}` }, button, lead.length > 0 && h('p', {}, renderInline(lead)));
		})));
	}

	private sectionHead(s: Section): HTMLElement {
		const passages = allPassages(s);
		const level = Math.min(6, s.depth + 2) as 2 | 3 | 4 | 5 | 6;
		const check = h('input', { type: 'checkbox', title: 'Section viewed (Shift+V)', 'aria-label': `Section viewed: ${s.titleText}`, on: { change: () => this.setSectionViewed(s, check.checked) } });
		this.marks.push(() => {
			const p = progressOf(passages, this.viewed);
			check.checked = p.of > 0 && p.done === p.of;
			check.indeterminate = p.done > 0 && p.done < p.of;
		});
		const other = s.depth === 0 && passages[0] && counterpart(this.review, passages.find(p => p.changes.length > 0 && !isTests(p)) ?? passages[0]);
		const tests = other && isTests(other) && h('button', { type: 'button', class: 'ctr-quiet ctr-tests', title: 'Go to the tests (t)', on: { click: () => this.jump(() => this.goTo({ passage: other.index, change: other.changes[0] })) } }, 'Tests');
		const count = passages.reduce((n, p) => n + p.changes.length, 0);
		const fold = h('button', { type: 'button', class: 'ctr-fold ctr-section-fold', on: { click: () => this.toggleSection(s) } }, count > 0 ? `Show ${plural(count, 'change')}` : 'Show the text');
		const head = h('header', { class: `ctr-row ctr-head depth-${Math.min(s.depth, 3)}`, tabindex: -1 },
			h('div', { class: 'ctr-text' },
				h(`h${level}`, {}, h('button', { type: 'button', class: 'ctr-head-toggle', 'aria-label': 'Fold the section', title: 'Fold or open the section', on: { click: () => this.toggleSection(s) } }, icon('chevron')), renderInline(s.title)),
				passages.length > 0 && h('label', { class: 'ctr-check' }, check),
				tests, fold,
			),
		);
		head.dataset.s = String(s.index);
		return head;
	}

	private passageText(p: Passage, extra = ''): HTMLElement {
		const el = h('div', { class: `ctr-passage ${extra}`, tabindex: -1 });
		el.dataset.p = String(p.index);
		el.append(renderBlocks(p.description?.body ?? p.prose, this.links));
		const { host, data } = this;
		const tools: HTMLElement[] = [];
		if (host.postComment && data.tourFile && p.source) {
			const off = data.unavailable?.comments;
			tools.push(h('button', { type: 'button', class: 'ctr-tool', disabled: !!off, title: off ?? 'Comment on this paragraph (Shift+C)', 'aria-label': 'Comment on this paragraph', on: { click: () => this.commentOnText(p) } }, icon('comment')));
		}
		if (this.feedback) {
			tools.push(feedbackButton(() => this.root, kind => this.give(kind, { passage: p })));
		}
		if (tools.length > 0) {
			el.append(h('div', { class: 'ctr-on-text' }, ...tools));
		}
		const talk = h('div', { class: 'ctr-talk' });
		el.append(talk);
		this.drawTextThreads(p, talk);
		if (extra) {
			this.stops.push({ el, passage: p });
		}
		return el;
	}

	private drawTextThreads(p: Passage, talk: HTMLElement): void {
		const { tourFile, threads = [] } = this.data;
		const mine = tourFile && p.source ? threads.filter(t => t.file === tourFile && t.side === 'new' && t.endLine >= p.source!.startLine && t.endLine <= p.source!.endLine + 1) : [];
		talk.replaceChildren(...mine.map(t => threadElement(t, p.id, this.ctx)), this.writing.desk.slot(`text ${p.id}`, ''));
	}

	private readonly expanded = new Set<string>();

	private descriptionRow(p: Passage, text: HTMLElement): HTMLElement {
		const d = p.description!;
		const render = (files: FileEntry[], group: boolean, key: string, description?: HTMLElement): HTMLElement => {
			const paths = group ? d.paths : [files[0]?.file ?? d.paths[0]];
			const body = h('div', { class: 'ctr-file-item-body', hidden: true });
			const name = h('span', { class: 'ctr-file-item-name' }, ...paths.map((path, i) => {
				const slash = path.lastIndexOf('/') + 1;
				return h('span', { class: 'ctr-file-path' },
					h('span', { class: 'ctr-dir' }, h('bdi', {}, path.slice(0, slash))),
					h('span', { class: 'ctr-name' }, path.slice(slash) + (i < paths.length - 1 ? ', ' : '')));
			}));
			const added = files.reduce((n, f) => n + f.added, 0);
			const removed = files.reduce((n, f) => n + f.removed, 0);
			const button = h('button', { type: 'button', class: 'ctr-file-item-toggle', title: paths.join(', '), 'aria-expanded': 'false' },
				name, group && h('span', { class: 'ctr-dim' }, plural(files.length, 'file')),
				files.some(f => f.changedSince) && h('span', { class: group ? 'ctr-dim ctr-since is-group' : 'ctr-dim ctr-since' }, 'changed after this tour'),
				h('span', { class: 'ctr-file-item-count' },
					added > 0 && h('span', { class: 'ctr-plus' }, `+${added}`),
					removed > 0 && h('span', { class: 'ctr-minus' }, `−${removed}`)));
			const summary = h('div', { class: 'ctr-file-item' }, button, description);
			const toggle = () => {
				if (!body.hasChildNodes()) {
					if (!files.length) {
						body.append('No matching changed files.');
					} else if (group) {
						for (const f of files) {
							body.append(render([f], false, key + '/' + f.file));
						}
					} else {
						this.drawPatch(files[0], body);
					}
				}
				body.hidden = !body.hidden;
				button.setAttribute('aria-expanded', String(!body.hidden));
				if (body.hidden) {
					this.expanded.delete(key);
				} else {
					this.expanded.add(key);
				}
			};
			summary.addEventListener('click', e => {
				if (!(e.target as Element).closest('a, .ctr-on-text, .ctr-talk') && !window.getSelection()?.toString()) {
					toggle();
					this.watcher?.watch(this.targets());
					this.setPlace({ passage: p.index });
				}
			});
			if (this.expanded.has(key)) {
				toggle();
			}
			return h('div', {}, summary, body);
		};
		const row = h('section', { class: 'ctr-row is-description', tabindex: -1 }, render(d.files, d.group, p.id, text));
		this.stops.push({ el: row, passage: p });
		return row;
	}

	private drawPatch(file: FileEntry, body: HTMLElement): void {
		file.load?.();
		if (!file.current?.length) {
			const off = this.data.unavailable?.files;
			body.append(h('p', { class: 'ctr-dim' }, 'No patch available. ', this.host.openFile && h('button', {
				type: 'button', class: 'ctr-link', disabled: !!off, title: off,
				on: { click: () => this.host.openFile?.({ file: file.file, previousFile: file.previousFile, side: 'new', startLine: 1, endLine: 1 }) },
			}, 'Open file')));
			return;
		}
		for (const c of file.current) {
			const view = new ChangeView(c, this.ctx, { note: c.places.length ? this.whereabouts(c) : undefined });
			this.views.set(c, view);
			this.marks.push(() => view.refreshMark());
			body.append(view.element);
		}
	}

	private passageRow(p: Passage): HTMLElement {
		const text = this.passageText(p);
		if (p.description) {
			return this.descriptionRow(p, text);
		}
		if (p.prose.length === 0 && p.changes.length > 0) {
			text.classList.add('is-silent');
			text.prepend(h('p', { class: 'ctr-dim' }, 'No text for ' + (p.changes.length === 1 ? 'this change.' : `these ${p.changes.length} changes.`)));
		}
		const side: Node[] = p.asides.map((a, index) => {
			const el = this.aside(a.block);
			this.asides.push({ el, passage: p, index });
			if (this.feedback && a.block.t !== 'table' && parseInfo(a.block.info).flags.live) {
				el.querySelector('figcaption')?.append(feedbackButton(() => this.root, kind => this.give(kind, { passage: p, aside: index })));
			}
			return el;
		});
		let file = '';
		for (const c of p.changes) {
			const view = new ChangeView(c, this.ctx, { name: c.hunk.file !== file ? 'first' : 'again', folded: c.hunk.defaultCollapsed });
			file = c.hunk.file;
			this.views.set(c, view);
			this.marks.push(() => view.refreshMark());
			side.push(view.element);
		}
		// Text beside code. Without code, or with something that needs room, one under the other.
		const stacked = side.length > 0 && (p.changes.length === 0 || p.asides.some(a => this.needsRoom(a.block)));
		const row = h('section', { class: `ctr-row${side.length === 0 ? ' is-prose' : stacked ? ' is-stacked' : ''}`, tabindex: -1 },
			h('div', { class: 'ctr-text' }, h('div', { class: 'ctr-stick' }, text)),
			side.length > 0 && h('div', { class: 'ctr-code' }, ...side),
		);
		this.stops.push({ el: row, passage: p });
		return row;
	}

	private needsRoom(block: Passage['asides'][number]['block']): boolean {
		return block.t === 'table' ? !!block.plot && !!plotData(block) : !!parseInfo(block.info).flags.live;
	}

	private aside(block: Passage['asides'][number]['block']): HTMLElement {
		if (block.t === 'table') {
			const table = renderTable(block, this.links);
			const data = block.plot && plotData(block);
			if (!data) {
				return table;
			}
			const figure = plotFigure(data, table);
			this.plots.push(figure);
			return figure.element;
		}
		const info = parseInfo(block.info);
		if (!info.flags.live) {
			return codeBlock(block.text, info.language);
		}
		const { caption, rest } = captionOf(block.text);
		const code = codeBlock(rest, info.language);
		if (!this.host.renderExample) {
			return caption ? h('figure', {}, h('figcaption', {}, h('span', { class: 'ctr-caption' }, caption)), code) : code;
		}
		const example = liveExample(this.host, block.text, info, code, caption, this.appearance(), () => this.giveFocusBack());
		this.examples.push(example);
		this.drawer.watch(example.element, () => example.load());
		return example.element;
	}

	private ending(): HTMLElement {
		const { leftOut, missing } = this.review;
		const next = h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.nextUnviewed() } }, 'Go to the next one not viewed');
		const line = h('p', {});
		this.marks.push(() => {
			const { done, of } = this.total();
			line.textContent = of === 0 ? 'The end.' : done === of ? 'You have viewed every change in this tour.' : `You have viewed ${done} of ${plural(of, 'change')}. `;
			if (done < of) {
				line.append(next);
			}
		});
		this.drawOutside();
		const rows = leftOut.map(l => {
			const { marker, count, files } = l;
			const where = marker.startLine !== undefined && marker.endLine !== undefined && marker.endLine > 0 ? `, lines ${marker.startLine}\u2013${marker.endLine}` : '';
			const target = files[0] && this.review.files.find(f => f.file === files[0]);
			return h('li', {},
				target ? h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.jump(() => this.showFile(target)) } }, h('code', {}, marker.file)) : h('code', {}, marker.file),
				where, count !== undefined && count > 0 && h('span', { class: 'ctr-dim' }, ` ${plural(count, 'change')}`),
				h('p', { class: marker.reason ? '' : 'ctr-dim' }, marker.reason ?? 'No reason given.'),
			);
		});
		return h('section', { class: 'ctr-row ctr-ending is-prose' }, h('div', { class: 'ctr-text' },
			line,
			(rows.length > 0 || missing.length > 0) && h('h2', {}, 'Not in this tour'),
			rows.length > 0 && h('ul', { class: 'ctr-left-out' }, ...rows),
			missing.length > 0 && h('p', {}, `${plural(missing.length, 'change')} the tour says nothing about. `, h('button', { type: 'button', class: 'ctr-link', on: { click: () => this.goToMissing() } }, 'Show')),
			this.outside,
		));
	}

	/** Fit plots to their width. And text taller than the screen sticks with its end, not its beginning. */
	private fitText(): void {
		this.plots.forEach(p => p.fit());
		if (this.view !== 'tour' || this.single) {
			return;
		}
		const room = this.scroller.clientHeight;
		const sticks = [...this.page.querySelectorAll<HTMLElement>('.ctr-stick')];
		const heights = sticks.map(s => s.offsetHeight);
		sticks.forEach((s, i) => { s.style.top = `${Math.min(TOP, room - heights[i] - TOP)}px`; });
	}

	private drawOutline(): void {
		const items = this.review.sections.map(s => {
			const passages = allPassages(s);
			const count = h('span', { class: 'ctr-dim' });
			const button = h('button', { type: 'button', class: `depth-${Math.min(s.depth, 3)}`, on: { click: () => { this.toggleOutline(false); this.jump(() => this.goToSection(s), 'outline'); } } }, h('span', {}, s.titleText), this.noteCount(p => !!p.change.passage && passages.includes(p.change.passage)), count);
			button.dataset.s = String(s.index);
			this.marks.push(() => {
				const { done, of } = progressOf(passages, this.viewed);
				count.textContent = of === 0 ? '' : done === of ? '✓' : done > 0 ? `${done}/${of}` : String(of);
				count.setAttribute('aria-label', done === of ? 'viewed' : `${done} of ${of} viewed`);
				button.classList.toggle('is-done', of > 0 && done === of);
			});
			return h('li', {}, button);
		});
		const start = h('button', { type: 'button', on: { click: () => { this.toggleOutline(false); this.jump(() => this.goStart(), 'outline'); } } }, h('span', {}, 'Start'));
		start.dataset.s = '-1';
		this.outline.setAttribute('aria-label', 'Outline');
		this.outline.replaceChildren(h('ol', {}, h('li', {}, start), ...items));
	}

	// ------------------------------------------------------------ findings

	private placed(): PlacedNote[] {
		return this.view === 'tour' ? this.notes.tour : this.notes.files;
	}

	/** How many open findings there are, for the outline. */
	private noteCount(here: (p: PlacedNote) => boolean): HTMLElement {
		const el = h('span', { class: 'ctr-notes' });
		this.marks.push(() => {
			const n = new Set(this.placed().filter(p => isOpen(p.note) && here(p)).map(p => p.note.id)).size;
			el.replaceChildren(...n === 0 ? [] : [icon('note'), String(n)]);
			el.title = n === 0 ? '' : plural(n, 'finding');
		});
		return el;
	}

	/** Findings at no hunk of the tour: nothing the host gives us may vanish. */
	private drawOutside(): void {
		const { outside } = this.notes;
		this.outside.replaceChildren(...outside.length === 0 ? [] : [
			h('h2', {}, 'Findings outside this tour'),
			...[...new Set(outside.map(n => n.id))].map(id => {
				// Once, with all its places.
				const places = outside.filter(n => n.id === id);
				return noteElement(places[0], this.links, h('span', {}, ...places.flatMap((n, i) => [i > 0 && '; ', ...this.placeOf(n)])));
			}),
		]);
	}

	/** Where a finding outside the tour is: its file, which leads there, and its lines if they are known. */
	private placeOf(note: ReviewNote): Node[] {
		const lines = note.endLine < 1 ? '' : note.startLine === note.endLine ? `, line ${note.endLine}` : `, lines ${note.startLine}\u2013${note.endLine}`;
		const at = this.notes.files.find(p => p.note === note);
		const file = this.review.files.find(f => f.file === note.file);
		const name = h('code', {}, note.file);
		return [at || file ? h('button', {
			type: 'button', class: 'ctr-link', on: { click: () => this.jump(() => at ? this.showInFiles(at.change, at.row) : this.showFile(file!)) }
		}, name) : name, document.createTextNode(lines)];
	}

	private setNotes(old: ReviewNote[]): void {
		const before = this.offsetOfPlace();
		const top = this.scroller.scrollTop;
		const notes = this.data.notes ?? [];
		this.notes = placeNotes(this.review, notes);
		const files = new Set([...old, ...notes].filter(n => !(old.includes(n) && notes.includes(n))).map(n => n.file));
		this.writing.desk.keep(() => {
			for (const [c, view] of this.views) {
				if (files.has(c.hunk.file) || c.hunk.previousFile && files.has(c.hunk.previousFile)) {
					view.render();
				}
			}
		});
		this.drawOutside();
		this.refreshMarks();
		this.scrollTo(this.view === 'tour' ? top + this.offsetOfPlace() - before : top);
	}

	private moveNote(by: 1 | -1): void {
		const list = this.placed().filter(p => isOpen(p.note));
		const all = this.view === 'tour' ? this.review.changes : this.review.files.flatMap(f => f.changes);
		const change = this.view === 'tour' ? this.place.change : this.fileChange;
		let next: PlacedNote | undefined;
		const last = list.findIndex(p => p.note.id === this.note?.note.id);
		if (last !== -1 && list[last].change === change) {
			next = list[last + by];
		} else {
			// From wherever the reader is: the change here counts as ahead.
			const at = change ? all.indexOf(change) : this.view === 'tour' ? all.findIndex(c => c.passage!.index >= this.place.passage) : 0;
			const from = at === -1 ? all.length : at;
			next = by === 1 ? list.find(p => all.indexOf(p.change) >= from) : [...list].reverse().find(p => all.indexOf(p.change) < from);
		}
		if (next) {
			const go = next;
			this.jump(() => {
				if (this.view === 'tour') {
					this.goTo({ passage: go.change.passage!.index, change: go.change }, { row: go.row, quiet: true });
				} else {
					this.showInFiles(go.change, go.row);
				}
				this.note = go;
				const el = [...this.views.get(go.change)!.element.querySelectorAll<HTMLElement>('.ctr-note')].find(e => e.dataset.note === go.note.id);
				el?.focus({ preventScroll: true });
				this.announce(`Finding ${list.indexOf(go) + 1} of ${list.length}: ${go.note.headline}`);
			});
		} else if (by === 1 && this.view === 'tour' && this.notes.outside.some(isOpen)) {
			this.jump(() => {
				this.scroller.scrollTop += this.topOf(this.outside) - TOP;
				this.outside.querySelector<HTMLElement>('.ctr-note:not(.is-closed)')?.focus({ preventScroll: true });
			});
		} else {
			this.announce(list.length === 0 ? 'No findings' : by === 1 ? 'No more findings after this' : 'No findings before this');
		}
	}

	// ------------------------------------------------------------ all changes

	private drawFiles(): void {
		for (const file of this.review.files) {
			file.load?.();
		}
		this.notes = placeNotes(this.review, this.data.notes ?? []);
		const { files } = this.review;
		const out = files.map(f => {
			const marks = f.changes.flatMap(c => c.marks);
			const check = h('input', { type: 'checkbox', title: 'File viewed (Shift+V)', 'aria-label': `File viewed: ${f.file}`, on: { change: () => this.askViewed(marks, check.checked) } });
			this.marks.push(() => {
				const done = marks.filter(m => this.viewed.has(m)).length;
				check.checked = marks.length > 0 && done === marks.length;
				check.indeterminate = done > 0 && done < marks.length;
			});
			const slash = f.file.lastIndexOf('/') + 1;
			const body = h('div', { class: 'ctr-file-body' });
			const toggle = h('button', { type: 'button', class: 'ctr-head-toggle', 'aria-label': 'Fold the file', title: 'Fold or open the file', on: { click: () => fold(!body.hidden) } }, icon('chevron'));
			const fold = (on: boolean) => {
				body.hidden = on;
				this.toggled.set(f.file, on);
				toggle.setAttribute('aria-expanded', String(!on));
			};
			for (const c of f.changes) {
				const view = new ChangeView(c, this.ctx, { note: this.whereabouts(c, f.changedSince ? undefined : f.described) });
				this.views.set(c, view);
				this.marks.push(() => view.refreshMark());
				body.append(view.element);
			}
			if (f.changes.length === 0) {
				body.append(h('p', { class: 'ctr-dim ctr-none' }, f.leftOut ? `Left out of the tour${f.leftOut.reason ? `: ${f.leftOut.reason}` : '.'}` : 'No text to show: renamed only, binary or too large.'));
			}
			fold(this.toggled.get(f.file) ?? (marks.length > 0 && marks.every(m => this.viewed.has(m)) && !f.changes.some(c => this.writing.busy(c))));
			const el = h('section', { class: 'ctr-file', tabindex: -1, 'aria-label': f.file },
				h('header', { class: 'ctr-file-head' }, toggle, h('label', { class: 'ctr-check' }, check),
					h('h2', { title: f.file }, h('span', { class: 'ctr-dir' }, h('bdi', {}, f.file.slice(0, slash))), h('span', { class: 'ctr-name' }, f.file.slice(slash))),
					h('span', { class: 'ctr-count' }, f.added > 0 && h('span', { class: 'ctr-plus' }, `+${f.added}`), f.removed > 0 && h('span', { class: 'ctr-minus' }, `\u2212${f.removed}`)),
					f.previousFile && f.previousFile !== f.file && h('span', { class: 'ctr-dim ctr-from' }, `was ${f.previousFile}`),
				), body);
			this.fileStops.push(el);
			return el;
		});
		this.page.replaceChildren(...out, ...(files.length === 0 ? [h('p', { class: 'ctr-dim' }, 'There are no changes.')] : []));
	}

	/** From a hunk back to its places in the tour, or why it has none. */
	private whereabouts(c: Change, description?: Passage): Node | undefined {
		if (!c.places.length && description) {
			return h('button', { type: 'button', class: 'ctr-link', on: {
				click: () => this.jump(() => this.goTo({ passage: description.index })),
			} }, description.section?.titleText ?? 'The changed files');
		}
		if (c.places.length === 0) {
			return h('span', { class: 'ctr-where' }, c.leftOut ? `Left out of the tour${c.leftOut.reason ? `: ${c.leftOut.reason}` : '.'}` : 'Not in the tour.');
		}
		const seen = new Set<Passage>();
		const links = c.places.filter(p => !seen.has(p.passage!) && seen.add(p.passage!)).map(p => h('button', {
			type: 'button', class: 'ctr-link', title: inlineText(leadOf(p.passage!)) || undefined, on: { click: () => this.jump(() => this.goTo({ passage: p.passage!.index, change: p })) }
		}, p.passage!.section?.titleText ?? 'Start'));
		return h('span', { class: 'ctr-where' }, 'In the tour: ', ...links.flatMap((l, i) => i > 0 ? [', ', l] : [l]));
	}

	private drawFileList(): void {
		const items: HTMLElement[] = [];
		let dir: string | undefined;
		this.review.files.forEach((f, i) => {
			const slash = f.file.lastIndexOf('/') + 1;
			if (f.file.slice(0, slash) !== dir) {
				dir = f.file.slice(0, slash);
				items.push(h('li', { class: 'ctr-outline-dir', title: dir }, h('bdi', {}, dir || './')));
			}
			const marks = f.changes.flatMap(c => c.marks);
			const count = h('span', { class: 'ctr-dim' });
			const button = h('button', { type: 'button', title: f.file, on: { click: () => { this.toggleOutline(false); this.goToFile(i); this.moved('outline'); } } }, h('span', {}, f.file.slice(slash)), this.noteCount(p => f.changes.includes(p.change)), count);
			button.dataset.f = String(i);
			this.marks.push(() => {
				const done = marks.length > 0 && marks.every(m => this.viewed.has(m));
				count.textContent = done ? '✓' : marks.length > 1 ? String(marks.length) : '';
				button.classList.toggle('is-done', done);
			});
			items.push(h('li', {}, button));
		});
		this.outline.setAttribute('aria-label', 'Files');
		this.outline.replaceChildren(h('ol', { class: 'is-files' }, ...items));
	}

	// ------------------------------------------------------------ sections

	private isFolded(s: Section): boolean {
		return this.toggled.get(s.id) ?? s.folded;
	}

	/** The outermost folded section a passage is in. */
	private foldedAround(p: Passage): Section | undefined {
		let out: Section | undefined;
		for (let s = p.section; s; s = s.parent) {
			if (this.isFolded(s)) {
				out = s;
			}
		}
		return out;
	}

	private headOf(s: Section): HTMLElement {
		return this.page.querySelector<HTMLElement>(`.ctr-head[data-s="${s.index}"]`)!;
	}

	private applyFolding(): void {
		for (const stop of this.stops) {
			stop.el.hidden = !!this.foldedAround(stop.passage);
		}
		for (const s of this.review.sections) {
			const head = this.headOf(s);
			const folded = this.isFolded(s);
			head.classList.toggle('is-folded', folded);
			head.querySelector('.ctr-head-toggle')!.setAttribute('aria-expanded', String(!folded));
			let hidden = false;
			for (let p = s.parent; p; p = p.parent) {
				hidden ||= this.isFolded(p);
			}
			head.hidden = hidden;
		}
	}

	private toggleSection(s: Section, folded = !this.isFolded(s)): void {
		const head = this.headOf(s);
		const before = head.getBoundingClientRect().top;
		this.toggled.set(s.id, folded);
		this.recorder?.add({ type: 'fold', what: s.titleText, open: !folded });
		this.applyFolding();
		this.fitText();
		this.scrollTo(this.scroller.scrollTop + head.getBoundingClientRect().top - before);
	}

	/** Open whatever hides a passage. */
	private unfoldAround(p: Passage): void {
		let any = false;
		for (let s = p.section; s; s = s.parent) {
			if (this.isFolded(s)) {
				this.toggled.set(s.id, false);
				any = true;
			}
		}
		if (any) {
			this.applyFolding();
			this.fitText();
		}
	}

	// ------------------------------------------------------------ position

	private elementOf(p: Passage): HTMLElement {
		const folded = this.foldedAround(p);
		return folded ? this.headOf(folded) : this.stops[p.index].el;
	}

	/** The headings directly above a passage, which belong in view with it. */
	private leadingHead(p: Passage): HTMLElement | undefined {
		const { order } = this.review;
		let i = order.indexOf(p) - 1;
		while (i > 0 && isSection(order[i]) && isSection(order[i - 1])) {
			i--;
		}
		const s = order[i];
		if (!s || !isSection(s)) {
			return undefined;
		}
		const head = this.headOf(s);
		return head.hidden ? undefined : head;
	}

	private topOf(el: HTMLElement): number {
		return el.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
	}

	private offsetOfPlace(): number {
		const p = this.review.passages[this.place.passage];
		return p && this.view === 'tour' && this.stops.length > 0 ? this.topOf(this.elementOf(p)) : TOP;
	}

	private keepOffset(): void {
		// Between a change of the width and `onResize` the place is where the
		// browser happened to put it. That is not where the reader had it.
		if (!this.gone && !this.isGone() && this.root.clientWidth === this.width) {
			this.offset = this.offsetOfPlace();
		}
	}

	private saved(): SavedPosition | undefined {
		return savePlace(this.review, this.place, this.gone || this.isGone() ? this.offset : this.offsetOfPlace());
	}

	private scrollTo(top: number): void {
		this.readerUntil = 0;
		this.scroller.scrollTop = top;
		this.top = this.expectedTop = this.scroller.scrollTop;
	}

	private readonly onScroll = () => {
		if (this.gone || this.isGone()) {
			return;
		}
		this.keepOffset();
		const { scrollTop } = this.scroller;
		if (Math.abs(scrollTop - this.expectedTop) < 1.5) {
			this.top = scrollTop;
			return;
		}
		// A page in a frame that scrolls to its own cursor scrolls us, too.
		// When the reader did nothing and an example is starting, it was that.
		if (performance.now() > this.readerUntil && this.examples.some(e => e.restless()) && document.hasFocus()) {
			this.scrollTo(this.top);
			return;
		}
		this.top = scrollTop;
		this.expectedTop = -1;
		if (this.frame === 0) {
			this.frame = requestAnimationFrame(() => {
				this.frame = 0;
				if (!this.isGone()) {
					this.locate();
				}
			});
		}
	};

	private readonly onReader = (e: Event) => {
		if (e.type === 'pointermove' && (e as PointerEvent).buttons === 0) {
			return;
		}
		// A flick goes on after the finger is gone, a drag of the scroll bar without further events.
		const ms = e.type.startsWith('touch') ? 3000 : e.type === 'pointerdown' && e.target === this.scroller ? 5000 : 600;
		this.readerUntil = Math.max(this.readerUntil, performance.now() + ms);
	};

	/** To what had the focus before a frame took it, a comment being written perhaps. */
	private giveFocusBack(): void {
		const last = this.lastFocus;
		(last?.isConnected && !last.closest('.ctr-live') ? last : this.scroller).focus({ preventScroll: true });
	}

	/**
	 * VS Code clears the focus when it takes the keyboard, for Ctrl+P say. Back
	 * from there, the rest of a comment would be typed as commands.
	 */
	private readonly onWindow = (e: Event) => {
		const { lost } = this;
		if (e.type === 'blur') {
			// Not what the reader had left before.
			if (lost && performance.now() - lost.at > 100) {
				this.lost = undefined;
			}
		} else if (lost?.el.isConnected && document.activeElement === document.body) {
			lost.el.focus({ preventScroll: true });
		}
	};

	/** The last of `list` that starts above the eye. Its tops ascend. */
	private atEye(list: HTMLElement[]): number {
		let lo = 0;
		let hi = list.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (this.topOf(list[mid]) <= EYE) {
				lo = mid;
			} else {
				hi = mid - 1;
			}
		}
		return lo;
	}

	/** Set the position to what the reader scrolled to. */
	private locate(): void {
		if (this.view === 'files') {
			if (this.fileStops.length > 0) {
				this.file = this.atEye(this.fileStops);
				const { changes } = this.review.files[this.file];
				const body = this.fileStops[this.file].querySelector<HTMLElement>('.ctr-file-body')!;
				this.fileChange = body.hidden ? changes[0] : changes[this.atEye(changes.map(c => this.views.get(c)!.element))];
				this.showPlace();
			}
			return;
		}
		// Of a folded section only the head is there; its first passage stands for it.
		const list: { el: HTMLElement; passage: Passage }[] = [];
		let last: HTMLElement | undefined;
		for (const s of this.stops) {
			const el = s.el.hidden ? this.elementOf(s.passage) : s.el;
			if (el !== last) {
				list.push({ el, passage: s.passage });
			}
			last = el;
		}
		if (list.length === 0) {
			return;
		}
		let i = this.atEye(list.map(x => x.el));
		// Between two sections the one above may be gone from the screen, but for its last line, while the next is still below the eye.
		if (i + 1 < list.length && this.topOf(list[i].el) + list[i].el.offsetHeight < EYE / 2) {
			i++;
		}
		const { passage, el } = list[i];
		const views = passage.changes.map(c => this.views.get(c)!.element);
		const change = passage.changes[el.hidden || views.length === 0 ? 0 : this.atEye(views)];
		this.setPlace({ passage: passage.index, change });
	}

	private setPlace(place: Place): void {
		this.place = place;
		this.showPlace();
	}

	/** Show the position: in the text, in the code, in the outline and in the bar. */
	private showPlace(): void {
		this.root.querySelectorAll('.is-here').forEach(el => el.classList.remove('is-here'));
		let key: string;
		if (this.view === 'tour') {
			const p = this.review.passages[this.place.passage];
			if (!p) {
				return;
			}
			this.elementOf(p).classList.add('is-here');
			const change = this.place.change && this.views.get(this.place.change);
			change?.element.classList.add('is-here');
			key = `[data-s="${p.section?.index ?? -1}"]`;
			this.placeButton.textContent = p.section?.titleText ?? this.review.doc.title;
		} else {
			const el = this.fileStops[this.file];
			el?.classList.add('is-here');
			const change = this.fileChange && this.views.get(this.fileChange);
			change?.element.classList.add('is-here');
			key = `[data-f="${this.file}"]`;
			const file = this.review.files[this.file]?.file ?? '';
			this.placeButton.textContent = this.root.classList.contains('is-narrow') ? file.slice(file.lastIndexOf('/') + 1) : file;
		}
		const now = this.outline.querySelector<HTMLElement>(key);
		const old = this.outline.querySelector('[aria-current]');
		if (now !== old) {
			old?.removeAttribute('aria-current');
			now?.setAttribute('aria-current', 'true');
			if (now && this.outline.scrollHeight > this.outline.clientHeight) {
				const a = now.getBoundingClientRect();
				const b = this.outline.getBoundingClientRect();
				if (a.top < b.top + 40 || a.bottom > b.bottom - 40) {
					this.outline.scrollTop += a.top - b.top - b.height / 3;
				}
			}
		}
		this.keepOffset();
		this.save();
	}

	private announce(text: string): void {
		this.status.textContent = text;
	}

	/** Say why a key did nothing, to everybody. */
	private refuse(why: string): void {
		this.strip.show([h('span', { class: 'ctr-strip-text' }, why)]);
		this.announce(why);
	}

	/**
	 * Go to a paragraph, or to one of its changes. Its first change comes into
	 * view with the text, unless `change` asks for the change itself.
	 */
	private goTo(place: Place, o: { offset?: number; row?: number; quiet?: boolean; change?: boolean } = {}): void {
		if (this.view !== 'tour') {
			this.view = 'tour';
			this.draw();
		}
		const p = this.review.passages[place.passage];
		if (!p) {
			this.scrollTo(0);
			return;
		}
		const view = place.change && this.views.get(place.change);
		if (o.row !== undefined) {
			this.unfoldAround(p);
		}
		const el = this.elementOf(p);
		let top = this.topOf(o.offset === undefined ? this.leadingHead(p) ?? el : el) - (o.offset ?? TOP);
		if (view && !this.foldedAround(p) && o.offset === undefined) {
			const first = p.changes[0] === place.change && !(o.change && p.asides.length > 0);
			if (o.row !== undefined) {
				const within = view.reveal(o.row);
				top = this.topOf(view.element) + within - this.scroller.clientHeight * 0.3;
			} else if (!first) {
				top = this.topOf(view.element) - TOP;
			}
		}
		this.scrollTo(this.scroller.scrollTop + top);
		if (view && o.row !== undefined) {
			view.flash(o.row);
		}
		this.setPlace(place);
		if (!o.quiet) {
			this.focus(place.change && view && p.changes[0] !== place.change ? view.element : el);
			this.announce(`Paragraph ${p.index + 1} of ${this.review.passages.length}${p.section ? `, ${p.section.titleText}` : ''}`);
		}
	}

	private focus(el: HTMLElement): void {
		if (this.root.contains(scopeOf(this.root).activeElement) || document.activeElement === document.body) {
			el.focus({ preventScroll: true });
		}
	}

	private goHere(): void {
		if (this.view === 'tour') {
			this.goTo(this.place.change ? { ...this.place, change: this.review.passages[this.place.passage].changes[0] } : this.place);
		} else {
			this.goToFile(this.file);
		}
	}

	private goStart(): void {
		this.goTo({ passage: 0, change: this.review.passages[0]?.changes[0] }, { quiet: true });
		this.scrollTo(0);
	}

	private goToSection(s: Section): void {
		const first = allPassages(s)[0];
		if (this.view !== 'tour') {
			this.view = 'tour';
			this.draw();
		}
		if (s.parent && this.headOf(s).hidden) {
			for (let p: Section | undefined = s.parent; p; p = p.parent) {
				this.toggled.set(p.id, false);
			}
			this.applyFolding();
		}
		const head = this.headOf(s);
		this.scrollTo(this.scroller.scrollTop + this.topOf(head) - TOP);
		if (first) {
			this.setPlace({ passage: first.index, change: first.changes[0] });
		}
		this.focus(head);
		this.announce(s.titleText);
	}

	/** Remember where we are before going far, so that `b` leads back. */
	private jump(go: () => void, how: Move = 'link'): void {
		this.history.push({ view: this.view, saved: this.saved(), file: this.file, fileChange: this.fileChange, top: this.scroller.scrollTop });
		if (this.history.length > 50) {
			this.history.shift();
		}
		go();
		this.moved(how);
	}

	private moved(how: Move, key?: string): void {
		// The key that led here says so itself.
		if (this.recorder && (!this.inKey || key)) {
			const change = this.view === 'files' ? this.fileChange : this.place.change;
			const p = this.review.passages[this.place.passage];
			this.recorder.add({ type: 'move', how, key, to: change ? this.nameOf(change) : this.view === 'files' ? this.review.files[this.file]?.file ?? '' : p?.id ?? '' });
		}
	}

	private nameOf(c: Change): string {
		return `${c.hunk.file}:${c.hunk.startLine}`;
	}

	private headSha(): string | undefined {
		return this.data.pullRequest?.headSha ?? this.review.doc.headSha;
	}

	private back(): void {
		const last = this.history.pop();
		if (!last) {
			this.announce('Nothing to go back to');
			return;
		}
		if (last.view === 'tour') {
			const place = findPlace(this.review, last.saved);
			if (place) {
				this.goTo(place, { offset: last.saved?.offset });
			}
		} else {
			this.view = 'files';
			this.draw();
			this.file = last.file;
			this.fileChange = last.fileChange;
			this.scrollTo(last.top);
			this.showPlace();
		}
	}

	private move(by: 1 | -1): void {
		if (this.view === 'files') {
			this.goToFile(Math.min(this.review.files.length - 1, Math.max(0, this.file + by)));
			return;
		}
		const { passages } = this.review;
		const here = passages[this.place.passage] && this.elementOf(passages[this.place.passage]);
		// Back first goes to the top of the paragraph itself, when that is out of sight.
		if (by === -1 && here && this.topOf(here) < -LINE) {
			this.goTo({ passage: this.place.passage, change: passages[this.place.passage].changes[0] });
			return;
		}
		let i = this.place.passage + by;
		while (passages[i] && this.elementOf(passages[i]) === here) {
			i += by;
		}
		// Going back into a folded section means its first passage.
		while (by === -1 && passages[i - 1] && this.elementOf(passages[i - 1]) === this.elementOf(passages[i])) {
			i--;
		}
		if (passages[i]) {
			this.goTo({ passage: i, change: passages[i].changes[0] });
		} else if (by === 1) {
			this.scrollTo(this.scroller.scrollHeight);
			this.announce('End of the tour');
		} else {
			this.scrollTo(0);
		}
	}

	private moveSection(by: 1 | -1): void {
		if (this.view === 'files') {
			this.move(by);
			return;
		}
		const visible = this.review.sections.filter(s => !this.headOf(s).hidden);
		const now = this.review.passages[this.place.passage]?.section;
		const at = visible.findIndex(s => s === (now && this.foldedAround(this.review.passages[this.place.passage]) || now));
		if (by === -1 && at >= 0 && this.topOf(this.headOf(visible[at])) < -LINE) {
			this.goToSection(visible[at]);
			return;
		}
		const next = visible[at === -1 && by === 1 ? 0 : at + by];
		if (next) {
			this.goToSection(next);
		} else if (by === -1) {
			this.goStart();
		} else {
			this.scrollTo(this.scroller.scrollHeight);
		}
	}

	private moveChange(by: 1 | -1): void {
		if (this.view === 'files') {
			const all = this.review.files.flatMap(f => f.changes);
			const next = all[all.indexOf(this.fileChange!) + by];
			if (next) {
				this.showInFiles(next);
			}
			return;
		}
		const { changes, passages } = this.review;
		const now = this.place.change;
		let i = now ? now.index + by : by === 1 ? changes.findIndex(c => c.passage!.index > this.place.passage) : changes.filter(c => c.passage!.index < this.place.passage).length - 1;
		const here = this.elementOf(passages[this.place.passage]);
		while (changes[i] && this.foldedAround(changes[i].passage!) && this.elementOf(changes[i].passage!) === here) {
			i += by;
		}
		if (changes[i]) {
			this.goTo({ passage: changes[i].passage!.index, change: changes[i] }, { change: true });
		}
	}

	private nextUnviewed(): void {
		const { changes } = this.review;
		const from = this.place.change?.index ?? -1;
		const next = [...changes.slice(from + 1), ...changes.slice(0, from + 1)].find(c => !isViewed(c, this.viewed));
		if (next) {
			this.jump(() => {
				this.unfoldAround(next.passage!);
				this.goTo({ passage: next.passage!.index, change: next }, { change: true });
			});
		} else {
			this.announce('Every change is viewed');
		}
	}

	private toCounterpart(): void {
		const from = this.review.passages[this.place.passage];
		if (this.view !== 'tour' || !from) {
			return;
		}
		const to = counterpart(this.review, from);
		if (to) {
			this.jump(() => {
				this.unfoldAround(to);
				this.goTo({ passage: to.index, change: to.changes[0] });
				this.announce(isTests(to) ? 'Tests' : 'Code under test');
			});
		} else {
			this.announce('No tests found for this section');
		}
	}

	// ------------------------------------------------------------ files

	private show(view: View): void {
		if (view === this.view) {
			return;
		}
		if (view === 'files') {
			const c = this.place.change;
			const match = c && this.review.files.flatMap(f => f.changes).find(x => x.places.includes(c));
			this.jump(() => {
				if (match) {
					this.showInFiles(match);
				} else {
					this.view = 'files';
					this.draw();
					this.goToFile(this.file);
				}
			});
		} else {
			const place = this.fileChange?.places[0];
			const same = this.fileChange?.places.find(p => p === this.place.change);
			this.jump(() => this.goTo(same || !place ? this.place : { passage: place.passage!.index, change: place }));
		}
	}

	private showInFiles(c: Change, row?: number): void {
		if (this.view !== 'files') {
			this.view = 'files';
			this.draw();
		}
		this.file = this.review.files.findIndex(f => f.changes.includes(c));
		this.fileChange = c;
		const body = this.fileStops[this.file].querySelector<HTMLElement>('.ctr-file-body')!;
		if (body.hidden) {
			this.fileStops[this.file].querySelector<HTMLElement>('.ctr-head-toggle')!.click();
		}
		const view = this.views.get(c)!;
		const within = row === undefined ? -56 : view.reveal(row) - this.scroller.clientHeight * 0.3;
		this.scrollTo(this.scroller.scrollTop + this.topOf(view.element) + within);
		if (row !== undefined) {
			view.flash(row);
		}
		this.showPlace();
		this.focus(view.element);
	}

	private showFile(f: FileEntry): void {
		if (this.view !== 'files') {
			this.view = 'files';
			this.draw();
		}
		this.goToFile(this.review.files.indexOf(f));
	}

	private goToFile(i: number): void {
		const el = this.fileStops[i];
		if (el) {
			this.file = i;
			this.fileChange = this.review.files[i].changes[0];
			this.scrollTo(this.scroller.scrollTop + this.topOf(el));
			this.showPlace();
			this.focus(el);
			this.announce(this.review.files[i].file);
		}
	}

	// ------------------------------------------------------------ marks

	private total(): { done: number; of: number } {
		const { changes } = this.review;
		return { done: changes.filter(c => isViewed(c, this.viewed)).length, of: changes.length };
	}

	private refreshMarks(): void {
		this.marks.forEach(f => f());
		const { done, of } = this.total();
		this.progress.replaceChildren(...of === 0 ? [] : [`${done}`, h('span', { class: 'ctr-long' }, ' of '), h('span', { class: 'ctr-short' }, '/'), `${of}`, h('span', { class: 'ctr-long' }, ' viewed')]);
		this.progress.title = of === 0 ? '' : `${done} of ${plural(of, 'change')} viewed`;
		this.progressLine.style.width = `${of === 0 ? 0 : done / of * 100}%`;
	}

	private setViewed(marks: string[], on: boolean, by: MarkedBy | 'undo' = 'hand'): void {
		const changed = [...new Set(marks)].filter(m => this.viewed.has(m) !== on);
		for (const m of changed) {
			if (on) {
				this.viewed.add(m);
				this.by.set(m, by as MarkedBy);
				this.cleared.delete(m);
			} else {
				this.viewed.delete(m);
				this.by.delete(m);
				this.cleared.add(m);
			}
			if (by === 'reading') {
				this.unasked.set(m, performance.now());
			} else {
				this.unasked.delete(m);
			}
		}
		for (const m of changed) {
			if (on) {
				this.unsaved.viewed[m] = by as MarkedBy;
				this.unsaved.cleared = this.unsaved.cleared.filter(x => x !== m);
			} else {
				delete this.unsaved.viewed[m];
				this.unsaved.cleared.push(m);
			}
		}
		if (changed.length > 0) {
			this.recorder?.add({ type: 'mark', on, by, marks: changed });
		}
		this.refreshMarks();
		this.save(changed.length > 0);
	}

	/**
	 * The reader asked, by box or key, for `marks` to be `on`. Unticking what has only just ticked by
	 * itself was meant for the empty box: it stays ticked, by hand.
	 */
	private askViewed(marks: string[], on: boolean): void {
		const since = performance.now() - UNSEEN;
		if (!on && marks.some(m => (this.unasked.get(m) ?? -Infinity) > since)) {
			marks.forEach(m => this.viewed.delete(m));
			this.setViewed(marks, true);
		} else {
			this.setViewed(marks, on);
		}
	}

	/** Another screen with this tour did this. What was done here since stands. */
	private markedElsewhere({ viewed, cleared, read }: MarkChanges): void {
		const mine = new Set([...Object.keys(this.unsaved.viewed), ...this.unsaved.cleared]);
		for (const [mark, by] of Object.entries(viewed)) {
			if (!mine.has(mark)) {
				if (!this.viewed.has(mark)) {
					this.unasked.set(mark, performance.now());
				}
				this.viewed.add(mark);
				this.by.set(mark, by);
				this.cleared.delete(mark);
			}
		}
		for (const mark of cleared) {
			if (!mine.has(mark)) {
				this.viewed.delete(mark);
				this.unasked.delete(mark);
				this.by.delete(mark);
				this.cleared.add(mark);
			}
		}
		this.reading?.restore(read ?? {});
		const before = this.offsetHere();
		this.refreshMarks();
		const by = this.offsetHere() - before;
		if (by !== 0) {
			this.scrollTo(this.scroller.scrollTop + by);
		}
	}

	// ------------------------------------------------------------ reading

	/** Everything whose time in view counts, as it is drawn now. */
	private targets(): Target[] {
		const { rules } = this;
		const once = <T>(make: () => T) => {
			let made: T | undefined;
			return () => {
				made ??= make();
				return made;
			};
		};
		const open = (marks: string[]) => marks.some(m => !this.viewed.has(m) && !this.cleared.has(m));
		const out: Target[] = [];
		for (const [c, view] of this.views) {
			const parts = once(() => partsOf(rowsFor(c.hunk), rules, isPiece(c) ? c.focus : undefined));
			const partsIn = (ranges: Range[]) => {
				const { partAt } = parts();
				return [...new Set(ranges.flatMap(([a, b]) => [...partAt.slice(a, b)]))].filter(i => i !== -1);
			};
			const thing = once((): Thing => ({ key: c.marks.join(), costs: parts().costs, shown: () => partsIn(view.shownRows()) }));
			out.push({
				el: view.element, name: this.nameOf(c), kind: 'hunk',
				look: (top, bottom) => view.rowsBetween(top, bottom),
				thing,
				parts: partsIn,
				// What was folded when the box ticked is counted when the reader opens it.
				isOpen: () => open(c.marks) || !c.marks.some(m => this.cleared.has(m)) && !!this.reading && this.reading.count(c.marks.join()) > 0 && !this.reading.isWhole(thing()),
			});
		}
		if (this.view === 'files') {
			return out;
		}
		// Most of a block, or half the screen of a long one.
		const seen = (el: Element, top: number, bottom: number) => {
			const box = el.getBoundingClientRect();
			return box.height > 0 && Math.min(box.bottom, bottom) - Math.max(box.top, top) >= Math.min(box.height * 0.8, (bottom - top) / 2);
		};
		const blocks = new Map<Passage, Element[]>();
		const things = new Map<Passage, () => Thing>();
		for (const { el, passage } of this.stops) {
			const text = el.matches('.ctr-passage') ? el : el.querySelector('.ctr-passage')!;
			const mine = [...text.children].filter(e => !e.matches('.ctr-on-text, .ctr-talk'));
			blocks.set(passage, mine);
			// Where there is code, reading marks the code.
			things.set(passage, once(() => ({
				key: passage.mark,
				costs: [...mine.map(e => rules.word * (e.textContent!.match(/\S+/g)?.length ?? 0)), ...passage.asides.map(() => rules.aside)],
			})));
			out.push({
				el: text, name: passage.id, kind: 'paragraph',
				look: (top, bottom) => mine.flatMap((e, i) => seen(e, top, bottom) ? [[i, i + 1] as [number, number]] : []),
				...(passage.changes.length === 0 && { thing: things.get(passage), parts: ranges => ranges.map(r => r[0]), isOpen: () => open([passage.mark]) }),
			});
		}
		for (const { el, passage, index } of this.asides) {
			out.push({
				el, name: passage.asides[index].id, kind: 'example',
				look: (top, bottom) => seen(el, top, bottom) ? [[0, 1]] : [],
				...(passage.changes.length === 0 && { thing: things.get(passage), parts: () => [blocks.get(passage)!.length + index], isOpen: () => open([passage.mark]) }),
			});
		}
		return out;
	}

	/** More of these was read. Mark what was read to its end; nothing on the screen moves. */
	private readMore(things: Set<Thing>): void {
		this.readMoreSince = true;
		const marks = new Set([...things].filter(t => this.reading!.isRead(t)).map(t => t.key));
		const read = [...[...this.views.keys()].filter(c => marks.has(c.marks.join())).flatMap(c => c.marks), ...this.review.passages.filter(p => p.changes.length === 0 && marks.has(p.mark)).map(p => p.mark)]
			.filter(m => !this.viewed.has(m) && !this.cleared.has(m));
		const before = this.offsetHere();
		if (read.length > 0) {
			this.automatic.push(read);
			this.setViewed(read, true, 'reading');
		} else {
			const keys = new Set([...things].map(t => t.key));
			this.views.forEach((view, c) => keys.has(c.marks.join()) && view.refreshMark());
			this.save();
		}
		const by = this.offsetHere() - before;
		if (by !== 0) {
			this.scrollTo(this.scroller.scrollTop + by);
		}
	}

	private offsetHere(): number {
		const c = this.view === 'files' ? this.fileChange : this.place.change;
		const view = c && this.views.get(c);
		return view ? this.topOf(view.element) : this.offsetOfPlace();
	}

	private undoReading(): void {
		let marks: string[] = [];
		while (marks.length === 0 && this.automatic.length > 0) {
			marks = this.automatic.pop()!.filter(m => this.by.get(m) === 'reading');
		}
		const text = marks.length === 0 ? 'Reading has marked nothing that could be taken back' : `${plural(marks.length, 'mark')} set by reading taken back`;
		this.setViewed(marks, false, 'undo');
		this.strip.show([h('span', { class: 'ctr-strip-text' }, text)]);
		this.announce(text);
	}

	// ------------------------------------------------------------ feedback

	private give(kind: Feedback['kind'], on: { change?: Change; passage?: Passage; aside?: number; section?: Section }): void {
		const { change } = on;
		const p = on.passage ?? change?.passage ?? change?.places[0]?.passage;
		const sections: string[] = [];
		for (let s = on.section ?? p?.section; s; s = s.parent) {
			sections.unshift(s.titleText);
		}
		const block = on.aside === undefined ? undefined : p!.asides[on.aside].block;
		const feedback: Feedback = {
			id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
			kind, about: on.section ? 'section' : change ? 'hunk' : block ? 'example' : 'paragraph', sections,
			paragraph: p && inlineText(leadOf(p)) || undefined, source: p?.source,
			...(change && { file: change.hunk.file, startLine: change.hunk.startLine, endLine: change.hunk.endLine }),
			...(block?.t === 'code' && { program: block.text }),
			headSha: this.headSha(),
		};
		const where = on.section ? `the section \u201c${on.section.titleText}\u201d` : change ? `${this.ctx.nameOf(change.hunk.file)} line ${change.hunk.startLine}` : block ? 'the example' : 'the paragraph';
		const name = on.section ? on.section.titleText : change ? this.nameOf(change) : block ? p!.asides[on.aside!].id : p?.id;
		if (this.feedback!.give(feedback, where, `${feedback.about} ${on.section?.id ?? (change ? `${change.passage?.id}|${change.marks.join()}|${change.hunk.startLine}` : name)}`)) {
			this.recorder?.add({ type: 'feedback', id: feedback.id, kind, on: name });
		}
		this.announce(where);
	}

	/** The folded section, else the example the reader is in, else the change here, else the paragraph. */
	private giveHere(kind: Feedback['kind']): void {
		if (!this.feedback) {
			return;
		}
		const here = this.review.passages[this.place.passage];
		const section = this.view === 'tour' && here ? this.foldedAround(here) : undefined;
		if (section) {
			this.give(kind, { section });
			return;
		}
		const active = scopeOf(this.root).activeElement;
		const aside = this.asides.find(a => a.el.matches('.ctr-live') && a.el.contains(active));
		const change = this.view === 'files' ? this.fileChange : this.place.change;
		const passage = this.review.passages[this.place.passage];
		if (aside) {
			this.give(kind, { passage: aside.passage, aside: aside.index });
		} else if (change) {
			this.give(kind, { change });
		} else if (passage && this.view === 'tour') {
			this.give(kind, { passage });
		}
	}

	/** The folded section, or file, that the reading position is in. */
	private hidingHere(): Section | 'file' | undefined {
		if (this.view === 'files') {
			return this.fileStops[this.file]?.querySelector<HTMLElement>('.ctr-file-body')?.hidden ? 'file' : undefined;
		}
		const p = this.review.passages[this.place.passage];
		return p && this.foldedAround(p);
	}

	/** Open what hides the change here, so that a key is about something the reader sees. */
	private openHere(): void {
		const folded = this.hidingHere();
		if (folded === 'file') {
			this.fileStops[this.file].querySelector<HTMLElement>('.ctr-head-toggle')!.click();
		} else if (folded) {
			this.toggleSection(folded, false);
			// It may be in a section of its own that is folded, too.
			this.unfoldAround(this.review.passages[this.place.passage]);
		}
	}

	private marksOf(passages: Passage[]): string[] {
		return passages.flatMap(p => p.changes.length > 0 ? p.changes.flatMap(c => c.marks) : [p.mark]);
	}

	private setSectionViewed(s: Section, on: boolean): void {
		this.askViewed(this.marksOf(allPassages(s)), on);
	}

	/** Mark what is here and go on to what follows. */
	private viewedAndOn(): void {
		if (this.view === 'files') {
			const c = this.fileChange;
			const { changes } = this.review.files[this.file] ?? { changes: [] };
			if (this.hidingHere()) {
				this.setViewed(changes.flatMap(x => x.marks), true);
				this.move(1);
				return;
			}
			if (c) {
				this.setViewed(c.marks, true);
			}
			if (!c || changes[changes.length - 1] === c) {
				this.move(1);
			} else {
				this.moveChange(1);
			}
			return;
		}
		const p = this.review.passages[this.place.passage];
		if (!p) {
			return;
		}
		const folded = this.foldedAround(p);
		if (folded) {
			this.setSectionViewed(folded, true);
			this.move(1);
		} else if (this.place.change) {
			this.setViewed(this.place.change.marks, true);
			const next = p.changes[p.changes.indexOf(this.place.change) + 1];
			if (next) {
				this.goTo({ passage: p.index, change: next });
			} else {
				this.move(1);
			}
		} else {
			this.setViewed([p.mark], true);
			this.move(1);
		}
	}

	private toggleMark(): void {
		const p = this.review.passages[this.place.passage];
		// What is folded away cannot be seen; the mark is about the section, or the file, that can.
		const folded = this.hidingHere();
		if (folded === 'file') {
			this.toggleSectionMark();
			return;
		}
		if (folded) {
			const { done, of } = progressOf(allPassages(folded), this.viewed);
			this.setSectionViewed(folded, done < of);
			return;
		}
		const c = this.view === 'files' ? this.fileChange : this.place.change;
		const marks = c?.marks ?? (this.view === 'tour' && p ? [p.mark] : []);
		this.askViewed(marks, !marks.every(m => this.viewed.has(m)));
	}

	private toggleSectionMark(): void {
		if (this.view === 'files') {
			const marks = this.review.files[this.file]?.changes.flatMap(c => c.marks) ?? [];
			this.askViewed(marks, !marks.every(m => this.viewed.has(m)));
			return;
		}
		const s = this.review.passages[this.place.passage]?.section;
		if (s) {
			const { done, of } = progressOf(allPassages(s), this.viewed);
			this.setSectionViewed(s, done < of);
		}
	}

	// ------------------------------------------------------------ comments

	private compose(change: Change, side: Side, startLine: number, endLine: number, chosen: boolean): void {
		if (!this.host.postComment) {
			return;
		}
		const off = this.data.unavailable?.comments;
		if (off) {
			this.refuse(off);
			return;
		}
		const box = this.writing.onLines({ change, side, startLine, endLine }, chosen);
		if (box) {
			this.views.get(change)?.showBody();
			box.area.focus({ preventScroll: true });
			this.bringIntoView(box.form);
		}
	}

	private bringIntoView(form: HTMLElement): void {
		if (!this.scroller.contains(form)) {
			return;
		}
		const a = form.getBoundingClientRect();
		const b = this.scroller.getBoundingClientRect();
		if (a.bottom > b.bottom || a.top < b.top) {
			this.scrollTo(this.scroller.scrollTop + a.top - b.top - b.height / 2);
		}
	}

	private comment(): void {
		const change = this.view === 'files' ? this.fileChange : this.place.change;
		if (!change) {
			this.commentOnText(this.review.passages[this.place.passage]);
			return;
		}
		if (this.view === 'tour' && !this.data.unavailable?.comments) {
			// The comment is written at its line, so that has to be seen.
			this.unfoldAround(change.passage!);
		}
		const view = this.views.get(change)!;
		// Lines selected in the code are the lines meant.
		const scope = scopeOf(this.root) as { getSelection?(): Selection | null };
		const chosen = scope.getSelection ? scope.getSelection() : window.getSelection();
		const row = (n: Node | null | undefined) => {
			const el = (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>('.ctr-l');
			return el && view.element.contains(el) ? Number(el.dataset.r) : -1;
		};
		if (chosen && !chosen.isCollapsed) {
			const a = view.lineOf(Math.min(row(chosen.anchorNode), row(chosen.focusNode)));
			const b = view.lineOf(Math.max(row(chosen.anchorNode), row(chosen.focusNode)));
			if (a && b) {
				this.compose(change, b.side, a.side === b.side ? Math.min(a.line, b.line) : b.line, b.line, true);
				return;
			}
		}
		// No lines meant: an open comment stays at its own.
		if (this.writing.goOn(change)) {
			view.showBody();
			this.bringIntoView(this.writing.desk.active!.form);
			return;
		}
		const line = view.defaultLine();
		if (line) {
			this.compose(change, line.side, line.line, line.line, false);
		}
	}

	private commentOnText(p: Passage | undefined): void {
		const { tourFile, unavailable } = this.data;
		if (!p?.source || !this.host.postComment || !tourFile || this.view !== 'tour') {
			return;
		}
		if (unavailable?.comments) {
			this.refuse(unavailable.comments);
			return;
		}
		this.unfoldAround(p);
		this.steady(() => this.writing.onText(p));
	}

	private setThreads(threads: ReviewThread[], old = this.data.threads ?? []): void {
		this.data.threads = threads;
		const files = new Set([...old, ...threads].map(t => t.file));
		this.steady(() => {
			const before = this.offsetOfPlace();
			this.writing.desk.keep(() => {
				for (const [c, view] of this.views) {
					if (files.has(c.hunk.file) || c.hunk.previousFile && files.has(c.hunk.previousFile)) {
						view.render();
					}
				}
				if (this.view === 'tour') {
					for (const s of this.stops) {
						const talk = s.el.querySelector<HTMLElement>('.ctr-talk');
						if (talk) {
							this.drawTextThreads(s.passage, talk);
						}
					}
				}
			});
			if (this.view === 'tour') {
				this.fitText();
				this.scrollTo(this.scroller.scrollTop + this.offsetOfPlace() - before);
			}
		});
	}

	/**
	 * Do something that moves the page. What somebody is writing stays where it
	 * is on the screen, as long as it can be seen.
	 */
	private steady(change: () => void): void {
		const top = this.steadying ? undefined : this.topOfWriting();
		if (top === undefined) {
			change();
			return;
		}
		this.steadying = true;
		try {
			change();
		} finally {
			this.steadying = false;
		}
		const now = this.topOfWriting(true);
		if (now !== undefined && now !== top) {
			this.scrollTo(this.scroller.scrollTop + now - top);
			this.keepOffset();
		}
	}

	private topOfWriting(anywhere = false): number | undefined {
		const form = this.writing.desk.active?.form;
		if (!form || !this.scroller.contains(form)) {
			return undefined;
		}
		const top = this.topOf(form);
		return anywhere || top > -form.offsetHeight && top < this.scroller.clientHeight ? top : undefined;
	}

	// ------------------------------------------------------------ mouse

	private changeAt(target: EventTarget | null): Change | undefined {
		const id = (target as Element | null)?.closest<HTMLElement>('.ctr-change')?.dataset.id;
		return id === undefined ? undefined : [...this.views.keys()].find(c => c.id === id);
	}

	private readonly onClick = (e: MouseEvent) => {
		const target = e.target as Element;
		if (target.closest('button, a, input, textarea, summary') || target.closest('.ctr-live')) {
			return;
		}
		this.examples.forEach(x => x.leave());
		const change = this.changeAt(target);
		if (this.view === 'files') {
			if (change) {
				this.file = this.review.files.findIndex(f => f.changes.includes(change));
				this.fileChange = change;
				this.showPlace();
			}
			return;
		}
		if (change?.passage) {
			this.expectedTop = this.scroller.scrollTop;
			this.setPlace({ passage: change.passage!.index, change });
			this.moved('click');
			return;
		}
		const stop = this.stops.find(s => s.el.contains(target));
		if (stop) {
			this.expectedTop = this.scroller.scrollTop;
			this.setPlace({ passage: stop.passage.index, change: stop.passage === this.review.passages[this.place.passage] ? this.place.change : stop.passage.changes[0] });
			this.moved('click');
		}
	};

	/** Pick lines for a comment on their numbers: click one, or drag over several. */
	private readonly onPointerDown = (e: PointerEvent) => {
		const start = (e.target as Element).closest<HTMLElement>('.ctr-n')?.closest<HTMLElement>('.ctr-l');
		const change = this.changeAt(start ?? null);
		if (!start || !change || e.button !== 0 || !this.host.postComment || Number(start.dataset.r) < 0) {
			return;
		}
		e.preventDefault();
		const view = this.views.get(change)!;
		const from = Number(start.dataset.r);
		let to = from;
		const paint = () => {
			view.element.querySelectorAll<HTMLElement>('.ctr-l').forEach(l => {
				const r = Number(l.dataset.r);
				l.classList.toggle('is-chosen', r >= Math.min(from, to) && r <= Math.max(from, to));
			});
		};
		paint();
		const move = (m: PointerEvent) => {
			const line = scopeOf(this.root).elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('.ctr-l');
			if (line && view.element.contains(line) && Number(line.dataset.r) >= 0) {
				to = Number(line.dataset.r);
				paint();
			}
		};
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
			const a = view.lineOf(Math.min(from, to));
			const b = view.lineOf(Math.max(from, to));
			if (b) {
				this.expectedTop = this.scroller.scrollTop;
				if (this.view === 'tour' && change.passage) {
					this.setPlace({ passage: change.passage.index, change });
				}
				this.compose(change, b.side, a?.side === b.side ? a.line : b.line, b.line, true);
			}
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
	};

	// ------------------------------------------------------------ keys

	private readonly onKey = (e: KeyboardEvent) => {
		const target = e.composedPath()[0] as HTMLElement;
		if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || this.dialog?.open || this.isGone()) {
			return;
		}
		// The page around us keeps its own keys.
		if (target !== document.body && !this.root.contains(target)) {
			return;
		}
		if (e.key === 'Escape') {
			this.root.classList.remove('show-outline');
			this.examples.forEach(x => x.leave());
			return;
		}
		if (!this.keysOn && e.key !== '?' || target.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')) {
			return;
		}
		const name = KEYS.find(k => k.keys.includes(e.key))?.action ?? '';
		if (this.can(name)) {
			e.preventDefault();
			this.inKey = true;
			try {
				this.actions[name]();
			} finally {
				this.inKey = false;
			}
			if (MOVES.has(name)) {
				this.moved(name === 'back' ? 'back' : 'key', e.key);
			}
		}
	};

	/** Whether a key does anything with this host. */
	private can(action: string): boolean {
		const { host } = this;
		const needs = new Map<string, unknown>([['around', host.loadLines], ['open', host.openFile], ['comment', host.postComment], ['commentText', host.postComment && this.data.tourFile]]);
		return this.actions[action] !== undefined && (!needs.has(action) || !!needs.get(action)) && (this.feedback !== undefined || action !== 'wasted' && action !== 'missing') && (this.reading !== undefined || action !== 'undoReading');
	}

	private readonly actions: Record<string, () => void> = {
		nextPassage: () => this.move(1),
		previousPassage: () => this.move(-1),
		nextSection: () => this.moveSection(1),
		previousSection: () => this.moveSection(-1),
		nextChange: () => this.moveChange(1),
		previousChange: () => this.moveChange(-1),
		viewed: () => this.viewedAndOn(),
		mark: () => this.toggleMark(),
		markSection: () => this.toggleSectionMark(),
		nextUnviewed: () => this.nextUnviewed(),
		undoReading: () => this.undoReading(),
		wasted: () => this.giveHere('wasted'),
		missing: () => this.giveHere('missing'),
		nextNote: () => this.moveNote(1),
		previousNote: () => this.moveNote(-1),
		comment: () => this.comment(),
		commentText: () => this.commentOnText(this.review.passages[this.place.passage]),
		open: () => {
			const c = this.view === 'files' ? this.fileChange : this.place.change;
			if (c) {
				this.openHere();
				this.openFile(c);
			}
		},
		folds: () => this.toggleFolds(),
		around: () => {
			const c = this.view === 'files' ? this.fileChange : this.place.change;
			if (c) {
				this.openHere();
				void this.views.get(c)?.widen();
			}
		},
		tests: () => this.toCounterpart(),
		files: () => this.show(this.view === 'tour' ? 'files' : 'tour'),
		find: () => this.find(),
		back: () => this.back(),
		layout: () => this.toggleLayout(),
		outline: () => this.toggleOutline(),
		start: () => this.jump(() => this.view === 'tour' ? this.goStart() : this.goToFile(0)),
		end: () => this.jump(() => { this.scroller.scrollTop = this.scroller.scrollHeight; }),
		help: () => this.help(),
	};

	private toggleFolds(): void {
		if (this.view === 'files') {
			this.fileChange && this.views.get(this.fileChange)?.toggleFolds();
			return;
		}
		const p = this.review.passages[this.place.passage];
		const folded = p && this.foldedAround(p);
		if (folded) {
			this.toggleSection(folded, false);
		} else if (this.place.change) {
			this.views.get(this.place.change)?.toggleFolds();
		}
	}

	// ------------------------------------------------------------ outside

	private openFile(c: Change, row?: number): void {
		const off = this.data.unavailable?.files;
		if (off) {
			this.refuse(off);
			return;
		}
		const { hunk } = c;
		const line = row === undefined ? undefined : this.views.get(c)?.lineOf(row);
		this.host.openFile?.({
			file: hunk.file, previousFile: hunk.previousFile, side: line?.side ?? (hunk.startLine > 0 ? 'new' : 'old'),
			startLine: line?.line ?? hunk.startLine, endLine: line?.line ?? hunk.endLine, patch: hunk.patch,
		});
	}

	/** True when the link is dealt with, false when the browser should follow it. */
	private follow(href: string): boolean {
		if (href.startsWith('#')) {
			const wanted = decodeURIComponent(href.slice(1)).toLowerCase();
			const section = this.review.sections.find(s => s.titleText.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-') === wanted);
			if (section) {
				this.jump(() => this.goToSection(section));
			}
			return true;
		}
		if (/^(https?:|mailto:)/i.test(href)) {
			this.host.openLink?.(href);
			return !!this.host.openLink;
		}
		// Anything else is a path in the repository.
		const m = /^\/?(.*?)(?:#L(\d+)(?:-L?(\d+))?)?$/.exec(href)!;
		const line = parseInt(m[2] ?? '1', 10);
		this.host.openFile?.({ file: m[1], side: 'new', startLine: line, endLine: parseInt(m[3] ?? '', 10) || line });
		return true;
	}

	private openDialog(dialog: HTMLDialogElement): void {
		const active = scopeOf(this.root).activeElement as HTMLElement | null;
		this.dialog = dialog;
		this.root.append(dialog);
		dialog.addEventListener('close', () => {
			dialog.remove();
			if (this.dialog === dialog) {
				this.dialog = undefined;
			}
			// Unless something else took the focus on the way.
			if (document.activeElement === document.body && active?.isConnected) {
				active.focus({ preventScroll: true });
			}
		});
		dialog.addEventListener('click', e => {
			if (e.target === dialog) {
				dialog.close();
			}
		});
		dialog.showModal();
	}

	private help(): void {
		this.openDialog(helpDialog(this.keysOn, on => {
			this.keysOn = on;
			this.save();
		}, action => this.can(action)));
	}

	private find(): void {
		const { dialog, again } = searchDialog(() => this.review, hit => this.jump(() => this.goToHit(hit), 'search'));
		const search = this.search = { again };
		dialog.addEventListener('close', () => {
			if (this.search === search) {
				this.search = undefined;
			}
		});
		this.openDialog(dialog);
	}

	private goToHit(hit: Hit): void {
		if (hit.kind === 'section') {
			this.goToSection(hit.section!);
		} else if (hit.kind === 'text') {
			this.unfoldAroundIn(hit.passage!);
			this.goTo({ passage: hit.passage!.index, change: hit.passage!.changes[0] });
		} else if (hit.kind === 'file') {
			const p = hit.file!.described;
			if (p && this.view === 'tour') {
				this.unfoldAroundIn(p);
				this.goTo({ passage: p.index });
			} else {
				this.showFile(hit.file!);
			}
		} else {
			if (hit.patchRow !== undefined) {
				const file = hit.file!;
				file.load?.();
				let row = hit.patchRow;
				for (const c of file.changes) {
					const size = rowsFor(c.hunk).length;
					if (row < size) {
						this.showInFiles(c, row);
						return;
					}
					row -= size;
				}
				return;
			}
			// Rather the place where the tour points at this line than any other.
			const { places } = hit.change!;
			const place = places.find(p => p.focus.has(hit.row!)) ?? places[0];
			if (place) {
				this.goTo({ passage: place.passage!.index, change: place }, { row: hit.row });
			} else {
				this.showInFiles(hit.change!, hit.row);
			}
		}
	}

	private unfoldAroundIn(p: Passage): void {
		if (this.view !== 'tour') {
			this.view = 'tour';
			this.draw();
		}
		this.unfoldAround(p);
	}

	// ------------------------------------------------------------ memory

	/** Marks are handed over at once: VS Code closes an editor without a last word. */
	private save(marks = false): void {
		if (this.host.remember && (marks || this.timer === undefined)) {
			clearTimeout(this.timer);
			this.timer = setTimeout(this.flush, marks ? 0 : 400);
		}
	}

	/** The page is hidden or closed; there may be no later chance. */
	private readonly onLeave = (e: Event) => {
		if (document.visibilityState === 'hidden' || e.type === 'pagehide') {
			this.watcher?.cut();
			if (e.type === 'pagehide' && !(e as PageTransitionEvent).persisted) {
				this.recorder?.add({ type: 'close' });
			}
			this.recorder?.flush();
			this.flush();
		}
	};

	private readonly flush = () => {
		if (this.timer === undefined) {
			return;
		}
		clearTimeout(this.timer);
		this.timer = undefined;
		const memory: ReviewMemory = { viewed: [...this.viewed], position: this.saved() };
		if (this.by.size > 0) {
			memory.by = Object.fromEntries(this.by);
		}
		if (this.cleared.size > 0) {
			memory.cleared = [...this.cleared];
		}
		const { changes, files, passages } = this.review;
		// Of one that ticked with lines in a fold, how much was seen is still wanted.
		const isWhole = (c: Change) => (this.reading?.count(c.marks.join()) ?? 0) >= linesToRead(c);
		const done = new Set([...[...changes, ...files.flatMap(f => f.changes)].filter(c => isViewed(c, this.viewed) && isWhole(c)).map(c => c.marks.join()), ...passages.filter(p => this.viewed.has(p.mark)).map(p => p.mark)]);
		const read = this.reading?.save(key => !done.has(key));
		if (read && Object.keys(read).length > 0) {
			memory.read = read;
		}
		if (this.layout !== 'auto') {
			memory.layout = this.layout;
		}
		if (!this.keysOn) {
			memory.keys = false;
		}
		const { unsaved } = this;
		if (this.readMoreSince && memory.read) {
			unsaved.read = memory.read;
		}
		this.unsaved = { viewed: {}, cleared: [] };
		this.readMoreSince = false;
		this.host.remember?.(memory, unsaved);
	};
}

