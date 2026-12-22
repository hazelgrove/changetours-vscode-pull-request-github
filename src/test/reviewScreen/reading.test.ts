/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { default as assert } from 'assert';
import type { ReadingEvent } from '../../../webviews/reviewScreen/host';
import { parseRows } from '../../../webviews/reviewScreen/model';
import { partsOf, READING, Reading, readRanges, showRanges, type Thing, toRanges } from '../../../webviews/reviewScreen/reading';
import { Recorder } from '../../../webviews/reviewScreen/record';

describe('Reading', function () {
	const thing = (key: string, lines: number): Thing => ({ key, costs: Array(lines).fill(READING.line) });
	const all = (t: Thing) => ({ thing: t, parts: t.costs.map((_, i) => i) });

	it('takes as long as the changed lines on the screen, but not less than the floor nor more than the ceiling', function () {
		for (const [lines, ms] of [[1, READING.floor], [12, 12 * READING.line], [200, READING.ceiling]]) {
			const reading = new Reading(READING);
			const t = thing('a', lines);
			reading.spend(ms - 100, [all(t)]);
			assert.strictEqual(reading.isRead(t), false, `${lines}`);
			assert.strictEqual(reading.spend(100, [all(t)]).has(t), true);
			assert.strictEqual(reading.isRead(t), true);
		}
	});

	it('shares the time among all that is on the screen, and adds up visits', function () {
		const reading = new Reading(READING);
		const [a, b] = [thing('a', 10), thing('b', 10)];
		reading.spend(10 * READING.line, [all(a), all(b)]);
		assert.ok(!reading.isRead(a) && !reading.isRead(b));
		reading.spend(5 * READING.line, [all(a)]);
		assert.ok(reading.isRead(a) && !reading.isRead(b));
	});

	it('reads a long hunk part by part, also from one day to the next', function () {
		const t = thing('long', 90);
		const part = (from: number) => [{ thing: t, parts: Array.from({ length: 30 }, (_, i) => from + i) }];
		const before = new Reading(READING);
		before.spend(READING.ceiling, part(0));
		before.spend(READING.ceiling, part(60));
		assert.strictEqual(before.count('long'), 60);
		const saved = before.save(() => true);
		assert.deepStrictEqual(saved, { long: '1-30,61-90' });
		const after = new Reading(READING);
		after.restore(JSON.parse(JSON.stringify(saved)));
		assert.strictEqual(after.isRead(t), false);
		after.spend(READING.ceiling, part(30));
		assert.strictEqual(after.isRead(t), true);
	});

	it('scrolling along at reading speed counts, twice as fast does not', function () {
		for (const [speed, read] of [[0.8, true], [2, false]] as [number, boolean][]) {
			const reading = new Reading(READING);
			const t = thing('a', 400);
			const step = READING.line / speed;
			for (let top = -30; top < 400; top++) {
				reading.spend(step, [{ thing: t, parts: Array.from({ length: 30 }, (_, i) => top + i).filter(i => i >= 0 && i < 400) }]);
			}
			assert.strictEqual(reading.count('a') > 380, read, `${speed}: ${reading.count('a')}`);
		}
	});

	it('asks for the changed lines, or for a look where there are none', function () {
		const { costs, partAt } = partsOf(parseRows('@@ -1,3 +1,3 @@\n a\n-b\n+c\n d'), READING);
		assert.deepStrictEqual([costs, [...partAt]], [[READING.removed, READING.line], [-1, 0, 1, -1]]);
		assert.deepStrictEqual(partsOf([], READING).costs, [0]);
	});

	it('writes lines the way people count them', function () {
		assert.strictEqual(showRanges(toRanges([0, 1, 2, 6, 8, 9])), '1-3,7,9-10');
		assert.deepStrictEqual(readRanges('1-3,7,x,9-10'), [[0, 3], [6, 7], [8, 10]]);
	});
});

describe('Record of reading', function () {
	const fold = (what: string) => ({ type: 'fold', what, open: true }) as const;

	it('goes out in batches, in order, and again when the host could not take it', async function () {
		const got: ReadingEvent[][] = [];
		let broken = true;
		const recorder = new Recorder(async events => {
			if (broken) {
				throw new Error('offline');
			}
			got.push(events);
		});
		recorder.add(fold('a'));
		recorder.flush();
		await new Promise(r => setTimeout(r, 0));
		recorder.add(fold('b'));
		broken = false;
		recorder.flush();
		await new Promise(r => setTimeout(r, 0));
		assert.deepStrictEqual(got.map(b => b.map(e => e.type === 'fold' && e.what)), [['a', 'b']]);
		for (let i = 0; i < 250; i++) {
			recorder.add(fold(`${i}`));
		}
		await new Promise(r => setTimeout(r, 0));
		recorder.flush();
		assert.ok(got.every(b => b.length <= 100));
		assert.strictEqual(got.flat().length, 252);
	});
});
