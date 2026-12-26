/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import type { ReadingRules } from './host';
import type { Range, Reading, Thing } from './reading';

/** What stands in view is asked this often while it stands still, */
const BEAT = 500;
/** and at most this often while it moves. */
const MOVING = 250;
/** A long stay is reported in pieces, so that little is lost with the page. */
const PIECE = 15000;

/** An element whose time on the screen counts. */
export interface Target {
	el: Element;
	/** Its name in the record. */
	name: string;
	kind: 'hunk' | 'paragraph' | 'example';
	/** Which of its lines or blocks are between these heights. */
	look(top: number, bottom: number): Range[];
	/** For what reading can mark: the thing, and which of its parts those ranges are. */
	thing?(): Thing;
	parts?(ranges: Range[]): number[];
	/** Not marked yet, and not cleared by hand. */
	isOpen?(): boolean;
}

export interface InView { target: Target; ranges: Range[] }

interface Hooks {
	/** Something lies over the page. */
	covered(): boolean;
	/** More of these was read. */
	read(things: Set<Thing>): void;
	/** These were in view from one time to another. */
	viewed?(view: InView[], from: number, to: number): void;
}

const INPUT = ['pointermove', 'pointerdown', 'wheel', 'touchmove', 'keydown'];

/**
 * Knows what is in view and whether somebody is there to read it: the page is
 * visible and has the focus, and there was a key, pointer or scroll lately.
 */
export class Watcher {
	private readonly targets = new Map<Element, Target>();
	private readonly near = new Set<Target>();
	private readonly observer: IntersectionObserver;
	private view: InView[] = [];
	/** Seen, and the end of it not yet. */
	private readonly begun = new Set<Target>();
	private viewKey = '';
	private since = 0;
	/** When we last looked, and where the page was then. */
	private last = performance.now();
	private top = 0;
	private moving = false;
	private input = performance.now();
	private attended = false;
	private timer?: ReturnType<typeof setTimeout>;
	private beat?: ReturnType<typeof setInterval>;

	constructor(private readonly scroller: HTMLElement, private readonly rules: ReadingRules, private readonly reading: Reading | undefined, private readonly hooks: Hooks) {
		this.observer = new IntersectionObserver(entries => {
			for (const e of entries) {
				const target = this.targets.get(e.target);
				if (target) {
					if (e.isIntersecting) { this.near.add(target); } else { this.near.delete(target); }
				}
			}
			this.soon();
		}, { root: scroller });
		INPUT.forEach(type => document.addEventListener(type, this.onInput, { passive: true, capture: true }));
		scroller.addEventListener('scroll', this.onScroll, { passive: true });
		window.addEventListener('focus', this.onFocus);
		window.addEventListener('blur', this.onBlur);
		document.addEventListener('visibilitychange', this.onVisible);
		this.onVisible();
	}

	/** The page was drawn again: these are its elements now. */
	watch(targets: Target[]): void {
		// The time until now counts for what was in view; nothing is, until the observer says so.
		this.near.clear();
		this.look();
		this.begun.clear();
		this.observer.disconnect();
		this.targets.clear();
		for (const t of targets) {
			this.targets.set(t.el, t);
			this.observer.observe(t.el);
		}
	}

	/** Report the stay that is not over yet: there may be no later chance. */
	cut(): void {
		this.look();
		this.report(performance.now(), []);
	}

	stop(): void {
		this.cut();
		clearTimeout(this.timer);
		clearInterval(this.beat);
		this.observer.disconnect();
		INPUT.forEach(type => document.removeEventListener(type, this.onInput, true));
		this.scroller.removeEventListener('scroll', this.onScroll);
		window.removeEventListener('focus', this.onFocus);
		window.removeEventListener('blur', this.onBlur);
		document.removeEventListener('visibilitychange', this.onVisible);
	}

	private readonly onInput = () => {
		const before = this.input;
		this.input = performance.now();
		if (this.input - before > this.rules.idle) {
			this.look();
		}
	};

