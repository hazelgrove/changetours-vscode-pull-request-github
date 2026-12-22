/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Side } from './host';
import { type Change, type Review, type Row, rowsFor } from './model';

/**
 * Where lines of code are after the tour or the pull request changed. A
 * comment somebody is writing goes along with its lines. Rather no answer
 * than a wrong one: whoever gets none asks the reader.
 */

/** Some lines shown in a hunk, by the numbers they have there. */
export interface Spot { change: Change; side: Side; startLine: number; endLine: number }

type Lines = ReadonlyMap<number, string>;

/** So many lines in a row that are the same are no accident. */
const ENOUGH = 3;

const numberOf = (row: Row, side: Side) => side === 'new' ? row.new : row.old;

function ownLines(change: Change, side: Side, out = new Map<number, string>()): Map<number, string> {
	for (const row of rowsFor(change.hunk)) {
		const n = numberOf(row, side);
		if (n !== undefined) {
			out.set(n, row.text);
		}
	}
	return out;
}

const all = (review: Review) => [...review.changes, ...review.files.flatMap(f => f.changes)];

/** What is known of the file a hunk is in. The numbers of a hunk the pull request no longer has are its own. */
function linesAround(review: Review, change: Change, side: Side): Lines {
	const out = new Map<number, string>();
	if (!change.stale) {
		all(review).filter(c => !c.stale && c.hunk.file === change.hunk.file).forEach(c => ownLines(c, side, out));
	}
	return ownLines(change, side, out);
}

/** The number of each line that is there once; 0 for the others. */
function once(lines: Lines): Map<string, number> {
	const out = new Map<string, number>();
	lines.forEach((text, n) => out.set(text, out.has(text) || text.trim() === '' ? 0 : n));
	return out;
}

/**
 * How far lines `first` to `last` moved, all of them alike. A line is found by
 * a text that is there once before and once after: its own, or that of a line
 * from which only equal lines lead to it. `run` is how many equal lines in a
 * row say so.
 */
function shiftOf(was: Lines, now: Lines, first: number, last: number): { by: number; run: number } | undefined {
	const before = once(was);
	const after = once(now);
	let by: number | undefined;
	for (let n = first; n <= last; n++) {
		const found = new Set<number>();
		for (const step of [1, -1]) {
			for (let k = n; was.has(k); k += step) {
				const at = before.get(was.get(k)!) && after.get(was.get(k)!);
				if (at) {
					let same = true;
					for (let i = k; same && i !== n; i -= step) {
						same = was.get(i) === now.get(i + at - k);
					}
					if (same && was.get(n) === now.get(n + at - k)) {
						found.add(at - k);
					}
					break;
				}
			}
		}
		const [shift] = found;
		if (found.size !== 1 || by !== undefined && shift !== by) {
			return undefined;
		}
		by = shift;
	}
	if (by === undefined) {
		return undefined;
	}
	let from = first;
	let to = last;
	while (was.has(from - 1) && was.get(from - 1) === now.get(from - 1 + by)) {
		from--;
	}
	while (was.has(to + 1) && was.get(to + 1) === now.get(to + 1 + by)) {
		to++;
	}
	let run = 0;
	for (let n = from; n <= to; n++) {
		run += was.get(n)!.trim() === '' ? 0 : 1;
	}
	return { by, run };
}

/** Whether at least half of a hunk's lines are in the other one. */
function alike(a: Change, b: Change, side: Side): boolean {
	const texts = [...ownLines(a, side).values()].filter(t => t.trim() !== '');
	const others = new Set(ownLines(b, side).values());
	return texts.filter(t => others.has(t)).length * 2 >= texts.length;
}

const has = (change: Change, side: Side, line: number) => rowsFor(change.hunk).some(r => numberOf(r, side) === line);

