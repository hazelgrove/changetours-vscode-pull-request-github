/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, keepTyping, plural, scopeOf } from './dom';
import type { ReviewComment, ReviewThread } from './host';
import { type LinkActions, parseBlocks, renderBlocks } from './markdown';

export interface CommentContext {
	links: LinkActions;
	canReply: boolean;
	unavailable(): { comments?: string };
	reply(thread: ReviewThread, where: string): void;
	/** Where a reply to this thread is written, when one is. */
	slot(what: string, where: string): HTMLElement;
	/** Resolved threads the reader opened. */
	unfolded: Set<string>;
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

/** `where` tells apart the places one thread is shown at. */
export function threadElement(thread: ReviewThread, where: string, ctx: CommentContext): HTMLElement {
	const off = ctx.unavailable().comments;
	const comments = thread.comments.map(c => comment(c, ctx.links));
	const foot = h('div', { class: 'ctr-thread-foot' }, ctx.canReply && h('button', { type: 'button', class: 'ctr-quiet', disabled: !!off, title: off, on: { click: () => ctx.reply(thread, where) } }, 'Reply'));
	const slot = ctx.slot(replyTo(thread.id), where);
	if (thread.resolved) {
		const key = `${thread.id} ${where}`;
		const details = h('details', { class: 'ctr-thread is-resolved', open: ctx.unfolded.has(key) }, h('summary', {}, `Resolved: ${plural(comments.length, 'comment')} by ${[...new Set(thread.comments.map(c => c.author ?? 'you'))].join(', ')}`), ...comments, slot, foot);
		details.addEventListener('toggle', () => {
			// Not when it was only taken out of the page.
			if (details.isConnected) {
				ctx.unfolded[details.open ? 'add' : 'delete'](key);
			}
		});
		return details;
	}
	return h('div', { class: 'ctr-thread', role: 'group', 'aria-label': 'Comment thread' }, ...comments, slot, foot);
}

/** The name of the slots for a reply. */
export const replyTo = (thread: string): string => `reply ${thread}`;

export interface WriterOptions {
	label: string;
	submit: string;
	/** Says what it is about; stands above the text. */
	about?: HTMLElement;
	send(body: string): Promise<void>;
	cancel(): void;
}

export interface Writer {
	form: HTMLElement;
	area: HTMLTextAreaElement;
	/** Whether it can be sent at the moment. */
	allow(on: boolean): void;
}

export function writer(o: WriterOptions): Writer {
	const area = h('textarea', { rows: 3, 'aria-label': o.label, placeholder: 'Markdown' });
	const error = h('p', { class: 'ctr-error', role: 'alert' });
	const send = h('button', { type: 'button', class: 'ctr-primary', title: 'Ctrl or \u2318 and Enter' }, o.submit);
	const cancel = h('button', { type: 'button', class: 'ctr-quiet' }, 'Cancel');
	let allowed = true;
	let sending = false;
	const refresh = () => {
		send.disabled = sending || !allowed;
		area.readOnly = sending;
		send.textContent = sending ? 'Sending\u2026' : o.submit;
	};
	const submit = async () => {
		const body = area.value.trim();
		if (body === '' || send.disabled) {
			area.focus();
			return;
		}
		sending = true;
		refresh();
		error.textContent = '';
		try {
			await o.send(body);
		} catch (e) {
			// The text stays; nothing written is ever lost to a failed request.
			error.textContent = `Not sent: ${e instanceof Error ? e.message : e}`;
			sending = false;
			refresh();
			// Unless the reader is writing elsewhere by now.
			const active = scopeOf(form).activeElement;
			if (!active || active === document.body || form.contains(active)) {
				area.focus({ preventScroll: true });
			}
		}
	};
	send.addEventListener('click', () => void submit());
	cancel.addEventListener('click', o.cancel);
	const form = h('div', { class: 'ctr-writer' }, o.about, area, error, h('div', { class: 'ctr-writer-foot' }, send, cancel));
	form.addEventListener('keydown', e => {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void submit();
		} else if (e.key === 'Escape' && !e.isComposing) {
			// While a character is being composed, Escape is about that one.
			e.preventDefault();
			o.cancel();
		}
		keepTyping(e);
	});
	return { form, area, allow: on => { allowed = on; refresh(); } };
}
