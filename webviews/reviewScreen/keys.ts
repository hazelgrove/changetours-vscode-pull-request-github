/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h } from './dom';

export const KEYS: { keys: string[]; show: string; action: string; text: string; group: string }[] = [
	{ keys: ['j'], show: 'j', action: 'nextPassage', text: 'Next paragraph (in All changes: file)', group: 'Move' },
	{ keys: ['k'], show: 'k', action: 'previousPassage', text: 'Previous paragraph', group: 'Move' },
	{ keys: ['J', ']'], show: 'J', action: 'nextSection', text: 'Next section', group: 'Move' },
	{ keys: ['K', '['], show: 'K', action: 'previousSection', text: 'Previous section', group: 'Move' },
	{ keys: ['n'], show: 'n', action: 'nextChange', text: 'Next change', group: 'Move' },
	{ keys: ['p'], show: 'p', action: 'previousChange', text: 'Previous change', group: 'Move' },
	{ keys: ['t'], show: 't', action: 'tests', text: 'To the tests of this code, or the code of these tests', group: 'Move' },
	{ keys: ['b'], show: 'b', action: 'back', text: 'Back to where you were', group: 'Move' },
	{ keys: ['g'], show: 'g', action: 'start', text: 'To the start', group: 'Move' },
	{ keys: ['G'], show: 'G', action: 'end', text: 'To the end', group: 'Move' },
	{ keys: ['v'], show: 'v', action: 'viewed', text: 'Mark viewed and go on', group: 'Review' },
	{ keys: ['m'], show: 'm', action: 'mark', text: 'Mark viewed or not, and stay', group: 'Review' },
	{ keys: ['V'], show: 'V', action: 'markSection', text: 'Mark the whole section (or file)', group: 'Review' },
	{ keys: ['u'], show: 'u', action: 'nextUnviewed', text: 'Next change not viewed', group: 'Review' },
	{ keys: ['z'], show: 'z', action: 'undoReading', text: 'Take back the latest marks set by reading', group: 'Review' },
	{ keys: ['x'], show: 'x', action: 'wasted', text: 'This wasted my attention', group: 'Review' },
	{ keys: ['X'], show: 'X', action: 'missing', text: 'Something is missing here', group: 'Review' },
	{ keys: ['f'], show: 'f', action: 'nextNote', text: 'Next finding', group: 'Review' },
	{ keys: ['F'], show: 'F', action: 'previousNote', text: 'Previous finding', group: 'Review' },
	{ keys: ['c'], show: 'c', action: 'comment', text: 'Comment on this code, or on the lines selected in it', group: 'Review' },
	{ keys: ['C'], show: 'C', action: 'commentText', text: 'Comment on this paragraph', group: 'Review' },
	{ keys: ['e'], show: 'e', action: 'folds', text: 'Open or fold the other lines', group: 'Look' },
	{ keys: ['w'], show: 'w', action: 'around', text: 'Show lines around the change', group: 'Look' },
	{ keys: ['o'], show: 'o', action: 'open', text: 'Open the file', group: 'Look' },
	{ keys: ['/'], show: '/', action: 'find', text: 'Find in text, files and code', group: 'Look' },
	{ keys: ['a'], show: 'a', action: 'files', text: 'All changes, and back to the tour', group: 'Look' },
	{ keys: ['s'], show: 's', action: 'outline', text: 'Outline', group: 'Look' },
	{ keys: ['l'], show: 'l', action: 'layout', text: 'One column, or text beside code', group: 'Look' },
	{ keys: ['?'], show: '?', action: 'help', text: 'This list', group: 'Look' },
];

export function helpDialog(on: boolean, setOn: (on: boolean) => void, has: (action: string) => boolean): HTMLDialogElement {
	const keys = KEYS.filter(k => has(k.action));
	const groups = [...new Set(keys.map(k => k.group))];
	const check = h('input', { type: 'checkbox', on: { change: () => setOn(check.checked) } });
	check.checked = on;
	return h('dialog', { class: 'ctr-dialog ctr-keys', 'aria-label': 'Keys' },
		h('div', { class: 'ctr-keys-groups' }, ...groups.map(g => h('section', {}, h('h2', {}, g), h('dl', {}, ...keys.filter(k => k.group === g).map(k => h('div', {}, h('dt', {}, h('kbd', {}, k.show)), h('dd', {}, k.text))))))),
		h('p', { class: 'ctr-dim' }, 'Click a line number to comment on it, or drag over several.'),
		h('form', { method: 'dialog' }, h('label', {}, check, 'Single-letter keys'), h('button', { class: 'ctr-quiet' }, 'Close')),
	);
}
