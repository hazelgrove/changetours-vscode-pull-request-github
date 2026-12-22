/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * What a reader marked in a tour, and how what two open screens did is put
 * together. Used by the review screen and by whatever stores its memory.
 */

export type Range = [from: number, to: number];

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

function uniteRanges(a: string, b: string): string {
	const out: Range[] = [];
	for (const [from, to] of [...readRanges(a), ...readRanges(b)].sort((x, y) => x[0] - y[0])) {
		const last = out[out.length - 1];
		if (last && from <= last[1]) {
			last[1] = Math.max(last[1], to);
		} else {
			out.push([from, to]);
		}
	}
	return showRanges(out);
}

/** `hand`: a click or a key. `reading`: it was in view long enough. */
export type MarkedBy = 'reading' | 'hand';

/** The part of a screen's memory that more than one screen may add to. */
export interface Marks {
	viewed: string[];
	by?: Record<string, MarkedBy>;
	cleared?: string[];
	read?: Record<string, string>;
}

/** What one screen did to the marks since it last said so. */
export interface MarkChanges {
	/** Marked viewed, and how. */
	viewed: Record<string, MarkedBy>;
	/** No longer viewed. */
	cleared: string[];
	/** Parts read of what is not marked yet. */
	read?: Record<string, string>;
}

export function isNothing(changes: MarkChanges): boolean {
	return Object.keys(changes.viewed).length === 0 && changes.cleared.length === 0 && !changes.read;
}

/**
 * The memory to store when a screen hands over `memory` and says what it
 * changed: its position and settings, with the marks that are stored already
 * and its changes to them. So another screen's marks stay.
 */
export function withChanges<M extends Marks>(memory: M, stored: Marks | undefined, changes: MarkChanges): M {
	if (!stored) {
		return memory;
	}
	const viewed = new Set(stored.viewed);
	const by = new Map(Object.entries(stored.by ?? {}));
	const cleared = new Set(stored.cleared);
	for (const [mark, how] of Object.entries(changes.viewed)) {
		viewed.add(mark);
		by.set(mark, how);
		cleared.delete(mark);
	}
	for (const mark of changes.cleared) {
		viewed.delete(mark);
		by.delete(mark);
		cleared.add(mark);
	}
	const read = new Map(Object.entries(stored.read ?? {}));
	for (const [key, ranges] of Object.entries(changes.read ?? {})) {
		read.set(key, uniteRanges(read.get(key) ?? '', ranges));
	}
	// Of what is viewed, nobody needs to know which part was read.
	viewed.forEach(mark => read.delete(mark));
	const out: M = { ...memory, viewed: [...viewed] };
	delete out.by;
	delete out.cleared;
	delete out.read;
	if (by.size > 0) {
		out.by = Object.fromEntries(by);
	}
	if (cleared.size > 0) {
		out.cleared = [...cleared];
	}
	if (read.size > 0) {
		out.read = Object.fromEntries(read);
	}
	return out;
}

/** VS Code stores a list of strings per tour. All that is not a mark goes into one more string. */
const MEMORY = 'review-screen:';

export function toKeys({ viewed, ...rest }: Marks): string[] {
	return [...viewed, MEMORY + JSON.stringify(rest)];
}

export function fromKeys(keys: string[]): Marks {
	const viewed = keys.filter(k => !k.startsWith(MEMORY));
	const rest = keys.find(k => k.startsWith(MEMORY));
	try {
		return { ...(rest ? JSON.parse(rest.slice(MEMORY.length)) : {}), viewed };
	} catch {
		return { viewed };
	}
}
