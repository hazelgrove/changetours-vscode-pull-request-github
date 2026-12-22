/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, scopeOf } from './dom';
import type { Appearance, ExampleOptions, ExampleView, ReviewHost } from './host';

/** The words of an info string: `hazel live compare height=300`. */
export function parseInfo(info: string): { language: string; flags: Record<string, string | true> } {
	const [language = '', ...rest] = info.split(/\s+/).filter(Boolean);
	const flags: Record<string, string | true> = {};
	for (const word of rest) {
		const m = /^([\w-]+)(?:=(.*))?$/.exec(word);
		if (m) {
			flags[m[1]] = m[2] === undefined ? true : m[2].replace(/^"(.*)"$/, '$1');
		}
	}
	return { language, flags };
}

export interface Example {
	element: HTMLElement;
	/** Start rendering; called when the example comes near. */
	load(): void;
	setAppearance(appearance: Appearance): void;
	/** Take keys and scrolling away from the example again. */
	leave(): void;
	unmount(): void;
}

/**
 * A live example. The frame has its size before anything is in it. What is
 * inside gets neither keys nor scrolling until the reader steps in.
 */
export function liveExample(host: ReviewHost, program: string, info: ReturnType<typeof parseInfo>, code: HTMLElement, appearance: Appearance, whenTaken: () => void): Example {
	const compare = !!info.flags.compare;
	const height = Math.min(900, Math.max(80, parseInt(String(info.flags.height ?? ''), 10) || 260));
	const sides: ExampleOptions['side'][] = compare ? ['before', 'after'] : [undefined];
	const views: (ExampleView | undefined)[] = [];
	let loaded = false;
	let current = appearance;
	const optionsFor = (side: ExampleOptions['side']): ExampleOptions => ({ ...info, side, appearance: current });

	const panes = sides.map(side => {
		const mount = h('div', { class: 'ctr-live-mount' });
		// Inert: no focus, no clicks. The button over it lets the reader in.
		mount.inert = true;
		const enter = h('button', { type: 'button', class: 'ctr-live-enter', 'aria-label': `Use the ${side ? `${side} ` : ''}example` }, h('span', {}, 'Click to use'));
		const frame = h('div', { class: 'ctr-live-frame' }, mount, enter);
		frame.style.height = `${height}px`;
		enter.addEventListener('click', () => {
			leave();
			mount.inert = false;
			frame.classList.add('is-in');
			enter.hidden = true;
			(mount.querySelector<HTMLElement>('iframe, [tabindex], input, textarea, button') ?? mount).focus();
		});
		const pane = h('div', { class: 'ctr-live-pane' }, side && h('div', { class: 'ctr-live-side' }, side === 'before' ? 'Before' : 'After'), frame);
		return { side, mount, enter, frame, pane };
	});

	const leave = () => {
		for (const p of panes) {
			if (!p.mount.inert) {
				p.mount.inert = true;
				p.frame.classList.remove('is-in');
				p.enter.hidden = false;
			}
		}
	};
	// `inert` does not stop a page in a frame from taking the focus by script.
	// In Chromium the host can forbid it (see `renderExample`). Elsewhere, whatever takes
	// the focus uninvited gives it back. Of two frames that both take it, only
	// the first is reported, so keep asking for a moment.
	const taken = () => {
		const active = scopeOf(element).activeElement;
		return !!active && panes.some(p => p.mount.inert && p.mount.contains(active));
	};
	let timers: ReturnType<typeof setTimeout>[] = [];
	const guard = () => {
		if (!taken()) {
			return;
		}
		timers.forEach(clearTimeout);
		timers = [0, 60, 200, 500, 1000].map(ms => setTimeout(() => {
			if (panes.every(p => p.mount.inert) && (ms === 0 || scopeOf(element).activeElement === restored)) {
				(scopeOf(element).activeElement as HTMLElement | null)?.blur();
				window.focus();
				whenTaken();
				restored = scopeOf(element).activeElement;
			}
		}, ms));
	};
	let restored: Element | null = null;
	window.addEventListener('blur', guard);
	document.addEventListener('focusin', guard);

	code.hidden = true;
	const live = h('div', { class: compare ? 'ctr-live-panes is-compare' : 'ctr-live-panes' }, ...panes.map(p => p.pane));
	const toggle = h('button', {
		type: 'button', class: 'ctr-quiet', on: {
			click: () => {
				leave();
				code.hidden = !code.hidden;
				live.hidden = !code.hidden;
				toggle.textContent = code.hidden ? 'Code' : 'Live';
			}
		}
	}, 'Code');
	const element = h('figure', { class: 'ctr-live' }, h('figcaption', {}, h('span', {}, compare ? 'The same program before and after' : 'Example'), toggle), live, code);

	return {
		element,
		load() {
			if (loaded) {
				return;
			}
			loaded = true;
			panes.forEach((p, i) => {
				try {
					views[i] = host.renderExample!(p.mount, program, optionsFor(p.side));
				} catch (e) {
					p.mount.textContent = `This example could not be shown: ${e instanceof Error ? e.message : e}`;
					p.enter.hidden = true;
				}
			});
		},
		setAppearance(next) {
			current = next;
			views.forEach((v, i) => v?.update(program, optionsFor(panes[i].side)));
		},
		leave,
		unmount() {
			timers.forEach(clearTimeout);
			window.removeEventListener('blur', guard);
			document.removeEventListener('focusin', guard);
			views.forEach(v => v?.unmount());
		},
	};
}