/** The same edit, wherever it moved. When it is there several times, the first stays the first. */
function sameEdit(spot: Spot, was: Review, change: Change, now: Review): Spot | undefined {
	const starts = (review: Review, of: Change) => [...new Set(all(review).filter(c => c.edit === of.edit && c.stale === of.stale).map(c => c.hunk.startLine))].sort((a, b) => a - b);
	const before = starts(was, spot.change);
	const after = starts(now, change);
	if (change.edit !== spot.change.edit || before.length !== after.length || before.indexOf(spot.change.hunk.startLine) !== after.indexOf(change.hunk.startLine)) {
		return undefined;
	}
	const old = rowsFor(spot.change.hunk);
	const rows = rowsFor(change.hunk);
	const edited = (list: Row[]) => list.filter(r => r.kind === 'add' || r.kind === 'del');
	const whole = old.length === rows.length && old.every((r, i) => r.kind === rows[i].kind && r.text === rows[i].text);
	// What is around the edit may be different now, the edit itself is not.
	const [from, to] = whole ? [old, rows] : [edited(old), edited(rows)];
	const lineNow = (line: number) => {
		const i = from.findIndex(r => numberOf(r, spot.side) === line);
		return i === -1 ? undefined : numberOf(to[i], spot.side);
	};
	const startLine = lineNow(spot.startLine);
	const endLine = lineNow(spot.endLine);
	for (let n = spot.startLine; n <= spot.endLine; n++) {
		if (startLine === undefined || endLine === undefined || lineNow(n) !== startLine + n - spot.startLine) {
			return undefined;
		}
	}
	return { change, side: spot.side, startLine: startLine!, endLine: endLine! };
}

/** The hunks a comment could be in now, the likeliest first. */
function candidates(change: Change, now: Change[]): Change[] {
	const likely = (c: Change) => (c.edit === change.edit ? 4 : 0) + (c.passage && c.passage.id === change.passage?.id ? 2 : 0) + (c.stale ? 0 : 1);
	return now.filter(c => c.hunk.file === change.hunk.file || c.edit === change.edit || c.hunk.previousFile === change.hunk.file)
		.sort((a, b) => likely(b) - likely(a) || Math.abs(a.hunk.startLine - change.hunk.startLine) - Math.abs(b.hunk.startLine - change.hunk.startLine));
}

/** The hunk to ask in, when a line is not found: the one it was in, or what is there instead. */
export function hunkInstead(change: Change, now: Change[]): Change | undefined {
	return candidates(change, now)[0];
}

/** The same lines of code after an update, or undefined when one of them is gone, changed, or could be another. */
export function follow(spot: Spot, was: Review, now: Review): Spot | undefined {
	const after = spot.change.passage ? now.changes : now.files.flatMap(f => f.changes);
	const old = linesAround(was, spot.change, spot.side);
	for (const change of candidates(spot.change, after)) {
		let found = sameEdit(spot, was, change, now);
		if (!found) {
			const lines = linesAround(now, change, spot.side);
			const shift = shiftOf(old, lines, spot.startLine, spot.endLine);
			if (shift && has(change, spot.side, spot.endLine + shift.by) && (shift.run >= ENOUGH || alike(spot.change, change, spot.side))) {
				found = { change, side: spot.side, startLine: spot.startLine + shift.by, endLine: spot.endLine + shift.by };
			} else if (change.hunk.startLine === spot.change.hunk.startLine && change.stale === spot.change.stale && old.size === lines.size && [...old].every(([n, text]) => lines.get(n) === text)) {
				// Nothing we know of the file is different, so lines beyond the hunk stay, too.
				found = { ...spot, change };
			}
		}
		if (found && currentLines(now, found)) {
			return found;
		}
	}
	return undefined;
}

/**
 * The numbers these lines have in the pull request as it is now. A hunk that
 * changed since the tour was written shows older ones. Undefined when the pull
 * request does not have the lines, or not in its changes.
 */
export function currentLines(review: Review, { change, side, startLine, endLine }: Spot): { startLine: number; endLine: number } | undefined {
	if (!change.stale) {
		return { startLine, endLine };
	}
	const present = review.files.flatMap(f => f.changes).filter(c => !c.stale && c.hunk.file === change.hunk.file);
	const lines = new Map<number, string>();
	present.forEach(c => ownLines(c, side, lines));
	const shift = shiftOf(ownLines(change, side), lines, startLine, endLine);
	const hunk = shift && present.find(c => has(c, side, endLine + shift.by));
	return hunk && (shift!.run >= ENOUGH || alike(change, hunk, side)) ? { startLine: startLine + shift!.by, endLine: endLine + shift!.by } : undefined;
}
