/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { PullRequestFile, ReviewData, ReviewNote, ReviewThread, SavedPosition, Side } from './host';
import { type Block, blockText, type CodeBlock, firstSentence, type Inline, inlineText, parseBlocks, type TableBlock } from './markdown';
import {
	type CodeTourDocument,
	editContentFingerprint,
	type ExcludedHunkMarker,
	type HighlightRange,
	type HunkReference,
	isExcluded,
	isGlob,
	matchesGlob,
	parseCodeTourMarkdown,
	type TourGroupNode,
	type TourNode,
	type TourTextNode,
} from '../../src/github/codeTourMarkdown';

/**
 * A tour as the review screen reads it: sections, and in them passages. A
 * passage is some prose with everything it is about: the hunks that follow it
 * in the file, and its examples, plots and tables. The reading position is
 * always one passage and, in it, at most one change.
 */

export interface Row {
	kind: 'add' | 'del' | 'same' | 'gap';
	old?: number;
	new?: number;
	text: string;
	/** Part that differs from the paired line, for a changed line. */
	mark?: [number, number];
}

export interface Change {
	/** Unique in the view it is shown in. */
	id: string;
	hunk: HunkReference;
	/** Position among the tour's changes; -1 for a hunk that is not in the tour. */
	index: number;
	/** Where in the tour this is; undefined in All changes. */
	passage?: Passage;
	/** Marks that say this was viewed; all must be set. */
	marks: string[];
	/** Identity of the edit, whatever is highlighted and wherever it moved. */
	edit: string;
	/** Row numbers the tour points at. Empty: the whole hunk. */
	focus: ReadonlySet<number>;
	added: number;
	removed: number;
	isTest: boolean;
	/** The pull request no longer has this edit. */
	stale: boolean;
	/** In All changes: where the tour talks about it. */
	places: Change[];
	/** In All changes: why the tour leaves it out. */
	leftOut?: { reason?: string };
}

export interface Aside { block: Block & (CodeBlock | TableBlock); id: string }

export interface FileDescription {
	paths: string[];
	group: boolean;
	files: FileEntry[];
	body: Block[];
}

export interface Passage {
	description?: FileDescription;
	index: number;
	id: string;
	section?: Section;
	prose: Block[];
	/** Shown on the side of the code. */
	asides: Aside[];
	changes: Change[];
	/** Lines of the tour file the prose came from, for comments on it. */
	source?: { startLine: number; endLine: number };
	/** Mark for a passage without changes. */
	mark: string;
}

export interface Section {
	fileSection: boolean;
	index: number;
	id: string;
	title: Inline[];
	titleText: string;
	/** 0 for a top section. */
	depth: number;
	parent?: Section;
	children: Section[];
	/** Own passages, not those of subsections. */
	passages: Passage[];
	folded: boolean;
}

/** `order` has both; only a section has a title. */
export function isSection(x: Section | Passage): x is Section {
	return (x as Section).title !== undefined;
}

/** A line of one side of a file. */
export interface SideLine { side: Side; line: number }

export interface FileEntry {
	/** A deferred patch is split only on demand. */
	load?: () => void;
	patch?: string;
	described?: Passage;
	changedSince?: boolean;
	current?: Change[];
	file: string;
	previousFile?: string;
	changes: Change[];
	added: number;
	removed: number;
	/** Whole-file reason, when the pull request's files are not known. */
	leftOut?: { reason?: string };
}

export interface LeftOut {
	marker: ExcludedHunkMarker;
	/** Hunks it covers, when the pull request's files are known. */
	count?: number;
	files: string[];
}

export interface Review {
	doc: CodeTourDocument;
	/** Set when the text is not a tour. */
	error?: string;
	sections: Section[];
	passages: Passage[];
	/** Sections and passages as they stand in the file. */
	order: (Section | Passage)[];
	changes: Change[];
	files: FileEntry[];
	leftOut: LeftOut[];
	/** Hunks of the pull request that are neither in the tour nor left out. */
	missing: Change[];
	stale: Change[];
	/** Described files with new edits, in reading order. */
	changedSince: FileEntry[];
	/** The shortest name that tells a file from the others: its own, or with folders. */
	names: Map<string, string>;
}

// ---------------------------------------------------------------- hunks

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const rowsOf = new WeakMap<HunkReference, Row[]>();

export function parseRows(patch: string): Row[] {
	const rows: Row[] = [];
	let o = 0;
	let n = 0;
	let first = true;
	for (const raw of patch.split('\n')) {
		const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
		const m = HEADER.exec(line);
		if (m) {
			o = parseInt(m[1], 10);
			n = parseInt(m[3], 10);
			if (!first) {
				rows.push({ kind: 'gap', text: '' });
			}
			first = false;
		} else if (line[0] === '+') {
			rows.push({ kind: 'add', new: n++, text: line.slice(1) });
		} else if (line[0] === '-') {
			rows.push({ kind: 'del', old: o++, text: line.slice(1) });
		} else if (line[0] !== '\\') {
			rows.push({ kind: 'same', old: o++, new: n++, text: line.slice(1) });
		}
	}
	markWords(rows);
	return rows;
}

