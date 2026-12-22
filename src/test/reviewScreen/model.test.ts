/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


/// <reference lib="dom" />

import { default as assert } from 'assert';
import { captionOf } from '../../../webviews/reviewScreen/example';
import { tokenizeLine } from '../../../webviews/reviewScreen/highlight';
import type { ReviewData, ReviewNote } from '../../../webviews/reviewScreen/host';
import { blockText, firstSentence, inlineText, parseBlocks, parseInline } from '../../../webviews/reviewScreen/markdown';
import {
	allPassages, buildReview, counterpart, findPlace, isViewed, markSet, parseRows, placeNotes, progressOf, type Review, savePlace, search, segments, threadsFor,
} from '../../../webviews/reviewScreen/model';
import { plotData } from '../../../webviews/reviewScreen/plot';

const HEAD = ['---', 'schemaVersion: 1', 'prNumber: 1', 'prOwner: o', 'prRepo: r', '---', '# Title', ''];

function hunk(file: string, patch: string[], attributes = ''): string[] {
	return ['<details open>', `<summary><code>${file}</code> · x</summary>`, '', `<!-- changetour:hunk file=${file}${attributes} -->`, '', '```diff', ...patch, '```', '', '</details>', ''];
}

function review(body: string[], more: Partial<ReviewData> = {}): Review {
	return buildReview({ tour: [...HEAD, ...body].join('\n'), ...more });
}

/** A new file of `n` lines. */
const fresh = (n: number, text = 'line') => [`@@ -0,0 +1,${n} @@`, ...Array.from({ length: n }, (_, i) => `+${text} ${i + 1}`)];
const EDIT = ['@@ -10,3 +10,3 @@', ' before', '-old', '+new', ' after'];
const MOVED = ['@@ -10,3 +25,3 @@', ' other context', '-old', '+new', ' after'];
const CHANGED = ['@@ -10,3 +10,3 @@', ' before', '-old', '+newer', ' after'];

const marksOf = (r: Review) => new Set(r.changes.flatMap(c => c.marks));

