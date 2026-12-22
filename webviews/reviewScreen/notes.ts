/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { h, icon } from './dom';
import type { ReviewNote } from './host';
import { type LinkActions, parseBlocks, parseInline, renderBlocks, renderInline } from './markdown';
import { isOpen } from './model';

/** A finding, under the line it is about or in a list of those that have none. */
export function noteElement(note: ReviewNote, links: LinkActions, where?: Node): HTMLElement {
	const error = h('p', { class: 'ctr-error', role: 'alert' });
	const actions = (note.actions ?? []).map(a => {
		const button = h('button', { type: 'button', class: 'ctr-quiet' }, a.label);
		button.addEventListener('click', async () => {
			button.disabled = true;
			error.textContent = '';
			try {
				await a.run();
			} catch (e) {
				error.textContent = `${a.label}: ${e instanceof Error ? e.message : e}`;
			}
			button.disabled = false;
		});
		return button;
	});
	if (note.url) {
		const a = h('a', { class: 'ctr-quiet', href: note.url, target: '_blank', rel: 'noopener noreferrer' }, 'Details');
		a.addEventListener('click', e => {
			if (!e.metaKey && !e.ctrlKey && !e.shiftKey && links.follow(note.url!)) {
				e.preventDefault();
			}
		});
		actions.push(a as unknown as HTMLButtonElement);
	}
	const head = [icon('note'), h('span', { class: 'ctr-dim' }, isOpen(note) ? note.kind : `${note.kind}, ${note.state}`), h('strong', {}, renderInline(parseInline(note.headline), links))];
	const rest = [
		where && h('p', { class: 'ctr-dim' }, where),
		note.body && h('div', { class: 'ctr-prose' }, renderBlocks(parseBlocks(note.body), links)),
		error,
		actions.length > 0 && h('div', { class: 'ctr-thread-foot' }, ...actions),
	];
	const el = isOpen(note)
		? h('div', { class: 'ctr-note', role: 'group', 'aria-label': `Finding: ${note.headline}`, tabindex: -1 }, h('div', { class: 'ctr-note-head' }, ...head), ...rest)
		: h('details', { class: 'ctr-note is-closed', tabindex: -1 }, h('summary', { class: 'ctr-note-head' }, ...head), ...rest);
	el.dataset.note = note.id;
	return el;
}