/** Where as many lines were removed as added, pair them up and mark what differs. */
function markWords(rows: Row[]): void {
	for (let i = 0; i < rows.length; i++) {
		if (rows[i].kind !== 'del') {
			continue;
		}
		let a = i;
		while (rows[a]?.kind === 'del') {
			a++;
		}
		let end = a;
		while (rows[end]?.kind === 'add') {
			end++;
		}
		if (end - a === a - i) {
			for (let k = 0; k < a - i; k++) {
				const x = rows[i + k];
				const y = rows[a + k];
				const max = Math.min(x.text.length, y.text.length);
				let p = 0;
				while (p < max && x.text[p] === y.text[p]) {
					p++;
				}
				let s = 0;
				while (s < max - p && x.text[x.text.length - 1 - s] === y.text[y.text.length - 1 - s]) {
					s++;
				}
				// Whole words, and only when enough stays the same to be the same line.
				while (p > 0 && /\w/.test(x.text[p - 1]) && /\w/.test((x.text[p] ?? '') + (y.text[p] ?? ''))) {
					p--;
				}
				while (s > 0 && /\w/.test(x.text[x.text.length - s])) {
					s--;
				}
				const same = x.text.slice(0, p).trim().length + (s ? x.text.slice(-s).trim().length : 0);
				if (same * 2 >= Math.max(x.text.trim().length, y.text.trim().length)) {
					x.mark = [p, x.text.length - s];
					y.mark = [p, y.text.length - s];
				}
			}
		}
		i = Math.max(end - 1, i);
	}
}

export function rowsFor(hunk: HunkReference): Row[] {
	let rows = rowsOf.get(hunk);
	if (!rows) {
		rows = parseRows(hunk.patch ?? '');
		rowsOf.set(hunk, rows);
	}
	return rows;
}

export function focusRows(rows: Row[], highlights: HighlightRange[] | undefined): Set<number> {
	const out = new Set<number>();
	if (highlights) {
		rows.forEach((r, i) => {
			if (highlights.some(h => {
				const line = h.side === 'new' ? r.new : r.old;
				return line !== undefined && line >= h.start && line <= h.end;
			})) {
				out.add(i);
			}
		});
	}
	return out;
}

// 64-bit FNV-1a in four 16-bit limbs: the hash of `editContentFingerprint`
// without BigInt, for small strings we compare only with ourselves.
function hash(s: string): string {
	let a = 0x2325;
	let b = 0x8422;
	let c = 0x9ce4;
	let d = 0xcbf2;
	for (let i = 0; i < s.length; i++) {
		a ^= s.charCodeAt(i);
		const a1 = a * 0x1b3;
		const b1 = b * 0x1b3 + (a1 >>> 16);
		const c1 = c * 0x1b3 + a * 0x100 + (b1 >>> 16);
		d = d * 0x1b3 + b * 0x100 + (c1 >>> 16) & 0xffff;
		a = a1 & 0xffff;
		b = b1 & 0xffff;
		c = c1 & 0xffff;
	}
	return [d, c, b, a].map(x => x.toString(16).padStart(4, '0')).join('');
}

/** Identity of an edit that survives being moved by other edits. */
export function editKey(hunk: HunkReference): string {
	return `${hunk.file}|${editContentFingerprint(hunk.patch) ?? `${hunk.startLine}-${hunk.endLine}`}`;
}

/**
 * The mark of one place in the tour. The same hunk with other lines
 * highlighted is another thing to read, so it has another mark. What is
 * highlighted is identified by its text, not its line numbers.
 */
function placeMark(edit: string, rows: Row[], focus: ReadonlySet<number>): string {
	return focus.size === 0 ? edit : `${edit}|${hash([...focus].map(i => rows[i].kind + rows[i].text).join('\n'))}`;
}

const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|e2e)(\/|$)|(^|\/)test_|[._-](test|tests|spec)\.\w+$|_test\.\w+$|Tests?\.\w+$/i;

export function isTestFile(file: string): boolean {
	return TEST_PATH.test(file);
}

export function splitPatch(patch: string): string[] {
	const out: string[][] = [];
	for (const line of patch.split('\n')) {
		if (HEADER.test(line)) {
			out.push([line]);
		} else {
			out[out.length - 1]?.push(line);
		}
	}
	return out.map(l => l.join('\n').replace(/\n+$/, ''));
}

function newRange(patch: string): { startLine: number; endLine: number } {
	const m = HEADER.exec(patch)!;
	const start = parseInt(m[3], 10);
	return { startLine: start, endLine: start + Math.max(m[4] === undefined ? 1 : parseInt(m[4], 10), 1) - 1 };
}

// ---------------------------------------------------------------- folding

export type Segment = { fold: boolean; from: number; to: number };

const AROUND = 3;
/** Not worth a fold: the line that says so would take the place of the code. */
const SMALLEST_FOLD = 4;
/** A hunk nothing is said about in particular: up to so many rows are simply shown, */
const PLAIN_LIMIT = 60;
/** of a longer one, its beginning, or the first new lines. */
const PLAIN_HEAD = 24;

/**
 * Which rows to show: those the tour points at with a little around them,
 * those with comments, and those the reviewer opened. Everything else is
 * folded. `to` is exclusive.
 */
