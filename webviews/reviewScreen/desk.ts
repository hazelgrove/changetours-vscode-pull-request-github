/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Writer } from './comments';
import { h, scopeOf } from './dom';

/** Which slots a box can stand in and, among those, the one it was opened in. */
export interface BoxPlace { what: string; where: string }

/** A text somebody is writing. */
export interface Box extends Writer {
	place(): BoxPlace;
	/** Shown at the bottom when no slot is there for it; otherwise it waits out of sight. */
	homeless(): boolean;
}

interface Slot extends BoxPlace { el: HTMLElement }

/**
 * Keeps the texts being written while the page around them is drawn again.
 *
 * A box is one element from the first letter until it is sent or dropped, and
 * with it the text, the caret, what can be undone, the size the reader gave
 * it and a request on its way. Drawing only makes slots; afterwards every box
 * is put into its own. What has no slot is never thrown away: it stands in a
 * tray at the bottom, or waits for the view it belongs to.
 */
export class Desk {
	/** Below the page, for boxes that lost their place. */
	readonly tray = h('section', { class: 'ctr-tray', 'aria-label': 'Not sent yet', hidden: true });
	/** During a redraw. Not `hidden`: that would take the focus away. */
	private readonly between = h('div', { class: 'ctr-sr' });
	private readonly away = h('div', { hidden: true });
	private readonly boxes = new Set<Box>();
	private slots: Slot[] = [];
	private depth = 0;

	constructor(private readonly root: () => HTMLElement) { }

	get elements(): HTMLElement[] {
		return [this.tray, this.between, this.away];
	}

	get all(): Box[] {
		return [...this.boxes];
	}

	slot(what: string, where: string): HTMLElement {
		const el = h('div', { class: 'ctr-slot' });
		this.slots.push({ el, what, where });
		return el;
	}

	add(box: Box): void {
		this.boxes.add(box);
	}

	remove(box: Box): void {
		this.boxes.delete(box);
		box.form.remove();
	}

	/** The box the reader is in. */
	get active(): Box | undefined {
		const el = scopeOf(this.root()).activeElement;
		return el ? this.all.find(b => b.form.contains(el)) : undefined;
	}

	/** Draw something again, all of the page or what is `within` an element. */
	keep(redraw: () => void, within?: HTMLElement): void {
		if (this.depth > 0) {
			// Whoever began it has put the boxes aside.
			if (within) {
				this.putAside(within);
			}
			redraw();
			return;
		}
		const field = this.active && scopeOf(this.root()).activeElement as HTMLElement;
		const caret = field instanceof HTMLTextAreaElement ? [field.selectionStart, field.selectionEnd, field.selectionDirection] as const : undefined;
		const scrolled = this.all.map(b => [b.area, b.area.scrollTop] as const);
		this.depth++;
		try {
			this.putAside(within);
			redraw();
		} finally {
			this.depth--;
			this.settle();
			if (field?.isConnected && !field.closest('[hidden]') && scopeOf(field).activeElement !== field) {
				field.focus({ preventScroll: true });
				if (caret) {
					(field as HTMLTextAreaElement).setSelectionRange(...caret);
				}
			}
			for (const [area, top] of scrolled) {
				if (area.scrollTop !== top) {
					area.scrollTop = top;
				}
			}
		}
	}

	private putAside(within?: HTMLElement): void {
		for (const { form } of this.boxes) {
			if (form.isConnected && (!within || within.contains(form))) {
				move(form, this.between);
			}
		}
	}

	private settle(): void {
		this.slots = this.slots.filter(s => s.el.isConnected);
		const homeless: HTMLElement[] = [];
		for (const box of this.boxes) {
			const { what, where } = box.place();
			const fit = this.slots.filter(s => s.what === what);
			const slot = fit.find(s => s.where === where) ?? fit[0];
			if (slot) {
				move(box.form, slot.el);
				slot.el.closest('details')?.setAttribute('open', '');
			} else if (box.homeless()) {
				homeless.push(box.form);
			} else {
				move(box.form, this.away);
			}
		}
		this.tray.hidden = homeless.length === 0;
		homeless.forEach(form => move(form, this.tray));
	}
}

/** Move an element without a moment outside of the page, where the browser can: then it keeps the focus and what is being composed. */
function move(el: HTMLElement, to: HTMLElement & { moveBefore?(node: Node, before: Node | null): void }): void {
	if (el.parentNode === to) {
		return;
	}
	if (to.moveBefore && el.isConnected && to.isConnected) {
		to.moveBefore(el, null);
	} else {
		to.append(el);
	}
}
