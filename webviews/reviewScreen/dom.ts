/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

type Child = Node | string | undefined | false | null;
type Props = Record<string, unknown> & { class?: string; on?: Partial<{ [K in keyof HTMLElementEventMap]: (e: HTMLElementEventMap[K]) => void }> };

/** Make an element: attributes by name, listeners under `on`, then children. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	apply(el, props);
	el.append(...children.filter((c): c is Node | string => !!c || c === ''));
	return el;
}

export function svg(tag: string, props: Props = {}, ...children: Child[]): SVGElement {
	const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
	apply(el, props);
	el.append(...children.filter((c): c is Node | string => !!c || c === ''));
	return el;
}

function apply(el: Element, props: Props): void {
	for (const [name, value] of Object.entries(props)) {
		if (name === 'on') {
			for (const [event, listener] of Object.entries(value as object)) {
				el.addEventListener(event, listener as EventListener);
			}
		} else if (value !== undefined && value !== false && value !== null) {
			el.setAttribute(name, value === true ? '' : String(value));
		}
	}
}

/** Small line icons, drawn on a 16 px grid. */
const ICONS = {
	search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.3 10.3l3.2 3.2',
	outline: 'M2.5 4h11M2.5 8h7M2.5 12h9',
	open: 'M9 2.5h4.5V7M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3',
	comment: 'M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z',
	columns: 'M2.5 3h11v10h-11zM7 3v10',
	column: 'M4 3h8v10H4zM6 6h4M6 8.5h4',
	chevron: 'm6 3.5 4.5 4.5L6 12.5',
	note: 'M4 14V2.5M4 3h8l-2 3 2 3H4',
	more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
	close: 'm4 4 8 8M12 4l-8 8',
	unfold: 'm5 6 3-3 3 3M5 10l3 3 3-3',
};

export function icon(name: keyof typeof ICONS): SVGElement {
	return svg('svg', { class: 'ctr-icon', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
}

export function plural(n: number, one: string, many = `${one}s`): string {
	return `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
}

/** The document or the shadow root an element is in. Focus, selection and hit tests are asked there. */
/**
 * For a key pressed in a text field of ours: the page around has no business
 * with what is typed or edited there, but its shortcuts (Ctrl+P in VS Code) go on working.
 */
export function keepTyping(e: KeyboardEvent): void {
	const edits = /^(?:[acvxyz]|Enter|Backspace|Delete|Home|End|Arrow\w+)$/i.test(e.key);
	if (edits || e.key === 'Escape' || e.key.length === 1 && !(e.ctrlKey || e.metaKey || e.altKey) || e.getModifierState('AltGraph')) {
		e.stopPropagation();
	}
}

export function scopeOf(el: Element): Document | ShadowRoot {
	const root = el.getRootNode();
	return root instanceof ShadowRoot ? root : el.ownerDocument;
}