export function segments(rows: Row[], focus: ReadonlySet<number>, keep: Iterable<number>, opened: ReadonlySet<number>): Segment[] {
	const show = new Uint8Array(rows.length);
	if (focus.size > 0) {
		const around = isPieceOf(rows, focus) ? 0 : AROUND;
		for (const i of focus) {
			show.fill(1, Math.max(0, i - around), i + around + 1);
		}
	} else if (rows.length <= PLAIN_LIMIT) {
		show.fill(1);
	} else {
		// What is new matters more than what went: where the beginning has only removed lines, show the first new ones.
		const added = rows.findIndex(r => r.kind === 'add');
		const from = added < PLAIN_HEAD ? 0 : added - AROUND;
		show.fill(1, from, from + PLAIN_HEAD);
	}
	for (const i of keep) {
		show.fill(1, Math.max(0, i - 1), i + 2);
	}
	const out: Segment[] = [];
	for (let i = 0; i < rows.length;) {
		let j = i;
		while (j < rows.length && show[j] === show[i]) {
			j++;
		}
		// A fold is known by its first row, which does not depend on what else is open.
		const edge = i === 0 || j === rows.length;
		const fold = !show[i] && (j - i >= SMALLEST_FOLD || edge && isPieceOf(rows, focus)) && !opened.has(i);
		const last = out[out.length - 1];
		if (last && !last.fold && !fold) {
			last.to = j;
		} else {
			out.push({ fold, from: i, to: j });
		}
		i = j;
	}
	return out;
}

/**
 * Of a long hunk, such as a new file, the tour may point at a part. That part
 * is shown as a piece of its own, without what is around it.
 */
function isPieceOf(rows: Row[], focus: ReadonlySet<number>): boolean {
	return focus.size > 0 && rows.length > PLAIN_LIMIT;
}

export function isPiece(c: Change): boolean {
	return isPieceOf(rowsFor(c.hunk), c.focus);
}

/** How many changed lines there are to read: of a piece, those in it. */
export function linesToRead(c: Change): number {
	return isPiece(c) ? rowsFor(c.hunk).filter((r, i) => c.focus.has(i) && (r.kind === 'add' || r.kind === 'del')).length : c.added + c.removed;
}

