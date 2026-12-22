/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { h, icon, keepTyping, scopeOf } from './dom';
import type { Feedback } from './host';

/** Long enough to decide whether to add a word; short enough to be gone when one reads on. */
const STAY = 7000;

const SAYS: Record<Feedback['kind'], string> = { wasted: 'Wasted my attention', missing: 'Something is missing' };

/** A strip at the bottom that says what was just done. It takes neither room nor the focus, and goes away by itself. */
export class Strip {
	readonly element = h('div', { class: 'ctr-strip', role: 'group', 'aria-label': 'Just done' });
	private timer?: ReturnType<typeof setTimeout>;
	private closed?: () => void;

	constructor() {
		this.element.hidden = true;
		for (const type of ['pointerleave', 'focusout'] as const) {
			this.element.addEventListener(type, () => this.wait());
		}
	}

	show(content: (Node | string)[], closed?: () => void): void {
		this.close();
		this.element.replaceChildren(...content);
		this.element.hidden = false;
		this.closed = closed;
		this.wait();
	}

	close(): void {
		clearTimeout(this.timer);
		const { closed } = this;
		this.closed = undefined;
		closed?.();
		this.element.hidden = true;
	}

	private wait(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			if (this.element.matches(':hover') || this.element.contains(scopeOf(this.element).activeElement)) {
				this.wait();
			} else {
				this.close();
			}
		}, STAY);
	}
}

/**
 * What a part of the tour was worth to the reader. One key sends it; the
 * reader can go on at once, or press the key again and say why.
 */
export class FeedbackStrip {
	private last?: { feedback: Feedback; key: string; why: HTMLInputElement };

	constructor(private readonly strip: Strip, private readonly send: (feedback: Feedback) => void | Promise<unknown>, private readonly back: () => void) { }

	/** False when it was given already, and the reader now says why. */
	give(feedback: Feedback, where: string, on: string): boolean {
		const key = `${feedback.kind} ${on}`;
		if (this.last?.key === key) {
			this.last.why.focus();
			return false;
		}
		const message = h('span', { class: 'ctr-strip-text' }, `${SAYS[feedback.kind]}: ${where}`);
		const why = h('input', { type: 'text', maxlength: 500, placeholder: feedback.kind === 'wasted' ? 'Why? (x again)' : 'What? (X again)', 'aria-label': feedback.kind === 'wasted' ? 'Why, in a line (optional)' : 'What, in a line (optional)' });
		const post = async () => {
			try {
				await this.send({ ...feedback });
				message.classList.remove('ctr-error');
				message.textContent = `${SAYS[feedback.kind]}: ${where}`;
			} catch (e) {
				message.classList.add('ctr-error');
				message.textContent = `Not sent: ${e instanceof Error ? e.message : e}`;
			}
		};
		// Also when the reader clicks elsewhere: what was written is not lost.
		const say = () => {
			const text = why.value.trim();
			if (!feedback.withdrawn && text !== (feedback.text ?? '')) {
				feedback.text = text || undefined;
				void post();
			}
		};
		const done = () => {
			this.strip.close();
			this.back();
		};
		why.addEventListener('keydown', e => {
			keepTyping(e);
			if ((e.key === 'Enter' || e.key === 'Escape') && !e.isComposing) {
				e.preventDefault();
				done();
			}
		});
		const undo = h('button', { type: 'button', class: 'ctr-quiet', on: { click: () => { feedback.withdrawn = true; void post(); done(); } } }, 'Take back');
		this.strip.show([message, why, undo], () => { say(); this.last = undefined; });
		this.last = { feedback, key, why };
		void post();
		return true;
	}
}

/** The same with the mouse: a small button that opens two choices. */
export function feedbackButton(root: () => HTMLElement, choose: (kind: Feedback['kind']) => void): HTMLButtonElement {
	const button = h('button', { type: 'button', class: 'ctr-tool ctr-more', title: 'Say what this was worth (x, X)', 'aria-label': 'Say what this was worth', 'aria-haspopup': 'menu' }, icon('more'));
	button.addEventListener('click', () => {
		const items = (['wasted', 'missing'] as const).map(kind => h('button', { type: 'button', role: 'menuitem', on: { click: () => { close(); choose(kind); } } }, h('span', {}, SAYS[kind]), h('kbd', {}, kind === 'wasted' ? 'x' : 'X')));
		const menu = h('div', { class: 'ctr-menu', role: 'menu' }, ...items);
		const a = button.getBoundingClientRect();
		const outside = (e: Event) => {
			if (!e.composedPath().includes(menu)) {
				close();
			}
		};
		// A scroll event may come late, from before the click.
		const scrolled = () => {
			if (Math.abs(button.getBoundingClientRect().top - a.top) > 4) {
				close();
			}
		};
		const close = () => {
			menu.remove();
			document.removeEventListener('pointerdown', outside, true);
			root().removeEventListener('scroll', scrolled, true);
			button.focus({ preventScroll: true });
		};
		menu.addEventListener('keydown', e => {
			if (e.key === 'Escape' || e.key === 'Tab') {
				e.preventDefault();
				close();
			} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				items[items[0].matches(':focus') ? 1 : 0].focus();
			}
			e.stopPropagation();
		});
		root().append(menu);
		const b = root().getBoundingClientRect();
		menu.style.left = `${Math.max(8, Math.min(a.right, b.right - 8) - b.left - menu.offsetWidth)}px`;
		menu.style.top = `${a.bottom + menu.offsetHeight + 8 > b.bottom ? a.top - b.top - menu.offsetHeight - 4 : a.bottom - b.top + 4}px`;
		document.addEventListener('pointerdown', outside, true);
		root().addEventListener('scroll', scrolled, true);
		items[0].focus();
	});
	return button;
}
