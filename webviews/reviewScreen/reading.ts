/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import type { ReadingRules } from './host';
import type { Row } from './model';
import { readRanges, showRanges, toRanges } from '../../src/common/tourMarks';

export { type Range, readRanges, showRanges, toRanges } from '../../src/common/tourMarks';

/**
 * How long something must be on the screen to count as read, in milliseconds.
 *
 * These numbers tell looking from flying past; they do not show that anything
 * was understood. People read prose at about 240 words a minute, and a line of
 * code takes one to two seconds when read closely. Asking for that would leave
 * most boxes open for a practised reader. So each number is a quick look: four
 * to ten times as fast as close reading, and far slower than scrolling by.
 * They were set by the first recorded readings of 14 tours (December 2026):
 * with twice these times, and with every line asked for, 44 of 192 hunks on
 * which a reader had stayed for three seconds or more were left open.
 */
export const READING: ReadingRules = {
	// A new line: some thirty of them take the ceiling.
	line: 120,
	// A removed line is mostly compared with what replaced it.
	removed: 50,
	// 1200 words a minute: skimming.
	word: 50,
	// A plot or an example: one look at it.
	aside: 1500,
	// Even one changed line must be found and compared.
	floor: 1000,
	// A screen that stood this long was looked at, however full it is.
	ceiling: 4000,
	// Who stays on a third of a hunk and goes on to its end chose what to skip.
	enough: 1 / 3,
	// Many times what the fullest screen needs, and some thought. After that, nobody may be there.
	idle: 30000,
	// Pixels a second, thirty lines: at this speed code cannot be read.
	fast: 600,
};

/** Something with a mark that reading can set. */
export interface Thing {
	key: string;
	/** What each part of it (a changed line, a block of text) takes to read. */
	costs: number[];
	/** The parts that can be seen now: without those in folds. Absent: all of them. */
	shown?: () => number[];
}

/** The changed lines are the parts of a hunk, or of a piece of it (`only`); what is around them need not be read. */
export function partsOf(rows: Row[], rules: ReadingRules, only?: ReadonlySet<number>): { costs: number[]; partAt: Int32Array } {
	const costs: number[] = [];
	const partAt = new Int32Array(rows.length).fill(-1);
	rows.forEach((r, i) => {
		if ((r.kind === 'add' || r.kind === 'del') && (!only || only.has(i))) {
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
	/** What the reader came to the end of, at whatever speed. */
	private readonly ended = new Set<string>();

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

	/** The end of it is on the screen, or above it already. */
	end(thing: Thing): void {
		this.ended.add(thing.key);
	}

	/** How many parts were read. */
	count(key: string): number {
		return this.progress.get(key)?.reduce((n, v) => n + (v === 1 ? 1 : 0), 0) ?? 0;
	}

	/** Whether every part of it was read. */
	isWhole(thing: Thing): boolean {
		return this.count(thing.key) === thing.costs.length;
	}

	/**
	 * Whether the reader is done with it: they came to the end of what can be
	 * seen, and read enough of that. What is folded does not count: how many
	 * lines they saw stands beside the box.
	 */
	isRead(thing: Thing): boolean {
		const progress = this.progress.get(thing.key);
		if (!progress) {
			return false;
		}
		const shown = thing.shown?.() ?? thing.costs.map((_, i) => i);
		const read = shown.filter(i => progress[i] === 1).length;
		return this.isWhole(thing) || shown.length > 0 && read >= shown.length * this.rules.enough
			&& (read === shown.length || this.ended.has(thing.key));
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

	/** Add what was read before, or on another screen. */
	restore(saved: Record<string, string>): void {
		for (const [key, text] of Object.entries(saved)) {
			const ranges = readRanges(text);
			const before = this.progress.get(key);
			const progress = new Float32Array(Math.min(100000, Math.max(before?.length ?? 0, ...ranges.map(r => r[1]))));
			progress.set(before ?? []);
			ranges.forEach(([a, b]) => progress.fill(1, a, b));
			this.progress.set(key, progress);
		}
	}
}
