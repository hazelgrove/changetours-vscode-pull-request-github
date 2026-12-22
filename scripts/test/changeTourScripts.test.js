/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Run with `node --test scripts/test/*.test.js`. The change-tour scripts have no
// dependencies, and neither do these tests.

const assert = require('node:assert');
const { describe, it } = require('node:test');
const { parseTourHunks } = require('../drift-report-change-tour.js');
const { migrateText } = require('../migrate-change-tour.js');
const { validateStructure } = require('../validate-change-tour.js');

const hunk = file => [
	'<details open>', `<summary><code>${file}</code> · x</summary>`, '',
	`<!-- changetour:hunk file=${file} -->`, '',
	'```diff', '@@ -1 +1 @@', '-a', '+b', '```', '', '</details>',
];

const TOUR = [
	'---', 'schemaVersion: 1', 'prNumber: 1', 'prOwner: o', 'prRepo: r', 'baseSha: abcdef1', 'headSha: abcdef1', '---',
	'# Title', '',
	'````md', '# a comment #', ':::hunk file=shown.ts', ':::', ...hunk('shown.ts'), '````', '',
	...hunk('real.ts'), '',
].join('\n');

describe('fenced code blocks in the narration', () => {
	it('are not structure for the validator', () => {
		const { errors, warnings, hunks } = validateStructure(TOUR);
		assert.deepStrictEqual(errors, []);
		assert.deepStrictEqual(warnings, []);
		assert.deepStrictEqual(hunks.map(h => h.file), ['real.ts']);
	});

	it('are not structure for the drift report', () => {
		assert.deepStrictEqual(parseTourHunks(TOUR).map(h => h.file), ['real.ts']);
	});

	it('are left alone by the migration', () => {
		assert.deepStrictEqual(migrateText(TOUR), { migrated: TOUR, hunkCount: 0 });
	});
});