	private readonly onFocus = () => {
		this.input = performance.now();
		this.look();
	};

	/** In another window now. Who scrolls this one with the wheel all the same reads here: that takes no focus. */
	private readonly onBlur = () => {
		this.look();
		// An example in a frame that takes the focus is still this page.
		if (!document.hasFocus()) {
			this.input = -Infinity;
			this.look();
		}
	};

	private readonly onVisible = () => {
		this.look();
		clearInterval(this.beat);
		this.beat = document.visibilityState === 'visible' ? setInterval(this.look, BEAT) : undefined;
	};

	/** Until this moment the page stood, and that time counts, whatever comes now. */
	private readonly onScroll = () => {
		if (!this.moving) {
			this.moving = true;
			const now = performance.now();
			const read = this.spend(now);
			this.last = now;
			this.top = this.scroller.scrollTop;
			if (read.size) {
				this.hooks.read(read);
			}
		}
		this.soon();
	};

	private readonly soon = () => {
		this.timer ??= setTimeout(this.look, Math.max(0, MOVING - (performance.now() - this.last)));
	};

	/** Count the time since the last look for what was in view then, and look again. */
	readonly look = (): void => {
		clearTimeout(this.timer);
		this.timer = undefined;
		const now = performance.now();
		const { scrollTop } = this.scroller;
		const speed = Math.abs(scrollTop - this.top) / Math.max(1, now - this.last) * 1000;
		const read = speed <= this.rules.fast ? this.spend(now) : new Set<Thing>();
		this.moving = scrollTop !== this.top;
		this.last = now;
		this.top = scrollTop;
		this.attended = document.visibilityState === 'visible' && now - this.input <= this.rules.idle && !this.hooks.covered();
		this.report(now, this.attended ? this.inView() : []);
		this.ends().forEach(thing => read.add(thing));
		if (read.size) {
			this.hooks.read(read);
		}
	};

	/** What is in view and has a mark that reading can still set. */
	private unread(): { thing: Thing; parts: number[] }[] {
		return this.view.filter(({ target }) => target.thing && target.isOpen!()).map(({ target, ranges }) => ({ thing: target.thing!(), parts: target.parts!(ranges) }));
	}

	/** What was begun and has its end on the screen now or above it: scrolled past, however fast, or left by a click. */
	private ends(): Thing[] {
		if (!this.reading) {
			return [];
		}
		this.view.forEach(({ target }) => target.thing && target.isOpen!() && this.begun.add(target));
		const bottom = Math.min(window.innerHeight, this.scroller.getBoundingClientRect().bottom);
		const out = [...this.begun].filter(t => t.el.isConnected && t.el.getBoundingClientRect().bottom <= bottom + 1);
		return out.map(target => {
			this.begun.delete(target);
			const thing = target.thing!();
			this.reading!.end(thing);
			return thing;
		});
	}

	/** The time since the last look goes to what was in view then. */
	private spend(now: number): Set<Thing> {
		const screen = this.reading && this.attended ? this.unread() : [];
		// More than this went by only if the computer slept or was very busy.
		const ms = Math.min(now - this.last, 2 * BEAT);
		return screen.length > 0 ? this.reading!.spend(ms, screen) : new Set();
	}

	private inView(): InView[] {
		const box = this.scroller.getBoundingClientRect();
		const top = Math.max(0, box.top);
		const bottom = Math.min(window.innerHeight, box.bottom);
		return [...this.near].map(target => ({ target, ranges: target.look(top, bottom) })).filter(v => v.ranges.length > 0);
	}

	private report(now: number, view: InView[]): void {
		const key = view.map(v => `${v.target.name} ${v.ranges.join()}`).join('\n');
		if (key !== this.viewKey || now - this.since > PIECE) {
			if (this.view.length > 0) {
				this.hooks.viewed?.(this.view, this.since, now);
			}
			this.since = now;
			this.viewKey = key;
		}
		this.view = view;
	}
}