describe('Review screen', function () {
	describe('passages', function () {
		it('stand with the hunks that follow them', function () {
			const r = review(['Alone.', '', '## One', '', 'First.', '', ...hunk('a.ts', EDIT), ...hunk('b.ts', EDIT), 'Second.', '', ...hunk('c.ts', EDIT)]);
			assert.deepStrictEqual(r.passages.map(p => [p.section?.titleText, p.prose.map(blockText), p.changes.map(c => c.hunk.file)]), [
				[undefined, ['Alone.'], []],
				['One', ['First.'], ['a.ts', 'b.ts']],
				['One', ['Second.'], ['c.ts']],
			]);
		});

		it('are one paragraph each where there is no code', function () {
			const r = review(['One.', '', 'Two:', '', '- a', '- b', '', 'Three.']);
			assert.deepStrictEqual(r.passages.map(p => p.prose.length), [1, 2, 1]);
		});

		it('of a long text: only its end stands beside the code', function () {
			const long = 'word '.repeat(200).trim();
			const r = review([long, '', long, '', 'The end.', '', ...hunk('a.ts', EDIT)]);
			assert.deepStrictEqual(r.passages.map(p => [p.prose.length, p.changes.length]), [[1, 0], [2, 1]]);
		});

		it('put examples, tables and plots on the side of the code', function () {
			const r = review(['Look:', '', '```hazel live compare', '# a comment #', '1', '```', '', 'And:', '', '<!-- changetour:plot kind="bar" x="File" y="N" -->', '', '| File | N |', '|---|---|', '| a | 1 |', '| b | 2.5 |']);
			assert.deepStrictEqual(r.passages.map(p => p.asides.map(a => a.block.t)), [['code'], ['table']]);
			const table = r.passages[1].asides[0].block;
			assert.ok(table.t === 'table');
			assert.deepStrictEqual(plotData(table)?.series.map(s => s.data.map(d => d?.value)), [[1, 2.5]]);
		});

		it('know which lines of the file they came from', function () {
			const r = review(['## One', '', 'First', 'paragraph.', '', 'Second.']);
			assert.deepStrictEqual(r.passages.map(p => p.source), [{ startLine: 11, endLine: 12 }, { startLine: 14, endLine: 14 }]);
		});

		it('of a tour that cannot be read: none, and it says why', function () {
			const r = review([':::hunk file=a.ts']);
			assert.strictEqual(r.passages.length, 0);
			assert.match(r.error!, /no longer supported/);
		});
	});

	describe('folding', function () {
		it('shows what is highlighted with a little around it', function () {
			const r = review(hunk('a.ts', fresh(100), ' highlights=new:50-51'));
			const [c] = r.changes;
			assert.deepStrictEqual([...c.focus], [49, 50]);
			assert.deepStrictEqual(segments(parseRows(c.hunk.patch!), c.focus, [], new Set()), [
				{ fold: true, from: 0, to: 46 }, { fold: false, from: 46, to: 54 }, { fold: true, from: 54, to: 100 },
			]);
		});

		it('opens one fold and leaves the other, and does not hide a few lines', function () {
			const rows = parseRows(fresh(100).join('\n'));
			assert.deepStrictEqual(segments(rows, new Set([49]), [], new Set([0])), [{ fold: false, from: 0, to: 53 }, { fold: true, from: 53, to: 100 }]);
			assert.deepStrictEqual(segments(rows, new Set([5]), [], new Set())[0], { fold: false, from: 0, to: 9 });
		});

		it('shows a hunk without highlights whole when short, its beginning when long', function () {
			const none = new Set<number>();
			assert.deepStrictEqual(segments(parseRows(fresh(60).join('\n')), none, [], none), [{ fold: false, from: 0, to: 60 }]);
			assert.deepStrictEqual(segments(parseRows(fresh(61).join('\n')), none, [], none), [{ fold: false, from: 0, to: 24 }, { fold: true, from: 24, to: 61 }]);
		});

		it('never hides a line with a comment', function () {
			const rows = parseRows(fresh(100).join('\n'));
			assert.ok(segments(rows, new Set([2]), [70], new Set()).some(s => !s.fold && s.from <= 70 && s.to > 70));
		});
	});

	describe('marks', function () {
		it('survive a push that only moved the hunk, and not one that changed it', function () {
			const viewed = marksOf(review([...hunk('a.ts', EDIT), ...hunk('b.ts', EDIT)]));
			const after = review([...hunk('a.ts', MOVED), ...hunk('b.ts', CHANGED)]);
			assert.deepStrictEqual(after.changes.map(c => isViewed(c, viewed)), [true, false]);
		});

		it('are separate for the same hunk with other highlights, and the file has both', function () {
			const r = review([...hunk('a.ts', fresh(40), ' highlights=new:2-3'), 'Then.', '', ...hunk('a.ts', fresh(40), ' highlights=new:30-31')]);
			const viewed = new Set(r.changes[0].marks);
			assert.deepStrictEqual(r.changes.map(c => isViewed(c, viewed)), [true, false]);
			assert.strictEqual(r.files[0].changes.length, 1);
			assert.strictEqual(isViewed(r.files[0].changes[0], viewed), false);
			assert.strictEqual(isViewed(r.files[0].changes[0], marksOf(r)), true);
		});

		it('go when the pull request has moved on, though the tour has not', function () {
			const body = [...hunk('a.ts', EDIT), ...hunk('b.ts', EDIT)];
			const viewed = marksOf(review(body));
			const r = review(body, { pullRequest: { headSha: 'f00', files: [{ file: 'a.ts', patch: MOVED.join('\n') }, { file: 'b.ts', patch: CHANGED.join('\n') }] } });
			assert.deepStrictEqual(r.changes.map(c => [c.stale, isViewed(c, viewed)]), [[false, true], [true, false]]);
		});

		it('of the original viewer are understood', function () {
			const r = review([...hunk('a.ts', EDIT), ...hunk('b.ts', EDIT)]);
			assert.deepStrictEqual(r.changes.map(c => isViewed(c, markSet(['a.ts|10|12'], r))), [true, false]);
		});

		it('count changes, and paragraphs that have none', function () {
			const r = review(['## One', '', 'Text.', '', 'More.', '', ...hunk('a.ts', EDIT), '### Two', '', 'Prose.']);
			const all = allPassages(r.sections[0]);
			assert.deepStrictEqual(progressOf(all, new Set()), { done: 0, of: 2 });
			assert.deepStrictEqual(progressOf(all, new Set([all[1].mark])), { done: 1, of: 2 });
		});
	});

	describe('place', function () {
		const body = ['## One', '', 'First.', '', ...hunk('a.ts', EDIT), '## Two', '', 'Second.', '', ...hunk('b.ts', EDIT), ...hunk('c.ts', EDIT)];

		it('is found again after text was added before it', function () {
			const r = review(body);
			const saved = savePlace(r, { passage: 1, change: r.changes[2] }, 12);
			const again = review(['New.', '', ...body]);
			const place = findPlace(again, saved)!;
			assert.deepStrictEqual([place.passage, place.change?.hunk.file, saved?.offset], [2, 'c.ts', 12]);
		});

		it('is found by its change when the paragraph was rewritten, else by its section', function () {
			const r = review(body);
			const saved = savePlace(r, { passage: 1, change: r.changes[1] }, 0);
			const rewritten = review(body.map(l => l === 'Second.' ? 'Rewritten.' : l));
			assert.strictEqual(findPlace(rewritten, saved)?.passage, 1);
			const gone = review(['## Zero', '', 'x', '', '## Two', '', 'Other.']);
			assert.strictEqual(findPlace(gone, saved)?.passage, 1);
		});
	});

	describe('files', function () {
		const files = [
			{ file: 'src/a.ts', patch: [...EDIT, ...fresh(3).map(l => l.replace('@@ -0,0 +1,3 @@', '@@ -30,0 +30,3 @@'))].join('\n') },
			{ file: 'gen/x.ts', patch: EDIT.join('\n') },
			{ file: 'b.png' },
		];
		const r = review([...hunk('src/a.ts', EDIT), '<!-- changetour:excluded-section -->', '', '<!-- changetour:exclude file="gen/**" reason="generated" -->'], { pullRequest: { files } });

		it('say what the tour leaves out and what it does not mention', function () {
			assert.deepStrictEqual(r.files.map(f => [f.file, f.changes.map(c => c.places.length)]), [['b.png', []], ['gen/x.ts', [0]], ['src/a.ts', [1, 0]]]);
			assert.deepStrictEqual(r.leftOut.map(l => [l.marker.reason, l.count, l.files]), [['generated', 1, ['gen/x.ts']]]);
			assert.deepStrictEqual(r.missing.map(c => c.hunk.startLine), [30]);
		});
	});

	describe('after a push that moved a hunk', function () {
		// Two lines of context before the change instead of one, and fifteen lines further down.
		const now = ['@@ -9,4 +24,4 @@', ' above', ' other context', '-old', '+new', ' after'].join('\n');
		const at = (r: Review) => [r.changes[0].hunk.startLine, [...r.changes[0].focus].map(i => parseRows(r.changes[0].hunk.patch!)[i].text)];

		it('shows it as the pull request has it, with the same lines highlighted and the same mark', function () {
			const body = hunk('a.ts', EDIT, ' highlights=new:11-12');
			const before = review(body);
			const r = review(body, { pullRequest: { files: [{ file: 'a.ts', patch: now }] } });
			assert.deepStrictEqual([at(before), at(r)], [[10, ['new', 'after']], [24, ['new', 'after']]]);
			assert.deepStrictEqual(r.changes[0].marks, before.changes[0].marks);
		});

		it('leaves it alone when the same edit is there twice', function () {
			const r = review(hunk('a.ts', EDIT), { pullRequest: { files: [{ file: 'a.ts', patch: `${now}\n${MOVED.join('\n').replace(/25/, '60')}` }] } });
			assert.strictEqual(r.changes[0].hunk.startLine, 10);
		});
	});

	describe('findings', function () {
		const note = (id: string, file: string, startLine: number, endLine = startLine, more: Partial<ReviewNote> = {}): ReviewNote => ({ id, kind: 'bug', headline: id, file, startLine, endLine, ...more });
		const r = review([...hunk('a.ts', fresh(40), ' highlights=new:2-3'), 'Then.', '', ...hunk('a.ts', fresh(40), ' highlights=new:30-31'), ...hunk('b.ts', EDIT)]);

		it('stand once, where the tour points at their line, in reading order', function () {
			const placed = placeNotes(r, [note('old', 'b.ts', 11, 11, { side: 'old' }), note('late', 'a.ts', 30), note('plain', 'a.ts', 20), note('none', 'a.ts', 99), note('range', 'a.ts', 35, 70)]);
			assert.deepStrictEqual(placed.tour.map(p => [p.note.id, p.change.index, p.row]), [['plain', 0, 19], ['range', 0, 39], ['late', 1, 29], ['old', 2, 1]]);
			assert.deepStrictEqual(placed.outside.map(n => n.id), ['none']);
		});

		it('are not put at the line numbers of a hunk that is no longer there', function () {
			const pullRequest = { files: [{ file: 'b.ts', patch: ['@@ -10,3 +10,3 @@', ' before', '-old', '+newer', ' after'].join('\n') }] };
			const placed = placeNotes(review(hunk('b.ts', EDIT), { pullRequest }), [note('x', 'b.ts', 11)]);
			assert.deepStrictEqual([placed.tour.length, placed.files.length, placed.outside.length], [0, 1, 1]);
		});
	});

	it('names files as briefly as it can', function () {
		const r = review(['src/a/index.ts', 'src/b/index.ts', 'src/b/x.ts', 'index.ts'].flatMap(f => hunk(f, EDIT)));
		assert.deepStrictEqual(Object.fromEntries(r.names), { 'src/a/index.ts': 'a/index.ts', 'src/b/index.ts': 'b/index.ts', 'src/b/x.ts': 'x.ts', 'index.ts': 'index.ts' });
	});

	it('takes the first comment of an example as its caption', function () {
		assert.deepStrictEqual(captionOf('# the hole moves #\n\nlet x = 1 in x'), { caption: 'the hole moves', rest: 'let x = 1 in x' });
		for (const line of ['#the hole#', '# the hole', '// the hole', '-- the hole', '(* the hole *)', '/* the hole */']) {
			assert.strictEqual(captionOf(`${line}\nx`).caption, 'the hole', line);
		}
		for (const program of ['#include <a.h>\nx', 'let x = 1 in\nx', '# only a comment #']) {
			assert.deepStrictEqual(captionOf(program), { rest: program });
		}
	});

	it('goes from code to its tests and back', function () {
		const r = review([
			'## Parser', '', 'a', '', ...hunk('src/Parser.re', EDIT), '## Printer', '', 'b', '', ...hunk('src/Printer.re', EDIT),
			'## Tests', '', 'c', '', ...hunk('test/Test_Printer.re', ['@@ -1 +1 @@', '-x', '+Printer.go']), 'd', '', ...hunk('test/Test_Parser.re', ['@@ -1 +1 @@', '-x', '+Parser.go']),
		]);
		assert.deepStrictEqual([0, 1, 2, 3].map(i => counterpart(r, r.passages[i])?.index), [3, 2, 1, 0]);
	});

	it('finds text, files and code', function () {
		const r = review(['## Needles', '', 'A needle here.', '', ...hunk('src/needle.ts', ['@@ -1 +1 @@', '-x', '+  needle(1)'])]);
		assert.deepStrictEqual(search(r, 'needle').hits.map(h => [h.kind, h.text.slice(h.from, h.to)]), [['section', 'Needle'], ['text', 'needle'], ['file', 'needle'], ['code', 'needle']]);
		assert.deepStrictEqual(search(r, 'Needle').total, { section: 1, text: 0, file: 0, code: 0 });
	});

	it('puts threads on the line they are about, also on the old side', function () {
		const r = review(hunk('a.ts', EDIT));
		const thread = (side: 'old' | 'new', line: number) => ({ id: side, file: 'a.ts', side, startLine: line, endLine: line, comments: [] });
		assert.deepStrictEqual([...threadsFor(r.changes[0], [thread('old', 11), thread('new', 11), thread('new', 99)])].map(([row, t]) => [row, t[0].id]), [[1, 'old'], [2, 'new']]);
	});

	describe('Markdown', function () {
		it('shows indented lines as code, as they are', function () {
			const shape = (text: string) => parseBlocks(text).map(b => b.t === 'code' ? [b.t, b.text] : [b.t, blockText(b)]);
			assert.deepStrictEqual(shape('Two types:\n\n    type t =\n      | A\n\n    type u = t\n\n\nAnd so on.'), [['para', 'Two types:'], ['code', 'type t =\n  | A\n\ntype u = t'], ['para', 'And so on.']]);
			assert.deepStrictEqual(shape('\ta\n\t\tb'), [['code', 'a\n\tb']]);
			// Without an empty line before it, it goes on with the paragraph.
			assert.deepStrictEqual(shape('One\n    two'), [['para', 'One two']]);
			const [list] = parseBlocks('- item\n\n      code\n        more\n\n  text');
			assert.deepStrictEqual(list.t === 'list' && list.items[0].blocks.map(b => b.t === 'code' ? b.text : b.t), ['para', 'code\n  more', 'para']);
			assert.deepStrictEqual(parseBlocks('> quote\n>\n>     code').flatMap(b => b.t === 'quote' ? b.blocks.map(x => x.t) : []), ['para', 'code']);
		});

		it('also where a text of the tour begins with it', function () {
			const r = review(['    type t = int', '    type u = t', '', 'After.']);
			assert.deepStrictEqual(r.passages.flatMap(p => p.asides.map(a => a.block.t === 'code' && a.block.text)), ['type t = int\ntype u = t']);
		});

		it('drops HTML tags and keeps their text', function () {
			assert.deepStrictEqual(parseInline('a <script>x</script> b <img src=x onerror=y>'), [{ t: 'text', text: 'a x b ' }]);
		});

		it('takes the first sentence, not the first dot', function () {
			assert.strictEqual(inlineText(firstSentence(parseInline('See `Foo.re` and v1.2 now. Then more.'))), 'See Foo.re and v1.2 now.');
		});

		it('reads nested lists and tables', function () {
			const blocks = parseBlocks(['1. a', '   - b', '2. c', '', '| x | y |', '|---|--:|', '| `a|b` | 2 |'].join('\n'));
			assert.deepStrictEqual(blocks.map(b => b.t), ['list', 'table']);
		});
	});

	it('colours Reason and OCaml comments and strings over several lines', function () {
		const first = tokenizeLine('reason', 'let x = "a"; /* one');
		assert.deepStrictEqual(first.tokens.filter(([k]) => k).map(([k, t]) => [k, t.trim()]), [['k', 'let'], ['s', '"a"'], ['c', '/* one']]);
		assert.strictEqual(tokenizeLine('reason', 'two */ let', first.state).tokens[0][0], 'c');
		const ml = tokenizeLine('ocaml', '(* a (* b *) c');
		assert.strictEqual(tokenizeLine('ocaml', 'd *) let', ml.state).tokens[0][0], 'c');
	});
});