const DEFINES = /^\s*(?:export |pub |async |static )*(?:let|and|type|module|val|external|exception|def|fn|func|function|class|interface|struct|enum|trait|const)\b(?: rec\b| type\b| nonrec\b)*\s+([A-Za-z_][\w'$]*)/;

/** A definition of a file or a module, not a name within a function. */
const MOST_INDENT = 2;
const indentOf = (text: string) => text.search(/\S|$/);

/** The stretches of a piece: its lines, and the first thing each defines. */
export function stretches(c: Change): { from: number; to: number; defines?: string }[] {
	const rows = rowsFor(c.hunk);
	const out: { from: number; to: number; defines?: string }[] = [];
	let last = -2;
	for (const i of [...c.focus].sort((a, b) => a - b)) {
		const line = rows[i].new ?? rows[i].old ?? 0;
		if (i !== last + 1) {
			out.push({ from: line, to: line });
		}
		const now = out[out.length - 1];
		now.to = Math.max(now.to, line);
		if (indentOf(rows[i].text) <= MOST_INDENT) {
			now.defines ??= DEFINES.exec(rows[i].text)?.[1];
		}
		last = i;
	}
	return out;
}

/** Row `line` of `side`, or -1. */
export function rowAt(rows: Row[], side: Side, line: number): number {
	return rows.findIndex(r => (side === 'new' ? r.new : r.old) === line);
}

// ---------------------------------------------------------------- building

const LONG_TEXT = 1200;

export function buildReview(data: ReviewData): Review {
	let doc: CodeTourDocument;
	let error: string | undefined;
	try {
		doc = typeof data.tour === 'string' ? parseCodeTourMarkdown(data.tour) : data.tour;
	} catch (e) {
		doc = { title: 'This tour cannot be read', children: [], exclusions: [] };
		error = e instanceof Error ? e.message : String(e);
	}
	const review: Review = { doc, error, sections: [], passages: [], order: [], changes: [], files: [], leftOut: [], missing: [], stale: [], changedSince: [], names: new Map() };
	const names = new Set<string>();
	const collect = (nodes: TourNode[]) => {
		for (const n of nodes) {
			if (n.type === 'hunk') {
				names.add(n.hunk.file);
				if (n.hunk.previousFile) {
					names.add(n.hunk.previousFile);
				}
			} else if (n.type !== 'text') {
				collect(n.children);
			}
		}
	};
	collect(doc.children);
	const now = indexPullRequest(data.pullRequest?.files.filter(f => names.has(f.file) || f.previousFile && names.has(f.previousFile)));
	const ids = new Map<string, number>();
	const unique = (id: string) => {
		const n = ids.get(id) ?? 0;
		ids.set(id, n + 1);
		return n === 0 ? id : `${id}~${n + 1}`;
	};

	const addPassage = (section: Section | undefined, blocks: Block[], node: TourTextNode | undefined): Passage => {
		const prose = blocks.filter(b => !isAside(b));
		const text = blocks.map(blockText).join('\n');
		const id = unique(`p-${hash(text)}`);
		const first = node?.sourceStartLine;
		const passage: Passage = {
			index: review.passages.length, id, section, prose, changes: [], mark: `text|${hash(text)}`,
			asides: blocks.filter(isAside).map((block, i) => ({ block, id: `${id}-${i}` })),
			source: first !== undefined && blocks.length > 0 ? { startLine: first + blocks[0].line, endLine: first + blocks[blocks.length - 1].endLine } : undefined,
		};
		review.passages.push(passage);
		review.order.push(passage);
		section?.passages.push(passage);
		return passage;
	};

	const addChange = (passage: Passage, hunk: HunkReference) => {
		const change = makeChange(hunk, now, data.pullRequest?.headSha);
		change.index = review.changes.length;
		change.id = `c${change.index}`;
		change.passage = passage;
		passage.changes.push(change);
		review.changes.push(change);
	};

	const walk = (nodes: TourNode[], section: Section | undefined) => {
		let passage: Passage | undefined;
		nodes.forEach((node, at) => {
			if (node.type === 'hunk') {
				passage ??= addPassage(section, [], undefined);
				addChange(passage, node.hunk);
			} else if (node.type === 'text') {
				const withCode = nodes[at + 1]?.type === 'hunk';
				const parts = splitText(parseBlocks(node.content), withCode);
				passage = undefined;
				for (const part of parts) {
					if (!section?.fileSection) {
						passage = addPassage(section, part, node);
						continue;
					}
					for (const block of part) {
						if (block.t !== 'list') {
							passage = addPassage(section, [block], node);
							continue;
						}
						for (const item of block.items) {
							const blocks = item.blocks;
							const description = describe(blocks);
							passage = addPassage(section, [{ ...block, items: [item], line: blocks[0]?.line ?? block.line, endLine: blocks[blocks.length - 1]?.endLine ?? block.endLine }], node);
							passage.description = description;
						}
					}
				}
			} else {
				passage = undefined;
				walk(node.children, addSection(node, section));
			}
		});
	};
	const addSection = (node: TourGroupNode, parent: Section | undefined): Section => {
		const heading = node.title.replace(/\s*<!--\s*changetour:files\s*-->$/, '');
		const para = parseBlocks(heading)[0];
		const title = para?.t === 'para' ? para.kids : [{ t: 'text' as const, text: heading }];
		const section: Section = {
			fileSection: !!data.pullRequest && (heading !== node.title || !!parent?.fileSection),
			index: review.sections.length, id: unique(`s-${hash(node.title.trim())}`), title, titleText: inlineText(title),
			depth: parent ? parent.depth + 1 : 0, parent, children: [], passages: [], folded: !!node.defaultCollapsed,
		};
		review.sections.push(section);
		review.order.push(section);
		parent?.children.push(section);
		return section;
	};
	walk(doc.children, undefined);

	review.stale = review.changes.filter(c => c.stale);
	buildFiles(review, data.pullRequest, names);
	review.names = shortNames([...review.files.map(f => f.file), ...review.changes.map(c => c.hunk.file)]);
	return review;
}

function isAside(b: Block): b is Block & (CodeBlock | TableBlock) {
	return b.t === 'code' || b.t === 'table';
}

/**
 * Cut the text between two pieces of code into passages. A paragraph keeps
 * the lists and examples that follow it. What stands before hunks is about
 * them together, unless it is long; then only its end stands beside them.
 */
export function splitText(blocks: Block[], withCode: boolean): Block[][] {
	const steps: Block[][] = [];
	for (const b of blocks) {
		const last = steps[steps.length - 1];
		if (b.t === 'rule') {
			continue;
		}
		if (!last || b.t === 'para' && !(last.length === 1 && last[0].t === 'heading') || b.t === 'heading') {
			steps.push([b]);
		} else {
			last.push(b);
		}
	}
	if (!withCode) {
		return steps;
	}
	let from = steps.length - 1;
	let length = from >= 0 ? textLength(steps[from]) : 0;
	while (from > 0 && !steps[from - 1].some(isAside)) {
		length += textLength(steps[from - 1]);
		if (length > LONG_TEXT) {
			break;
		}
		from--;
	}
	return from < 0 ? [] : [...steps.slice(0, from), steps.slice(from).flat()];
}

function textLength(blocks: Block[]): number {
	return blocks.reduce((n, b) => n + (isAside(b) ? 0 : blockText(b).length), 0);
}

interface PullRequestIndex {
	/** Edits per file, also under the previous path. */
	edits: Map<string, Set<string>>;
	/** Files whose diff we were not given (binary, too large). */
	unknown: Set<string>;
}

function indexPullRequest(files: PullRequestFile[] | undefined): PullRequestIndex | undefined {
	if (!files) {
		return undefined;
	}
	const out: PullRequestIndex = { edits: new Map(), unknown: new Set() };
	for (const f of files) {
		const edits = new Set(f.patch ? splitPatch(f.patch).map(p => editContentFingerprint(p) ?? '') : []);
		for (const name of f.previousFile ? [f.file, f.previousFile] : [f.file]) {
			out.edits.set(name, edits);
			if (!f.patch) {
				out.unknown.add(name);
			}
		}
	}
	return out;
}

function makeChange(hunk: HunkReference, now: PullRequestIndex | undefined, head: string | undefined): Change {
	const rows = rowsFor(hunk);
	const focus = focusRows(rows, hunk.highlights);
	const edit = editKey(hunk);
	const print = editContentFingerprint(hunk.patch);
	const file = now && (now.edits.has(hunk.file) ? hunk.file : hunk.previousFile ?? hunk.file);
	const stale = !!now && !!print && !hunk.pinned && !now.unknown.has(file!) && !now.edits.get(file!)?.has(print);
	const mark = placeMark(edit, rows, focus);
	return {
		id: '', hunk, index: -1, edit, focus, stale, places: [], isTest: isTestFile(hunk.file),
		// Viewed before the change moved on is not viewed now.
		marks: [stale ? `${mark}@${head ?? '?'}` : mark],
		added: rows.reduce((n, r) => n + (r.kind === 'add' ? 1 : 0), 0),
		removed: rows.reduce((n, r) => n + (r.kind === 'del' ? 1 : 0), 0),
	};
}

function describe(blocks: Block[]): FileDescription | undefined {
	const [first, ...rest] = blocks;
	if (first?.t !== 'para' || first.kids[0]?.t !== 'code') {
		return;
	}
	const paths = [first.kids[0].text];
	let i = 1;
	while (i < first.kids.length) {
		const separator = first.kids[i];
		const next = first.kids[i + 1];
		if (separator.t !== 'text' || !/^\s*,\s*$/.test(separator.text) || next?.t !== 'code') {
			break;
		}
		paths.push(next.text);
		i += 2;
	}
	const kids = first.kids.slice(i);
	const [lead] = kids;
	if (lead?.t === 'text') {
		kids[0] = { ...lead, text: lead.text.replace(/^\s*:?\s*/, '') };
	}
	return { paths, group: paths.length > 1 || paths.some(isGlob), files: [], body: [{ ...first, kids }, ...rest] };
}

function buildFiles(review: Review, request: ReviewData['pullRequest'], names: Set<string>): void {
	const files = request?.files;
	const changedSince = new Set(request?.changedSince);
	const exclusions = review.doc.exclusions ?? [];
	const byEdit = new Map<string, Change[]>();
	for (const c of review.changes) {
		byEdit.set(c.edit, [...byEdit.get(c.edit) ?? [], c]);
	}
	const entries = new Map<string, FileEntry>();
	const entry = (file: string, previousFile?: string) => {
		let e = entries.get(file);
		if (!e) {
			entries.set(file, e = { file, previousFile, changes: [], added: 0, removed: 0 });
		}
		return e;
	};
	for (const f of files ?? []) {
		entry(f.file, f.previousFile).patch = f.patch;
	}
	for (const p of review.passages) {
		const d = p.description;
		if (d) {
			const matches = new Set<FileEntry>();
			for (const path of d.paths) {
				if (isGlob(path)) {
					for (const e of entries.values()) {
						if (matchesGlob(path, e.file)) {
							matches.add(e);
						}
					}
				} else if (entries.has(path)) {
					matches.add(entries.get(path)!);
				}
			}
			d.files = [...matches];
			for (const e of matches) {
				e.described ??= p;
				if (!e.changedSince && changedSince.has(e.file)) {
					e.changedSince = true;
					review.changedSince.push(e);
				}
			}
		}
	}
	const seen = new Set<string>();
	let serial = 0;
	const add = (hunk: HunkReference, places: Change[], countLines: boolean): Change => {
		const change = makeChange({ ...hunk, highlights: undefined }, undefined, undefined);
		change.places = places;
		change.stale = places.some(p => p.stale);
		if (places.length > 0) {
			change.marks = [...new Set(places.flatMap(p => p.marks))];
		}
		const e = entry(hunk.file, hunk.previousFile);
		change.id = `f${serial++}`;
		e.changes.push(change);
		if (countLines) {
			e.added += change.added;
			e.removed += change.removed;
		}
		return change;
	};

	/** The hunks of the pull request that make an edit of the tour. */
	const current = new Map<string, HunkReference[]>();
	const covered = new Map<ExcludedHunkMarker, { count: number; files: Set<string> }>();
	const load = (f: PullRequestFile, e: FileEntry) => {
		e.load = undefined;
		e.added = e.removed = 0;
		e.current = [];
		for (const patch of f.patch ? splitPatch(f.patch) : []) {
			const hunk: HunkReference = { file: f.file, previousFile: f.previousFile, patch, ...newRange(patch) };
			const print = editContentFingerprint(patch);
			const edit = editKey(hunk);
			const places = byEdit.get(edit) ?? (f.previousFile ? byEdit.get(editKey({ ...hunk, file: f.previousFile })) : undefined) ?? [];
			places.forEach(p => seen.add(p.edit));
			const change = add(hunk, places, true);
			e.current.push(change);
			if (places.length > 0) {
				current.set(places[0].edit, [...current.get(places[0].edit) ?? [], hunk]);
			}
			const marker = exclusions.find(e => isExcluded([e], f.file, hunk.startLine, hunk.endLine, print));
			if (marker) {
				const c = covered.get(marker) ?? { count: 0, files: new Set<string>() };
				covered.set(marker, c);
				c.count++;
				c.files.add(f.file);
			}
			if (places.length === 0) {
				if (marker && !e.changedSince) {
					change.leftOut = { reason: marker.reason };
				} else if (!e.described || e.changedSince) {
					review.missing.push(change);
				}
			}
		}
	};
	for (const f of files ?? []) {
		const e = entries.get(f.file)!;
		if (e.described && !e.changedSince && f.patch && !names.has(f.file) && !(f.previousFile && names.has(f.previousFile))) {
			// Only count line prefixes. No rows, hunks or fingerprints until opened.
			for (const m of f.patch.matchAll(/^[+-]/gm)) {
				if (m[0] === '+') {
					e.added++;
				} else {
					e.removed++;
				}
			}
			e.load = () => load(f, e);
		} else {
			load(f, e);
		}
	}
	for (const [edit, now] of current) {
		moveToNow(byEdit.get(edit)!, now);
	}
	for (const [edit, places] of byEdit) {
		if (!seen.has(edit)) {
			// All changes keeps outdated tour hunks for reference. Only the current patch contributes to totals.
			add(places[0].hunk, places, !files);
		}
	}
	for (const e of entries.values()) {
		e.changes.sort((a, b) => a.hunk.startLine - b.hunk.startLine);
		if (e.changes.length === 0) {
			const marker = exclusions.find(m => m.startLine === undefined && (isGlob(m.file) ? matchesGlob(m.file, e.file) : m.file === e.file));
			e.leftOut = marker && { reason: marker.reason };
		}
	}
	review.files = [...entries.values()].sort((a, b) => comparePaths(a.file, b.file));
	review.leftOut = exclusions.map(marker => ({
		marker, count: files ? covered.get(marker)?.count ?? 0 : undefined,
		files: files ? [...covered.get(marker)?.files ?? []] : [],
	}));
}

/**
 * Lines above a hunk that came or went move it without changing it. Show such
 * a hunk as the pull request has it now: its line numbers are then right for
 * comments, findings, opening the file and the lines around it.
 */
function moveToNow(places: Change[], now: HunkReference[]): void {
	const starts = [...new Set(places.map(p => p.hunk.startLine))].sort((a, b) => a - b);
	if (starts.length !== now.length) {
		// The same edit several times in a file, and no telling which is which.
		return;
	}
	for (const p of places) {
		const to = now[starts.indexOf(p.hunk.startLine)];
		if (to.patch === p.hunk.patch) {
			continue;
		}
		const before = rowsFor(p.hunk);
		const hunk = { ...p.hunk, highlights: undefined, file: to.file, previousFile: to.previousFile, patch: to.patch, startLine: to.startLine, endLine: to.endLine };
		const after = rowsFor(hunk);
		// The changed lines are the same; what is around them may be more or less.
		const edits = (rows: Row[]) => rows.flatMap((r, i) => r.kind === 'add' || r.kind === 'del' ? [i] : []);
		const [a, b] = [edits(before), edits(after)];
		const focus = new Set<number>();
		for (const i of p.focus) {
			const k = Math.max(0, a.filter(x => x <= i).length - 1);
			const j = b[k] + i - a[k];
			if (after[j]?.kind === before[i].kind && after[j].text === before[i].text) {
				focus.add(j);
			}
		}
		if (a.length === b.length && (focus.size > 0 || p.focus.size === 0)) {
			p.hunk = hunk;
			p.focus = focus;
		}
	}
}

function shortNames(files: string[]): Map<string, string> {
	const out = new Map<string, string>();
	let left = [...new Set(files)];
	for (let depth = 1; left.length > 0; depth++) {
		const by = new Map<string, string[]>();
		for (const file of left) {
			const name = file.split('/').slice(-depth).join('/');
			by.set(name, [...by.get(name) ?? [], file]);
		}
		left = [];
		for (const [name, same] of by) {
			for (const file of same) {
				if (same.length === 1 || name === file) {
					out.set(file, name);
				} else {
					left.push(file);
				}
			}
		}
	}
	return out;
}

/** Files of a folder before its subfolders. */
function comparePaths(a: string, b: string): number {
	const x = a.split('/');
	const y = b.split('/');
	for (let i = 0; ; i++) {
		const lastX = i === x.length - 1;
		const lastY = i === y.length - 1;
		if (lastX !== lastY) {
			return lastX ? -1 : 1;
		}
		if (x[i] !== y[i]) {
			return x[i] < y[i] ? -1 : 1;
		}
		if (lastX) {
			return 0;
		}
	}
}

// ---------------------------------------------------------------- questions

export function allPassages(section: Section): Passage[] {
	return [...section.passages, ...section.children.flatMap(allPassages)];
}

export function topSection(section: Section | undefined): Section | undefined {
	return section?.parent ? topSection(section.parent) : section;
}

/** First sentence of a passage's first paragraph. */
export function leadOf(passage: Passage): Inline[] {
	const para = passage.prose.find(b => b.t === 'para');
	return para?.t === 'para' ? firstSentence(para.kids) : [];
}

export function markSet(viewed: Iterable<string>, review: Review): Set<string> {
	const out = new Set(viewed);
	// Marks of the original viewer name lines instead of the edit.
	const old = [...out].filter(k => /\|\d+\|\d+$/.test(k));
	if (old.length > 0) {
		const byLines = new Set(old);
		for (const c of review.changes) {
			if (byLines.has(`${c.hunk.file}|${c.hunk.startLine}|${c.hunk.endLine}`) && !c.stale) {
				c.marks.forEach(m => out.add(m));
			}
		}
		old.forEach(k => out.delete(k));
	}
	return out;
}

export function isViewed(change: Change, viewed: ReadonlySet<string>): boolean {
	return change.marks.every(m => viewed.has(m));
}

export interface Progress { done: number; of: number }

/** Changes, and passages that have none, that were viewed. */
export function progressOf(passages: Passage[], viewed: ReadonlySet<string>): Progress {
	let done = 0;
	let of = 0;
	for (const p of passages) {
		if (p.changes.length === 0) {
			of++;
			done += viewed.has(p.mark) ? 1 : 0;
		}
		for (const c of p.changes) {
			of++;
			done += isViewed(c, viewed) ? 1 : 0;
		}
	}
	return { done, of };
}

// ---------------------------------------------------------------- findings

export interface PlacedNote { note: ReviewNote; change: Change; row: number }

export interface Placed {
	/** Every finding in the tour once, where the tour points at its line if it does. In reading order. */
	tour: PlacedNote[];
	/** The same for All changes. */
	files: PlacedNote[];
	/** Not at any hunk of the tour. */
	outside: ReviewNote[];
}

export function isOpen(note: ReviewNote): boolean {
	return note.state === undefined || note.state === '' || note.state === 'open';
}

/** The last row of a hunk that a finding is about, or -1. */
export function rowOfNote(change: Change, note: ReviewNote): number {
	const { hunk } = change;
	const old = note.side === 'old';
	if (note.file !== hunk.file && !(old && note.file === hunk.previousFile)) {
		return -1;
	}
	const rows = rowsFor(hunk);
	for (let i = rows.length - 1; i >= 0; i--) {
		const line = old ? rows[i].old : rows[i].new;
		if (line !== undefined && line >= note.startLine && line <= note.endLine) {
			return i;
		}
	}
	return -1;
}

export function placeNotes(review: Review, notes: ReviewNote[]): Placed {
	const out: Placed = { tour: [], files: [], outside: [] };
	const all = review.files.flatMap(f => f.changes);
	const place = (changes: Change[], note: ReviewNote): PlacedNote | undefined => {
		// Of a hunk the pull request no longer has, the line numbers mean nothing.
		const found = changes.filter(c => !c.stale).map(change => ({ note, change, row: rowOfNote(change, note) })).filter(p => p.row !== -1);
		return found.find(p => p.change.focus.has(p.row)) ?? found[0];
	};
	for (const note of notes) {
		const inTour = place(review.changes, note);
		const inFiles = place(all, note);
		if (inTour) {
			out.tour.push(inTour);
		} else {
			out.outside.push(note);
		}
		if (inFiles) {
			out.files.push(inFiles);
		}
	}
	// A finding about several places comes once for each. Beside code that the tour shows, it is not outside.
	const inside = new Set(out.tour.map(p => p.note.id));
	out.outside = out.outside.filter(n => !inside.has(n.id));
	const sort = (list: PlacedNote[], changes: Change[]) => {
		const at = new Map(changes.map((c, i) => [c, i]));
		list.sort((a, b) => at.get(a.change)! - at.get(b.change)! || a.row - b.row);
	};
	sort(out.tour, review.changes);
	sort(out.files, all);
	return out;
}

export function threadsFor(change: Change, threads: ReviewThread[]): Map<number, ReviewThread[]> {
	const out = new Map<number, ReviewThread[]>();
	const { file, previousFile } = change.hunk;
	for (const t of threads) {
		if (t.file !== (t.side === 'old' ? previousFile ?? file : file)) {
			continue;
		}
		const row = rowAt(rowsFor(change.hunk), t.side, t.endLine);
		if (row !== -1) {
			out.set(row, [...out.get(row) ?? [], t]);
		}
	}
	return out;
}

const stemOf = (file: string) => file.slice(file.lastIndexOf('/') + 1).replace(/\..*$/, '');
const bare = (stem: string) => stem.replace(/^tests?[_-]?|[_-]?(tests?|spec)$/gi, '').toLowerCase();

/**
 * The passage with the tests of the code a passage is in, or, from tests, the
 * code they test. Tests in the same section come first. Elsewhere, the tests
 * that name the section's files most, in their path or their text.
 */
export function counterpart(review: Review, from: Passage): Passage | undefined {
	const here = topSection(from.section);
	const testing = isTests(from);
	const wanted = (p: Passage) => p.changes.length > 0 && isTests(p) !== testing;
	const own = here ? allPassages(here).filter(wanted) : [];
	if (own.length > 0) {
		return testing ? own[own.length - 1] : own[0];
	}
	const group = here ? allPassages(here).filter(p => isTests(p) === testing) : [from];
	const mine = new Set((testing ? [from] : group).flatMap(p => p.changes.map(c => stemOf(c.hunk.file))).filter(s => s.length > 2));
	let best: Passage | undefined;
	let most = 0;
	for (const p of review.passages.filter(wanted)) {
		const code = testing ? from : p;
		const names = testing ? new Set(p.changes.map(c => stemOf(c.hunk.file))) : mine;
		const text = code.changes.map(c => c.hunk.patch ?? '').join('\n');
		const files = new Set(code.changes.map(c => bare(stemOf(c.hunk.file))));
		let score = 0;
		for (const name of names) {
			score += files.has(name.toLowerCase()) ? 50 : [...files].some(f => f.includes(name.toLowerCase())) ? 10 : 0;
			score += Math.min(9, text.split(new RegExp(`\\b${name.replace(/[^\w]/g, '\\$&')}\\b`)).length - 1);
		}
		if (score > most) {
			most = score;
			best = p;
		}
	}
	return best;
}

export function isTests(p: Passage): boolean {
	return p.changes.length > 0 && p.changes.filter(c => c.isTest).length * 2 > p.changes.length;
}

// ---------------------------------------------------------------- place

export interface Place { passage: number; change?: Change }

export function savePlace(review: Review, place: Place, offset: number): SavedPosition | undefined {
	const p = review.passages[place.passage];
	return p && { passage: p.id, section: p.section?.id, change: place.change?.marks[0], offset: Math.round(offset) };
}

/** Find a saved place again: the paragraph, else the change, else the section. */
export function findPlace(review: Review, saved: SavedPosition | undefined): Place | undefined {
	if (!saved) {
		return undefined;
	}
	const p = review.passages.find(x => x.id === saved.passage);
	if (p && (p.prose.length > 0 || !saved.change)) {
		return { passage: p.index, change: p.changes.find(c => c.marks[0] === saved.change) ?? p.changes[0] };
	}
	const edit = saved.change?.split('|').slice(0, 2).join('|').replace(/@.*$/, '');
	const change = review.changes.find(c => c.marks[0] === saved.change) ?? review.changes.find(c => c.edit === edit)
		?? review.changes.find(c => edit !== undefined && c.hunk.file === edit.split('|')[0]);
	if (change) {
		return { passage: change.passage!.index, change };
	}
	const section = review.sections.find(s => s.id === saved.section);
	const first = section && allPassages(section)[0];
	return first && { passage: first.index, change: first.changes[0] };
}

// ---------------------------------------------------------------- search

export interface Hit {
	kind: 'section' | 'text' | 'file' | 'code';
	/** Line of text around the match, and the match in it. */
	text: string;
	from: number;
	to: number;
	section?: Section;
	passage?: Passage;
	file?: FileEntry;
	change?: Change;
	row?: number;
	/** Line among the patch's content lines, before its hunks have been built. */
	patchRow?: number;
}

export interface Found { hits: Hit[]; total: Record<Hit['kind'], number> }

/** Capitals in the query make it case sensitive. */
export function search(review: Review, query: string, limit = 60): Found {
	const found: Found = { hits: [], total: { section: 0, text: 0, file: 0, code: 0 } };
	const q = query.trim();
	if (q === '') {
		return found;
	}
	const exact = /[A-Z]/.test(q);
	const needle = exact ? q : q.toLowerCase();
	const add = (kind: Hit['kind'], text: string, at: number, where: Partial<Hit>) => {
		if (found.total[kind]++ < limit) {
			const start = at > 60 ? text.lastIndexOf(' ', at - 30) + 1 || at - 40 : 0;
			const cut = text.slice(start, at + 160);
			const lead = start > 0 ? '…' : '';
			found.hits.push({ kind, text: lead + cut, from: at - start + lead.length, to: at - start + lead.length + needle.length, ...where });
		}
	};
	const at = (text: string) => (exact ? text : text.toLowerCase()).indexOf(needle);

	for (const s of review.sections) {
		const i = at(s.titleText);
		if (i !== -1) {
			add('section', s.titleText, i, { section: s, passage: allPassages(s)[0] });
		}
	}
	for (const p of review.passages) {
		for (const b of [...p.prose, ...p.asides.map(a => a.block)]) {
			const text = blockText(b).replace(/\s+/g, ' ');
			const i = at(text);
			if (i !== -1) {
				add('text', text, i, { passage: p, section: p.section });
				break;
			}
		}
	}
	for (const f of review.files) {
		const i = at(f.file);
		if (i !== -1) {
			add('file', f.file, i, { file: f });
		}
	}
	for (const f of review.files) {
		if (f.load && f.patch) {
			if (at(f.patch) !== -1) {
				let patchRow = 0;
				for (const line of f.patch.matchAll(/^[+ -](.*)$/gm)) {
					const text = line[1].trimStart();
					const i = at(text);
					if (i !== -1) {
						add('code', text, i, { file: f, patchRow });
					}
					patchRow++;
				}
			}
			continue;
		}
		for (const c of f.changes) {
			if (at(c.hunk.patch ?? '') === -1) {
				continue;
			}
			rowsFor(c.hunk).forEach((r, row) => {
				const i = at(r.text);
				if (i !== -1) {
					const indent = r.text.search(/\S/);
					add('code', r.text.slice(indent), i - indent, { file: f, change: c, row });
				}
			});
		}
	}
	return found;
}
