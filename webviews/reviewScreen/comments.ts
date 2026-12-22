/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, keepTyping, plural } from './dom';
import type { NewComment, ReviewComment, ReviewHost, ReviewThread, Side } from './host';
import { type LinkActions, parseBlocks, renderBlocks } from './markdown';
import type { Change } from './model';

/** A comment that is being written; survives redrawing. */
export interface Draft {
	side: Side;
	startLine: number;
	endLine: number;
	body: string;
	error?: string;
	/** Take the focus the next time it is drawn. */
	focus?: boolean;
}

export interface CommentContext {
	host: ReviewHost;
	links: LinkActions;
	unavailable(): { comments?: string };
	replied(thread: ReviewThread): void;
	commented(state: 'started' | 'posted' | 'given up', on: string): void;
}

interface ComposerContext extends CommentContext {
	setDraft(change: Change, draft: Draft | undefined): void;
	posted(thread: ReviewThread): void;
}

function comment(c: ReviewComment, links: LinkActions): HTMLElement {
	const when = c.createdAt ? new Date(c.createdAt) : undefined;
	return h('div', { class: 'ctr-comment' },
		h('div', { class: 'ctr-comment-by' },
			h('strong', {}, c.author ?? 'You'),
			when && !isNaN(when.getTime()) && h('time', { class: 'ctr-dim', datetime: c.createdAt, title: when.toLocaleString() }, when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })),
		),
		h('div', { class: 'ctr-prose' }, renderBlocks(parseBlocks(c.body), links)),
	);
}

export function threadElement(thread: ReviewThread, ctx: CommentContext): HTMLElement {
	const off = ctx.unavailable().comments;
	const comments = thread.comments.map(c => comment(c, ctx.links));
	const reply = h('button', { type: 'button', class: 'ctr-quiet', disabled: !!off, title: off }, 'Reply');
	const foot = h('div', { class: 'ctr-thread-foot' }, ctx.host.reply && reply);
	const on = `${thread.file}:${thread.endLine}`;
	reply.addEventListener('click', () => {
		ctx.commented('started', on);
		const form = writer({
			label: 'Reply', submit: 'Reply', body: '',
			send: async body => {
				thread.comments.push(await ctx.host.reply!(thread, body));
				ctx.commented('posted', on);
				ctx.replied(thread);
			},
			cancel: () => { ctx.commented('given up', on); form.replaceWith(foot); },
		});
		foot.replaceWith(form);
		form.querySelector('textarea')!.focus();
	});
	if (thread.resolved) {
		return h('details', { class: 'ctr-thread is-resolved' }, h('summary', {}, `Resolved: ${plural(comments.length, 'comment')} by ${[...new Set(thread.comments.map(c => c.author ?? 'you'))].join(', ')}`), ...comments, foot);
	}
	return h('div', { class: 'ctr-thread', role: 'group', 'aria-label': 'Comment thread' }, ...comments, foot);
}

interface WriterOptions {
	label: string;
	submit: string;
	body: string;
	error?: string;
	before?: HTMLElement;
	send(body: string): Promise<void>;
	cancel(): void;
	input?(body: string): void;
}

export function writer(o: WriterOptions): HTMLElement {
	const area = h('textarea', { rows: 3, 'aria-label': o.label, placeholder: 'Markdown' });
	area.value = o.body;
	const error = h('p', { class: 'ctr-error', role: 'alert' }, o.error ?? '');
	const send = h('button', { type: 'button', class: 'ctr-primary', title: 'Ctrl or \u2318 and Enter' }, o.submit);
	const cancel = h('button', { type: 'button', class: 'ctr-quiet' }, 'Cancel');
	const submit = async () => {
		const body = area.value.trim();
		if (body === '' || send.disabled) {
			area.focus();
			return;
		}
		send.disabled = area.readOnly = true;
		send.textContent = 'Sending\u2026';
		error.textContent = '';
		try {
			await o.send(body);
		} catch (e) {
			// The text stays; nothing written is ever lost to a failed request.
			error.textContent = `Not sent: ${e instanceof Error ? e.message : e}`;
			send.disabled = area.readOnly = false;
			send.textContent = o.submit;
			area.focus();
		}
	};
	send.addEventListener('click', () => void submit());
	cancel.addEventListener('click', o.cancel);
	area.addEventListener('input', () => o.input?.(area.value));
	const form = h('div', { class: 'ctr-writer' }, o.before, area, error, h('div', { class: 'ctr-writer-foot' }, send, cancel));
	form.addEventListener('keydown', e => {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void submit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			o.cancel();
		}
		keepTyping(e);
	});
	return form;
}

/** A new comment under a line, with the lines it is about. */
export function composer(change: Change, draft: Draft, ctx: ComposerContext): HTMLElement {
	const { hunk } = change;
	const number = (which: 'startLine' | 'endLine', label: string) => {
		const input = h('input', { type: 'number', min: 1, value: draft[which], 'aria-label': label });
		input.addEventListener('change', () => {
			const n = parseInt(input.value, 10);
			if (n > 0) {
				const next = { ...draft, [which]: n };
				next.startLine = Math.min(next.startLine, next.endLine);
				ctx.setDraft(change, { ...next, focus: true });
			}
		});
		return input;
	};
	const lines = h('div', { class: 'ctr-writer-lines' }, draft.side === 'old' ? 'Removed lines ' : 'Lines ', number('startLine', 'First line'), ' to ', number('endLine', 'Last line'));
	const form = writer({
		label: `Comment on ${hunk.file}`, submit: 'Comment', body: draft.body, error: draft.error, before: lines,
		input: body => { draft.body = body; },
		send: async body => {
			const target: NewComment = {
				file: draft.side === 'old' ? hunk.previousFile ?? hunk.file : hunk.file,
				previousFile: hunk.previousFile, side: draft.side, startLine: draft.startLine, endLine: draft.endLine, body,
			};
			const thread = await ctx.host.postComment!(target);
			ctx.commented('posted', `${target.file}:${target.endLine}`);
			ctx.setDraft(change, undefined);
			ctx.posted(thread);
		},
		cancel: () => { ctx.commented('given up', `${hunk.file}:${draft.endLine}`); ctx.setDraft(change, undefined); },
	});
	if (draft.focus) {
		draft.focus = false;
		queueMicrotask(() => form.querySelector('textarea')!.focus({ preventScroll: true }));
	}
	return form;
}
