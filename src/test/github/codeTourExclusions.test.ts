/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { default as assert } from 'assert';
import { appendExclusionMarker, appendWholeFileExclusionMarker, parseCodeTourMarkdown, serializeCodeTourMarkdown } from '../../github/codeTourMarkdown';

describe('codeTourMarkdown exclusions', () => {
	const tour = ['---', 'schemaVersion: 1', 'prNumber: 1', 'prOwner: o', 'prRepo: r', '---', '# Title', '', 'Text.', ''].join('\n');

	it('keep reason and fingerprint when a tour is parsed and written again', () => {
		let text = appendExclusionMarker(tour, 'src/a.ts', 3, 9, 'c0ffee', 'only "renames"');
		text = appendExclusionMarker(text, 'src/b.ts', 1, 2, 'beef');
		text = appendExclusionMarker(text, 'src/c.ts', 4, 5, undefined, 'moved');
		text = appendWholeFileExclusionMarker(text, 'gen/**', 'generated');
		const before = parseCodeTourMarkdown(text);
		assert.deepStrictEqual(before.exclusions, [
			{ file: 'src/a.ts', startLine: 3, endLine: 9, fp: 'c0ffee', reason: 'only "renames"' },
			{ file: 'src/b.ts', startLine: 1, endLine: 2, fp: 'beef', reason: undefined },
			{ file: 'src/c.ts', startLine: 4, endLine: 5, fp: undefined, reason: 'moved' },
			{ file: 'gen/**', startLine: undefined, endLine: undefined, fp: undefined, reason: 'generated' },
		]);
		const after = parseCodeTourMarkdown(serializeCodeTourMarkdown(before));
		assert.deepStrictEqual(after.exclusions, before.exclusions);
	});
});
