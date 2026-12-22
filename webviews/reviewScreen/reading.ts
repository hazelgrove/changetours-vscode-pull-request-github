/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import type { ReadingRules } from './host';
import type { Row } from './model';

/**
 * How long something must be on the screen to count as read, in milliseconds.
 *
 * These numbers tell looking from flying past; they do not show that anything
 * was understood. People read prose at about 240 words a minute, and a line of
 * code takes one to two seconds when read closely. Asking for that would leave
 * most boxes open for a practised reader. So each number is a quick look: four
 * to six times as fast as close reading, and far slower than scrolling by.
 */
export const READING: ReadingRules = {
	// A new line: forty of them, a full screen, take the ceiling.
	line: 250,
	// A removed line is mostly compared with what replaced it.
	removed: 100,
	// 750 words a minute: skimming.
	word: 80,
	// A plot or an example: one look at it.
	aside: 2500,
	// Even one changed line must be found and compared.
	floor: 1500,
	// A screen that stood this long was looked at, however full it is.
	ceiling: 8000,
	// Twice what the fullest screen needs, and some thought. After that, nobody may be there.
	idle: 30000,
	// Pixels a second, thirty lines: at this speed code cannot be read.
	fast: 600,
};

/** Something with a mark that reading can set. */
export interface Thing {
	key: string;
	/** What each part of it (a changed line, a block of text) takes to read. */
	costs: number[];
}

export type Range = [from: number, to: number];

/** The changed lines are the parts of a hunk; what is around them need not be read. */
export function partsOf(rows: Row[], rules: ReadingRules): { costs: number[]; partAt: Int32Array } {
	const costs: number[] = [];
	const partAt = new Int32Array(rows.length).fill(-1);
	rows.forEach((r, i) => {
		if (r.kind === 'add' || r.kind === 'del') {
			partAt[i] = costs.length;
			costs.push(r.kind === 'add' ? rules.line : rules.removed);
		}
	});
	if (costs.length === 0) {
		// Nothing changed that could be shown: a look at any of it will do.
		return { costs: [0], partAt: partAt.fill(0) };
	}
	return { costs, partAt };
}

export function toRanges(numbers: Iterable<number>): Range[] {
	const out: Range[] = [];
	for (const n of numbers) {
		const last = out[out.length - 1];
		if (last && last[1] === n) {
			last[1]++;
		} else {
			out.push([n, n + 1]);
		}
	}
	return out;
}

/** `[[0, 24], [30, 31]]` is `1-24,31`: people count from one. */
export const showRanges = (ranges: Range[]): string => ranges.map(([a, b]) => b - a === 1 ? `${b}` : `${a + 1}-${b}`).join();

export function readRanges(text: string): Range[] {
	return text.split(',').map(s => /^(\d+)(?:-(\d+))?$/.exec(s)).flatMap(m => m ? [[Number(m[1]) - 1, Number(m[2] ?? m[1])] as Range] : []);
}

/**
 * What was read so far. The parts on the screen that were not read yet share
 * the time it stands: all of them are read when it stood as long as they take
 * together, within the floor and the ceiling. So a full screen needs longer
 * than a single line, several visits add up, and scrolling along at reading
 * speed counts.
 */
export class Reading {
	/** Per part: 0 when never seen, 1 when read. */
	private readonly progress = new Map<string, Float32Array>();

	constructor(private readonly rules: ReadingRules) { }

	private of(thing: Thing): Float32Array {
		let out = this.progress.get(thing.key);
		if (!out || out.length !== thing.costs.length) {
			const before = out;
			this.progress.set(thing.key, out = new Float32Array(thing.costs.length));
			// Restored, and until now of unknown length.
			before?.forEach((v, i) => { if (i < out!.length) { out![i] = v; } });
		}
		return out;
	}

	/** These parts were on the screen for so long. Returns the things of which more is read now. */
	spend(ms: number, screen: { thing: Thing; parts: number[] }[]): Set<Thing> {
		const unread = screen.map(({ thing, parts }) => {
			const progress = this.of(thing);
			return { thing, progress, parts: parts.filter(i => progress[i] < 1) };
		});
		const cost = unread.reduce((n, u) => n + u.parts.reduce((m, i) => m + u.thing.costs[i], 0), 0);
		const share = ms / Math.min(this.rules.ceiling, Math.max(this.rules.floor, cost));
		const more = new Set<Thing>();
		for (const { thing, progress, parts } of unread) {
			for (const i of parts) {
				progress[i] += share;
				if (progress[i] > 0.999) {
					progress[i] = 1;
					more.add(thing);
				}
			}
		}
		return more;
	}

	/** How many parts were read. */
	count(key: string): number {
		return this.progress.get(key)?.reduce((n, v) => n + (v === 1 ? 1 : 0), 0) ?? 0;
	}

	isRead(thing: Thing): boolean {
		return this.count(thing.key) === thing.costs.length;
	}

	/** What was read in part, to be kept: a long hunk need not be read in one sitting. */
	save(wanted: (key: string) => boolean): Record<string, string> {
		const out: Record<string, string> = {};
		for (const [key, progress] of this.progress) {
			const read = [...progress.keys()].filter(i => progress[i] === 1);
			if (read.length > 0 && wanted(key)) {
				out[key] = showRanges(toRanges(read));
			}
		}
		return out;
	}

	restore(saved: Record<string, string>): void {
		for (const [key, text] of Object.entries(saved)) {
			const ranges = readRanges(text);
			const progress = new Float32Array(Math.min(100000, Math.max(0, ...ranges.map(r => r[1]))));
			ranges.forEach(([a, b]) => progress.fill(1, a, b));
			this.progress.set(key, progress);
		}
	}
}
