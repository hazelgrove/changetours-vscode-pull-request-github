/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, scopeOf } from './dom';

/** Long enough to decide whether to add a word; short enough to be gone when one reads on. */
const STAY = 7000;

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
