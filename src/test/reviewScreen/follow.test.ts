/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/// <reference lib="dom" />

import { default as assert } from 'assert';
import { currentLines, follow } from '../../../webviews/reviewScreen/follow';
import type { ReviewData, Side } from '../../../webviews/reviewScreen/host';
import { buildReview } from '../../../webviews/reviewScreen/model';
import { fromKeys, type Marks, toKeys, withChanges } from '../../common/tourMarks';

const patch = (at: number, rows: string[]) => [`@@ -${at},${rows.filter(r => r[0] !== '+').length} +${at},${rows.filter(r => r[0] !== '-').length} @@`, ...rows].join('\n');
const review = (hunks: [number, string[]][], more: Partial<ReviewData> = {}) => buildReview({
	tour: ['---', 'schemaVersion: 1', '---', '# T', '', 'Words.', '', ...hunks.flatMap(([at, rows]) => ['<details open>', '<summary>x</summary>', '', '<!-- changetour:hunk file=a.ml -->', '', '```diff', patch(at, rows), '```', '', '</details>', ''])].join('\n'), ...more,
});
const files = (...hunks: [number, string[]][]): Partial<ReviewData> => ({ pullRequest: { headSha: 'b', files: [{ file: 'a.ml', patch: hunks.map(([at, rows]) => patch(at, rows)).join('\n') }] } });

/** Where lines of the first hunk are after an update. */
function moved(before: ReturnType<typeof review>, after: ReturnType<typeof review>, startLine: number, endLine = startLine, side: Side = 'new', nth = 0) {
	const found = follow({ change: before.changes[nth], side, startLine, endLine }, before, after);
	return found && [after.changes.indexOf(found.change), found.startLine, found.endLine];
}

const ROWS = [' one', ' two', '+three', '+}', ' four', '+five', '+}', ' six'];

describe('Lines of a comment being written', function () {
	it('move with an unchanged hunk, also where a line is there twice', function () {
		for (let i = 0; i < ROWS.length; i++) {
			assert.deepStrictEqual(moved(review([[10, ROWS]]), review([[30, ROWS]]), 10 + i), [0, 30 + i, 30 + i]);
		}
		assert.deepStrictEqual(moved(review([[10, ROWS]]), review([[30, [' other', ...ROWS.slice(1, -1), ' context']]]), 13), [0, 33, 33]);
	});

	it('move within a changed hunk, when it is certain which they are', function () {
		const longer = [...ROWS.slice(0, 2), '+new', ...ROWS.slice(2)];
		assert.deepStrictEqual(moved(review([[10, ROWS]]), review([[10, longer]]), 12, 15), [0, 13, 16]);
		assert.deepStrictEqual(moved(review([[10, ROWS]]), review([[10, longer]]), 11), [0, 11, 11]);
		// Something came between them.
		assert.strictEqual(moved(review([[10, ROWS]]), review([[10, longer]]), 11, 12), undefined);
	});

	it('are not guessed', function () {
		const lone = ['+a', '+}', '+b'];
		assert.strictEqual(moved(review([[10, lone]]), review([[10, ['+x', '+}', '+y']]]), 11), undefined, 'only a brace is the same');
		assert.strictEqual(moved(review([[10, ROWS]]), review([[10, ROWS.map(r => r.replace('three', '3'))]]), 12), undefined, 'changed');
		assert.strictEqual(moved(review([[10, ROWS]]), review([[10, ROWS], [40, ROWS]]), 12), undefined, 'one of two');
		assert.strictEqual(moved(review([[10, ['+return x', '+a', '+b', '+c']]]), review([[80, ['+return x', '+d', '+e', '+f']]]), 10), undefined, 'the same line of other code');
		assert.strictEqual(moved(review([[10, ROWS]]), review([[30, ROWS]]), 40), undefined, 'not shown, so not known');
	});

	it('keep their order when the same edit is there several times', function () {
		assert.deepStrictEqual(moved(review([[10, ROWS], [40, ROWS]]), review([[20, ROWS], [50, ROWS]]), 42, 42, 'new', 1), [1, 52, 52]);
	});

	it('on a hunk older than the pull request have a number there, or none', function () {
		const r = review([[10, ROWS]], files([50, ROWS.map(l => l.replace('three', '3'))]));
		const on = (line: number) => currentLines(r, { change: r.changes[0], side: 'new', startLine: line, endLine: line })?.endLine;
		assert.deepStrictEqual([10, 11, 12, 14, 15, 17].map(on), [50, 51, undefined, 54, 55, 57]);
	});
});

describe('Marks of two screens', function () {
	const stored: Marks & { position?: string } = { viewed: ['a', 'b'], by: { a: 'hand', b: 'reading' }, cleared: ['c'], read: { d: '1-3', b: '2' }, position: 'old' };

	it('are added to what is stored; the position is that of the last', function () {
		const mine = { viewed: ['c'], by: { c: 'hand' as const }, position: 'mine' };
		assert.deepStrictEqual(withChanges(mine, stored, { viewed: { c: 'hand' }, cleared: ['a'], read: { d: '3-5,9' } }),
			{ viewed: ['b', 'c'], by: { b: 'reading', c: 'hand' }, cleared: ['a'], read: { d: '1-5,9' }, position: 'mine' });
		assert.deepStrictEqual(withChanges(mine, undefined, { viewed: { c: 'hand' }, cleared: [] }), mine);
	});

	it('are a list of strings in VS Code', function () {
		assert.deepStrictEqual(fromKeys(toKeys(stored)), stored);
		assert.deepStrictEqual(fromKeys(['a|1|2']), { viewed: ['a|1|2'] });
	});
});
