/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { MarkChanges, MarkedBy } from '../../src/common/tourMarks';
import type { CodeTourDocument } from '../../src/github/codeTourMarkdown';

/**
 * Everything the review screen asks of its surroundings. The screen knows
 * nothing else about where it runs. Every function is optional: a control
 * whose function is missing is not shown.
 */
export interface ReviewHost {
	/** Open a file at some lines, in whatever way shows it in its context. */
	openFile?(target: FileTarget): void;
	/** Lines `startLine..endLine` (1-based, inclusive) of a file before or after the change. Fewer lines mean the file ends there. */
	loadLines?(target: LineTarget): Promise<string[]>;
	/**
	 * Store this, and hand it back as `ReviewData.memory` next time. Plain JSON; called at most a few times a second.
	 * Where a tour can be open on more than one screen, `changes` says what this one did to the marks since the last
	 * call: store `withChanges(memory, stored, changes)`, and give the others `update({ marks: changes })`.
	 */
	remember?(memory: ReviewMemory, changes: MarkChanges): void;
	/** Post a comment on lines of a file; resolves to the new thread. */
	postComment?(comment: NewComment): Promise<ReviewThread>;
	/** Reply to a thread; resolves to the new comment. */
	reply?(thread: ReviewThread, body: string): Promise<ReviewComment>;
	/** Look again for a newer state of the pull request, and `update` the screen with it. */
	refresh?(): void;
	/** Follow a link. Without it, links open in a new tab. */
	openLink?(url: string): void;
	/** Render a fenced block marked `live`. Without it, the program is shown as code. */
	renderExample?(element: HTMLElement, program: string, options: ExampleOptions): ExampleView;
	/** The pixels a live example needs to show this program. Known before it loads, so that nothing moves. 320 without it. */
	exampleHeight?(program: string, language: string): number | undefined;
	/** The reader says that something wasted their attention or was missing. For whoever writes the next version. */
	feedback?(feedback: Feedback): void | Promise<unknown>;
	/** Keep these events: what was in view and when, and what the reader did. Without it nothing is recorded. */
	record?(events: ReadingEvent[]): void | Promise<unknown>;
}

export interface Feedback {
	/** The same id again replaces what was sent before: a line of text came later, or it was taken back. */
	id: string;
	kind: 'wasted' | 'missing';
	about: 'paragraph' | 'hunk' | 'example' | 'section';
	/** Headings around it, the outermost first. For a section its own is the last, and nothing below is there. */
	sections: string[];
	/** The first sentence of its paragraph. */
	paragraph?: string;
	/** The paragraph's lines in the tour. */
	source?: { startLine: number; endLine: number };
	/** For a hunk. */
	file?: string;
	startLine?: number;
	endLine?: number;
	/** For an example: its program. */
	program?: string;
	text?: string;
	/** Taken back. */
	withdrawn?: boolean;
	/** Which version of the pull request the tour describes. */
	headSha?: string;
}

export type { MarkChanges, MarkedBy };

/** `time` is in milliseconds since `open`, from a clock that never jumps. Hunks are named `file:line`, paragraphs by an id. */
export type ReadingEvent = { time: number } & (
	/** `start` is the time of day; `rules` those of `reading`. */
	| { type: 'open'; format: 1; start: string; title: string; headSha?: string; rules: ReadingRules | false }
	/** In view since `from`, with somebody there. `lines` counts the lines of the hunk's diff from 1. */
	| { type: 'view'; from: number; hunks: { hunk: string; lines: string }[]; paragraphs: string[]; examples: string[] }
	| { type: 'move'; how: 'key' | 'click' | 'outline' | 'link' | 'search' | 'back'; key?: string; to: string }
	| { type: 'mark'; on: boolean; by: MarkedBy | 'undo'; marks: string[] }
	| { type: 'fold'; what: string; open: boolean }
	| { type: 'comment'; state: 'started' | 'posted' | 'given up'; on: string }
	| { type: 'feedback'; id: string; kind: Feedback['kind']; on?: string; withdrawn?: boolean }
	| { type: 'close' }
);

/** When something counts as read. In milliseconds, but for `fast`. The defaults and their reasons are in `reading.ts`. */
export interface ReadingRules {
	/** For a new line of code, */
	line: number;
	/** a removed one, */
	removed: number;
	/** a word of text where there is no code, */
	word: number;
	/** an example, plot or table there. */
	aside: number;
	/** A screen needs at least this long, */
	floor: number;
	/** and never longer than this. */
	ceiling: number;
	/** So much of what is shown has to be read, from 0 to 1, by who comes to its end. */
	enough: number;
	/** After so long without a key, pointer or scroll nobody is reading. */
	idle: number;
	/** Faster than so many pixels a second is flying past. */
	fast: number;
}

