/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import React, { useEffect, useRef } from 'react';
import type { ViewerInboxMessage } from './codeTourViewer';
import type { PrState } from './viewerModel';
import type { IComment, IReviewThread } from '../../src/common/comment';
import type { CodeTourDocument, HunkReference } from '../../src/github/codeTourMarkdown';
import { type Appearance, mount, type MountedReview, type ReviewComment, type ReviewData, type ReviewMemory, type ReviewThread } from '../reviewScreen';
// `!!` keeps the usual CSS loaders out: this stylesheet goes into the shadow root below.
import css from '!!css-loader!../reviewScreen/review.css';

/**
 * The review screen (`webviews/reviewScreen`) in VS Code: its host made of the
 * messages the extension already understands, and its colours made of the theme.
 */

/** `persistViewed` stores a list of strings. All that is not a mark goes into one more string. */
const MEMORY = 'review-screen:';

export function toKeys({ viewed, ...rest }: ReviewMemory): string[] {
	return [...viewed, MEMORY + JSON.stringify(rest)];
}

export function fromKeys(keys: string[]): ReviewMemory {
	const viewed = keys.filter(k => !k.startsWith(MEMORY));
	const rest = keys.find(k => k.startsWith(MEMORY));
	try {
		return { ...(rest ? JSON.parse(rest.slice(MEMORY.length)) : {}), viewed };
	} catch {
		return { viewed };
	}
}

const THEME = `
.ctr {
	--ctr-bg: var(--vscode-editor-background);
	--ctr-text: var(--vscode-editor-foreground, var(--vscode-foreground));
	--ctr-raised: color-mix(in srgb, var(--ctr-text) 5%, var(--ctr-bg));
	--ctr-hover: color-mix(in srgb, var(--ctr-text) 10%, var(--ctr-bg));
	--ctr-line: color-mix(in srgb, var(--ctr-text) 16%, var(--ctr-bg));
	--ctr-control: color-mix(in srgb, var(--ctr-text) 60%, var(--ctr-bg));
	--ctr-dim: color-mix(in srgb, var(--ctr-text) 76%, var(--ctr-bg));
	--ctr-accent: var(--vscode-textLink-foreground);
	--ctr-on-accent: var(--vscode-editor-background);
	--ctr-here: var(--vscode-textLink-foreground);
	--ctr-add: color-mix(in srgb, #2ea043 14%, var(--ctr-bg));
	--ctr-add-strong: color-mix(in srgb, #2ea043 34%, var(--ctr-bg));
	--ctr-del: color-mix(in srgb, #e5534b 13%, var(--ctr-bg));
	--ctr-del-strong: color-mix(in srgb, #e5534b 34%, var(--ctr-bg));
	--ctr-font: var(--vscode-font-family);
	--ctr-mono: var(--vscode-editor-font-family), monospace;
	--ctr-size: 15px;
}
.ctr.is-contrast { --ctr-line: var(--vscode-contrastBorder); --ctr-raised: var(--ctr-bg); --ctr-dim: var(--ctr-text); }
`;

function themeOf(): Appearance {
	const { classList } = document.body;
	return classList.contains('vscode-light') || classList.contains('vscode-high-contrast-light') ? 'light' : 'dark';
}

function toComment(c: IComment): ReviewComment {
	return { id: String(c.id), author: c.user?.login, createdAt: c.createdAt, body: c.body, url: c.htmlUrl };
}

function toThread(t: IReviewThread): ReviewThread {
	const old = String(t.diffSide) === 'LEFT';
	const endLine = (old ? t.originalEndLine : t.endLine) || t.endLine || t.originalEndLine;
	const startLine = (old ? t.originalStartLine : t.startLine) || endLine;
	return { id: t.id, file: t.path, side: old ? 'old' : 'new', startLine, endLine, resolved: t.isResolved, comments: t.comments.map(toComment) };
}

