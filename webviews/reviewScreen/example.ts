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

/** So long after a frame has loaded, its page may still be starting. */
const RESTLESS = 15000;

/** What to look for: the program's first line, when that is a comment. */
export function captionOf(program: string): { caption?: string; rest: string } {
	const [first, ...others] = program.replace(/^\s*\n/, '').split('\n');
	const m = /^\s*(?:#\s+(.+?)\s*#?|#([^#]+)#|\/\/\s*(.+)|--\s+(.+)|\(\*\s*(.+?)\s*\*\)|\/\*\s*(.+?)\s*\*\/)\s*$/.exec(first);
	const rest = others.join('\n').replace(/^\s*\n/, '');
	const caption = m?.slice(1).find(Boolean)?.trim();
	return caption && rest.trim() !== '' ? { caption, rest } : { rest: program };
}

export interface Example {
	element: HTMLElement;
	/** Start rendering; called when the example comes near. */
	load(): void;
	setAppearance(appearance: Appearance): void;
	/** Take keys and scrolling away from the example again. */
	leave(): void;
	/** Loading, or not long ago: what is inside may still scroll the page around it. */
	restless(): boolean;
	unmount(): void;
}

/**
 * A live example. The frame has its size before anything is in it. What is
 * inside gets neither keys nor scrolling until the reader steps in, unless the
 * block says `awake`: a page that is only pointed at.
 */
export function liveExample(host: ReviewHost, program: string, info: ReturnType<typeof parseInfo>, code: HTMLElement, caption: string | undefined, appearance: Appearance, whenTaken: () => void): Example {
	const compare = !!info.flags.compare;
	const height = Math.min(900, Math.max(80, parseInt(String(info.flags.height ?? ''), 10) || 320));
	const awake = !!info.flags.awake;
	const sides: ExampleOptions['side'][] = compare ? ['before', 'after'] : [undefined];
	const views: (ExampleView | undefined)[] = [];
	let loaded = false;
	let current = appearance;
	const optionsFor = (side: ExampleOptions['side']): ExampleOptions => ({ ...info, side, appearance: current });

	const panes = sides.map(side => {
		const mount = h('div', { class: 'ctr-live-mount' });
		// Inert: no focus, no clicks. The button over it lets the reader in.
		mount.inert = !awake;
		const enter = h('button', { type: 'button', class: 'ctr-live-enter', 'aria-label': `Use the ${side ? `${side} ` : ''}example` });
		const frame = h('div', { class: 'ctr-live-frame' }, h('div', { class: 'ctr-live-pan' }, mount, !awake && enter), !awake && h('span', { class: 'ctr-live-hint', 'aria-hidden': 'true' }, 'Click to use'));
		mount.style.height = `${height}px`;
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
			if (!awake && !p.mount.inert) {
				p.mount.inert = true;
				p.frame.classList.remove('is-in');
				p.enter.hidden = false;
			}
		}
	};
	// `inert` does not stop a page in a frame from taking the focus by script,
	// and nothing else does in every browser. So what takes the focus uninvited
	// gives it back. Not in the event itself: that does not take hold. When it
	// did, the window says `focus`; until then, try again.
	const taken = () => {
		const active = scopeOf(element).activeElement;
		return !!active && panes.some(p => p.mount.inert && p.mount.contains(active));
	};
	let trying: ReturnType<typeof setTimeout> | undefined;
	const guard = () => {
		if (trying !== undefined || !taken()) {
			return;
		}
		let tries = 0;
		const giveBack = () => {
			if (++tries > 20 || panes.some(p => !p.mount.inert) || !document.hasFocus()) {
				trying = undefined;
				return;
			}
			// First the next try: `focus` may come before this is done.
			trying = setTimeout(giveBack, 60);
			(scopeOf(element).activeElement as HTMLElement | null)?.blur();
			window.focus();
			whenTaken();
		};
		trying = setTimeout(giveBack);
	};
	const given = () => {
		clearTimeout(trying);
		trying = undefined;
	};
	window.addEventListener('focus', given);
	window.addEventListener('blur', guard);
	document.addEventListener('focusin', guard);

	code.hidden = true;
	let loadedAt = 0;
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
	const element = h('figure', { class: 'ctr-live' }, h('figcaption', {}, h('span', { class: caption ? 'ctr-caption' : '' }, caption ?? (compare ? 'The same program before and after' : 'Example')), toggle), live, code);

	return {
		element,
		load() {
			if (loaded) {
				return;
			}
			loaded = true;
			const started = () => { loadedAt = performance.now(); };
			started();
			for (const p of panes) {
				// `load` does not bubble, but it can be caught on the way down.
				p.mount.addEventListener('load', started, true);
			}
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
		restless: () => loadedAt > 0 && performance.now() - loadedAt < RESTLESS,
		unmount() {
			clearTimeout(trying);
			window.removeEventListener('focus', given);
			window.removeEventListener('blur', guard);
			document.removeEventListener('focusin', guard);
			views.forEach(v => v?.unmount());
		},
	};
}