export type Side = 'old' | 'new';

export interface LineTarget {
	file: string;
	/** The path before the change, when it differs. */
	previousFile?: string;
	side: Side;
	startLine: number;
	endLine: number;
}

export interface FileTarget extends LineTarget {
	/** The hunk the request came from, when there is one. */
	patch?: string;
}

export interface NewComment extends LineTarget {
	body: string;
}

export interface ReviewComment {
	id: string;
	author?: string;
	/** ISO 8601. */
	createdAt?: string;
	/** Markdown. */
	body: string;
	url?: string;
}

export interface ReviewThread {
	id: string;
	file: string;
	side: Side;
	startLine: number;
	endLine: number;
	resolved?: boolean;
	comments: ReviewComment[];
}

/** Something found in the code by a tool or an earlier review, shown at its lines. */
export interface ReviewNote {
	id: string;
	/** A word or two, e.g. `bug` or `question`. */
	kind: string;
	headline: string;
	/** Markdown. */
	body?: string;
	file: string;
	/** Default: `new`. */
	side?: Side;
	startLine: number;
	endLine: number;
	/** Absent or `open`: counted, and shown in full. Any other word, e.g. `fixed`: folded, with that word. */
	state?: string;
	url?: string;
	actions?: NoteAction[];
}

export interface NoteAction {
	label: string;
	/** While a promise is pending the action is disabled; when it is rejected, its message is shown. */
	run(): void | Promise<unknown>;
}

export type Appearance = 'light' | 'dark';

export interface ExampleOptions {
	/** First word of the info string, e.g. `hazel`. */
	language: string;
	/** The other words: `live compare height=300` is `{ live: true, compare: true, height: '300' }`. */
	flags: Record<string, string | true>;
	/** With `compare` the program is rendered twice, before and after the change. */
	side?: 'before' | 'after';
	appearance: Appearance;
	/** The page inside says its own height. The reader's size goes before it. */
	setHeight(px: number): void;
}

export interface ExampleView {
	update(program: string, options: ExampleOptions): void;
	unmount(): void;
}

/** What the reviewer has done so far. Opaque to the host. */
export interface ReviewMemory {
	viewed: string[];
	/** How each was marked. Marks from before this was kept have no entry. */
	by?: Record<string, MarkedBy>;
	/** Cleared by hand; reading does not mark these again. */
	cleared?: string[];
	/** The parts read of what is not marked yet. */
	read?: Record<string, string>;
	position?: SavedPosition;
	layout?: Layout;
	/** False when the reviewer turned single-letter keys off. */
	keys?: boolean;
}

export type Layout = 'auto' | 'single';

export interface SavedPosition {
	passage: string;
	section?: string;
	change?: string;
	/** Pixels between the top of the paragraph and the top of the screen. */
	offset?: number;
}

/** One file of the pull request as it is now; `patch` is the unified diff without file headers, as GitHub gives it. */
export interface PullRequestFile {
	file: string;
	previousFile?: string;
	patch?: string;
}

export interface ReviewData {
	/** The text of a `.changetour.md` file, or the parsed document. */
	tour: string | CodeTourDocument;
	/**
	 * The pull request as it is now. Optional. With it, All changes is
	 * complete, and the screen says which hunks changed since the tour was
	 * written and which are not in it. A heading ending in `<!-- changetour:files -->`
	 * enables file descriptions from lists in that section and its subsections.
	 */
	pullRequest?: {
		headSha?: string;
		files: PullRequestFile[];
		/** Current paths of described files whose edits changed since the tour was written. */
		changedSince?: string[];
	};
	threads?: ReviewThread[];
	/** Findings. Line numbers are those of the pull request as it is now. */
	notes?: ReviewNote[];
	memory?: ReviewMemory;
	/** Repository path of the tour itself; with it, paragraphs can be commented on. */
	tourFile?: string;
	/** Why something the host can do is not possible at the moment, in a sentence. */
	unavailable?: { comments?: string; files?: string };
	/** Default: what the browser says. */
	appearance?: Appearance;
	/** Numbers to use instead of the usual ones, or `false`: only the reader marks. Only for `mount`. */
	reading?: Partial<ReadingRules> | false;
}

export type ReviewUpdate = Partial<Omit<ReviewData, 'memory' | 'reading'>> & { marks?: MarkChanges };

export interface MountedReview {
	/**
	 * Replace the given parts of the data; the reviewer keeps their place, and every text they are writing.
	 * `marks`: what was marked on another screen with the same tour. They are added to those here.
	 */
	update(changes: ReviewUpdate): void;
	/** Take the screen down. A text that was not sent goes with it; to come back to it, hide the element instead. */
	unmount(): void;
}
