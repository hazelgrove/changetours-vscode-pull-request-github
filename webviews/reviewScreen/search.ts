/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, keepTyping, plural } from './dom';
import { type Hit, type Review, search } from './model';

const NAMES: Record<Hit['kind'], [string, string]> = { section: ['section', 'sections'], text: ['paragraph', 'paragraphs'], file: ['file', 'files'], code: ['line of code', 'lines of code'] };
let lastQuery = '';

/** `again`: search once more, when the review is another one; what is typed and chosen stays. */
export function searchDialog(review: () => Review, go: (hit: Hit) => void): { dialog: HTMLDialogElement; again(): void } {
	const input = h('input', { type: 'text', enterkeyhint: 'search', placeholder: 'Find in text, files and code', 'aria-label': 'Find', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'ctr-hits' });
	const list = h('div', { class: 'ctr-hits', role: 'listbox', id: 'ctr-hits', 'aria-label': 'Results' });
	const count = h('p', { class: 'ctr-dim ctr-hits-none', role: 'status' });
	const dialog = h('dialog', { class: 'ctr-dialog ctr-search', 'aria-label': 'Find' }, input, count, list);
	let hits: Hit[] = [];
	let items: HTMLElement[] = [];
	let at = 0;
	/** What the results shown are for. */
	let searched: string | undefined;

	const choose = (i: number) => {
		items[at]?.removeAttribute('aria-selected');
		at = Math.max(0, Math.min(i, items.length - 1));
		items[at]?.setAttribute('aria-selected', 'true');
		items[at]?.scrollIntoView({ block: 'nearest' });
		input.setAttribute('aria-activedescendant', items[at]?.id ?? '');
	};
	const take = (i: number) => {
		if (hits[i]) {
			dialog.close();
			go(hits[i]);
		}
	};
	const run = () => {
		searched = input.value;
		const found = search(review(), input.value);
		hits = found.hits;
		items = [];
		const out: HTMLElement[] = [];
		let kind: string | undefined;
		hits.forEach((hit, i) => {
			if (hit.kind !== kind) {
				kind = hit.kind;
				const n = found.total[hit.kind];
				const shown = hits.filter(x => x.kind === hit.kind).length;
				out.push(h('div', { class: 'ctr-hits-kind', role: 'presentation' }, plural(n, ...NAMES[hit.kind]), shown < n && `, the first ${shown} shown`));
			}
			const where = hit.kind === 'code' ? `${hit.file!.file}` : hit.kind === 'text' ? hit.section?.titleText : undefined;
			const item = h('div', { class: `ctr-hit is-${hit.kind}`, role: 'option', id: `ctr-hit-${i}`, on: { click: () => take(i), pointermove: () => at !== i && choose(i) } },
				h('span', { class: 'ctr-hit-text' }, hit.text.slice(0, hit.from), h('mark', {}, hit.text.slice(hit.from, hit.to)), hit.text.slice(hit.to)),
				where && h('span', { class: 'ctr-hit-where' }, h('bdi', {}, where)),
			);
			items.push(item);
			out.push(item);
		});
		list.replaceChildren(...out);
		count.textContent = hits.length === 0 && input.value.trim() !== '' ? 'Nothing found.' : '';
		choose(0);
	};
	let frame = 0;
	input.addEventListener('input', () => {
		lastQuery = input.value;
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(run);
	});
	input.addEventListener('keydown', e => {
		if (e.key !== 'Escape') {
			keepTyping(e);
		}
		const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
		if (step) {
			e.preventDefault();
			choose(at + step);
		} else if (e.key === 'Enter' && !e.isComposing) {
			e.preventDefault();
			cancelAnimationFrame(frame);
			run2();
		}
	});
	// Enter right after typing: search for what is there now, then go.
	const run2 = () => {
		if (input.value !== searched) {
			run();
		}
		take(at);
	};
	input.value = lastQuery;
	run();
	queueMicrotask(() => input.select());
	const again = () => {
		const same = (a: Hit, b: Hit) => a.kind === b.kind && a.text === b.text && a.file?.file === b.file?.file && a.section?.titleText === b.section?.titleText;
		const chosen = hits[at];
		const nth = chosen ? hits.slice(0, at).filter(x => same(x, chosen)).length : 0;
		run();
		const found = chosen ? hits.flatMap((x, i) => same(x, chosen) ? [i] : []) : [];
		choose(found[nth] ?? found[0] ?? 0);
	};
	return { dialog, again };
}