interface ActivePR { number: number; owner: string; repo: string; baseOwner?: string; baseRepo?: string; headOwner?: string; headRepo?: string }

/** A fork and its original may both be meant, so any name of the active pull request will do. */
function isActive(doc: CodeTourDocument, pr: ActivePR | undefined): boolean {
	const wanted = `${doc.prOwner}/${doc.prRepo}`.toLowerCase();
	return !!pr && pr.number === doc.prNumber
		&& [[pr.owner, pr.repo], [pr.baseOwner, pr.baseRepo], [pr.headOwner, pr.headRepo]].some(([o, r]) => `${o}/${r}`.toLowerCase() === wanted);
}

export interface ReviewScreenProps {
	doc: CodeTourDocument;
	activePR: ActivePR | undefined;
	// eslint-disable-next-line rulesdir/no-any-except-union-method-signature
	postMessage: (message: any) => Promise<unknown> | undefined;
	inbox: ViewerInboxMessage | undefined;
	onOpenDiff: (hunk: HunkReference) => void;
	onCheckoutPR: () => void;
	initialViewedKeys: string[];
	persistViewed: (keys: string[]) => void;
	tourFilePath: string | undefined;
	prState: PrState | undefined;
	onRefreshPrState: () => void;
}

export function ReviewScreen(props: ReviewScreenProps) {
	const { doc, activePR, inbox, tourFilePath, prState, onCheckoutPR } = props;
	const element = useRef<HTMLDivElement>(null);
	const screen = useRef<MountedReview | undefined>(undefined);
	const latest = useRef(props);
	latest.current = props;
	/** The threads themselves; replying needs more of them than the screen knows. */
	const threads = useRef<IReviewThread[]>([]);
	// eslint-disable-next-line rulesdir/no-any-except-union-method-signature
	const pending = useRef(new Map<string, { resolve: (value: any) => void; reject: (reason: Error) => void }>());

	const bound = !!doc.prNumber && !!doc.prOwner && !!doc.prRepo;
	const active = bound && isActive(doc, activePR);
	const coords = () => {
		const { prNumber, prOwner, prRepo } = latest.current.doc;
		return { prNumber, prOwner, prRepo };
	};
	const unavailable: ReviewData['unavailable'] = active ? {} : bound
		? { comments: `Check out pull request #${doc.prNumber} to comment.`, files: `Check out pull request #${doc.prNumber} to open its files.` }
		: { comments: 'This tour names no pull request to comment on.' };
	const pullRequest: ReviewData['pullRequest'] = prState?.files && {
		headSha: prState.currentHeadSha,
		files: prState.files.map(f => ({ file: f.fileName, previousFile: f.previousFileName, patch: f.patch })),
	};

	const loadThreads = () => { void latest.current.postMessage({ command: 'codeTourViewer.loadThreads', args: coords() }); };

	/** Post a request and wait for the message that answers it, which comes through `inbox`. */
	function ask<T>(command: string, args: object): Promise<T> {
		const requestId = `review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		return new Promise<T>((resolve, reject) => {
			pending.current.set(requestId, { resolve, reject });
			void latest.current.postMessage({ command, args: { requestId, ...coords(), ...args } });
		});
	}

	useEffect(() => {
		// The styles of this webview are for the edit mode and style every
		// button. In a shadow root the screen has only its own.
		const root = element.current!.shadowRoot ?? element.current!.attachShadow({ mode: 'open' });
		const style = document.createElement('style');
		style.textContent = String(css) + THEME;
		const place = document.createElement('div');
		place.style.height = '100%';
		root.replaceChildren(style, place);

		const mounted = screen.current = mount(place, {
			openFile: ({ file, previousFile, startLine, endLine, patch }) => latest.current.onOpenDiff({ file, previousFile, startLine, endLine, patch }),
			remember: memory => latest.current.persistViewed(toKeys(memory)),
			refresh: () => latest.current.onRefreshPrState(),
			postComment: async ({ file, previousFile, side, startLine, endLine, body }) => {
				const thread = await ask<IReviewThread>('codeTourViewer.addComment', {
					file: side === 'old' ? previousFile ?? file : file,
					startLine: startLine === endLine ? undefined : startLine, endLine, side: side === 'old' ? 'LEFT' : 'RIGHT', body,
				});
				threads.current = [...threads.current, thread];
				return toThread(thread);
			},
			reply: async (thread, body) => {
				const first = threads.current.find(t => t.id === thread.id)?.comments[0];
				if (!first) {
					throw new Error('This thread is no longer there.');
				}
				return toComment(await ask<IComment>('codeTourViewer.replyToThread', { threadId: thread.id, inReplyToCommentNodeId: first.graphNodeId, body }));
			},
			feedback: feedback => ask('codeTourViewer.giveFeedback', { feedback }),
			// No `openLink`: VS Code itself follows links in a webview. No
			// `loadLines`: there is no message for it yet.
		}, { tour: doc, pullRequest, tourFile: tourFilePath, unavailable, appearance: themeOf(), memory: fromKeys(props.initialViewedKeys) });

		const onTheme = () => {
			mounted.update({ appearance: themeOf() });
			place.firstElementChild?.classList.toggle('is-contrast', document.body.classList.contains('vscode-high-contrast') || document.body.classList.contains('vscode-high-contrast-light'));
		};
		onTheme();
		const theme = new MutationObserver(onTheme);
		theme.observe(document.body, { attributes: true, attributeFilter: ['class'] });
		return () => {
			theme.disconnect();
			mounted.unmount();
			screen.current = undefined;
		};
	}, []);

	useEffect(() => screen.current?.update({ tour: doc }), [doc]);
	useEffect(() => screen.current?.update({ pullRequest }), [prState]);
	useEffect(() => screen.current?.update({ tourFile: tourFilePath, unavailable }), [tourFilePath, active, bound, doc.prNumber]);

	useEffect(() => {
		if (active) {
			loadThreads();
		} else {
			threads.current = [];
			screen.current?.update({ threads: [] });
		}
	}, [active, doc.prNumber, doc.prOwner, doc.prRepo]);

	useEffect(() => {
		const message = inbox?.message;
		switch (message?.command) {
			case 'codeTourViewer.threadsLoaded':
				threads.current = Array.isArray(message.threads) ? message.threads : [];
				screen.current?.update({ threads: threads.current.map(toThread) });
				return;
			case 'codeTourViewer.retryLoadThreads':
				if (active) {
					loadThreads();
				}
				return;
			case 'codeTourViewer.commentPosted':
				if (message.thread) {
					pending.current.get(message.requestId)?.resolve(message.thread);
				} else {
					// Posted, but not handed back: ask for all of them again.
					pending.current.get(message.requestId)?.reject(new Error('Posted, but GitHub did not return it. It appears when the comments are loaded again.'));
					loadThreads();
				}
				break;
			case 'codeTourViewer.replyPosted':
				pending.current.get(message.requestId)?.resolve(message.comment);
				break;
			case 'codeTourViewer.feedbackKept':
				pending.current.get(message.requestId)?.resolve(undefined);
				break;
			case 'codeTourViewer.commentError':
				pending.current.get(message.requestId)?.reject(new Error(message.error ?? 'GitHub did not accept the comment.'));
				break;
			default:
				return;
		}
		pending.current.delete(message.requestId);
	}, [inbox]);

	return (
		<div className="viewer-root">
			{bound && !active && (
				<div className="tour-pr-warning viewer-pr-warning">
					<span>This Change Tour belongs to PR #{doc.prNumber}. Check out the PR to open hunks in file context and add comments.</span>
					<button className="tour-action-btn" onClick={onCheckoutPR}>Checkout PR</button>
				</div>
			)}
			<div ref={element} style={{ flex: 1, minHeight: 0 }} />
		</div>
	);
}
