/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * The Markdown a tour's narration uses, as a small tree and then as DOM nodes.
 * Nothing is ever parsed as HTML by the browser, so a tour cannot inject any.
 */

export type Inline =
	| { t: 'text'; text: string }
	| { t: 'code'; text: string }
	| { t: 'br' }
	| { t: 'strong' | 'em' | 'del' | 'kbd' | 'sub' | 'sup'; kids: Inline[] }
	| { t: 'link'; href: string; title?: string; kids: Inline[] }
	| { t: 'image'; src: string; alt: string };

export type Align = 'left' | 'right' | 'center' | undefined;

export interface TableBlock {
	t: 'table';
	align: Align[];
	head: Inline[][];
	rows: Inline[][][];
	/** Attributes of a `<!-- changetour:plot … -->` comment directly above. */
	plot?: Record<string, string>;
}

export interface CodeBlock { t: 'code'; info: string; text: string }

export type Block = (
	| { t: 'para'; kids: Inline[] }
	| { t: 'heading'; level: number; kids: Inline[] }
	| CodeBlock
	| { t: 'list'; ordered: boolean; start: number; loose: boolean; items: { checked?: boolean; blocks: Block[] }[] }
	| { t: 'quote'; blocks: Block[] }
	| TableBlock
	| { t: 'rule' }
) & {
	/** Line in the parsed text, from 0. */
	line: number;
	endLine: number;
};

/** Four spaces, or a tab after fewer, make a line code where no paragraph goes on. */
const INDENT = /^(?: {4}| {0,3}\t)/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const BULLET = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const TABLE_RULE = /^ {0,3}\|? *:?-+:? *(\| *:?-+:? *)*\|? *$/;
const COMMENT_START = /^ {0,3}<!--/;
const PLOT = /^\s*<!--\s*changetour:plot\s+(.*?)\s*-->\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;

export function parseBlocks(text: string): Block[] {
	return blocksOf(text.replace(/\r\n?/g, '\n').split('\n'), 0, 0);
}

function attributes(list: string): Record<string, string> {
	const out: Record<string, string> = {};
	const re = /([\w-]+)=(?:"((?:\\.|[^"\\])*)"|(\S+))/g;
	for (let m = re.exec(list); m; m = re.exec(list)) {
		out[m[1]] = m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1') : m[3];
	}
	return out;
}

function splitRow(line: string): string[] {
	const cells: string[] = [];
	let cell = '';
	const s = line.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1');
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '\\' && s[i + 1] === '|') {
			cell += '|';
			i++;
		} else if (s[i] === '|') {
			cells.push(cell.trim());
			cell = '';
		} else {
			cell += s[i];
		}
	}
	cells.push(cell.trim());
	return cells;
}

function blocksOf(lines: string[], base: number, depth: number): Block[] {
	const out: Block[] = [];
	let plot: { attrs: Record<string, string>; line: number } | undefined;
	let i = 0;
	/** The lines of a block that began at `from` and ends here. */
	const span = (from: number) => ({ line: base + from, endLine: base + i - 1 });

	const startsBlock = (at: number) => {
		const l = lines[at];
		return FENCE.test(l) || RULE.test(l) || HEADING.test(l) || /^ {0,3}>/.test(l) || COMMENT_START.test(l)
			// Only a list that starts at 1 may interrupt a paragraph (CommonMark).
			|| /^ {0,3}([-*+]|1[.)]) +\S/.test(l)
			|| isTable(at);
	};
	const isTable = (at: number) => lines[at].includes('|') && at + 1 < lines.length && TABLE_RULE.test(lines[at + 1])
		&& lines[at + 1].includes('-') && splitRow(lines[at]).length === splitRow(lines[at + 1]).length;

	while (i < lines.length) {
		const line = lines[i];
		const from = i;
		if (line.trim() === '') {
			i++;
			continue;
		}

		if (INDENT.test(line)) {
			while (i < lines.length && (lines[i].trim() === '' || INDENT.test(lines[i]))) {
				i++;
			}
			while (lines[i - 1].trim() === '') {
				i--;
			}
			out.push({ t: 'code', info: '', text: lines.slice(from, i).map(l => l.replace(INDENT, '')).join('\n'), ...span(from) });
			continue;
		}

		const fence = FENCE.exec(line);
		if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
			const close = new RegExp(`^ {0,3}${fence[2][0]}{${fence[2].length},}\\s*$`);
			const body: string[] = [];
			i++;
			while (i < lines.length && !close.test(lines[i])) {
				body.push(lines[i].replace(new RegExp(`^ {0,${fence[1].length}}`), ''));
				i++;
			}
			i++;
			out.push({ t: 'code', info: fence[3].trim(), text: body.join('\n'), ...span(from) });
			continue;
		}

		if (COMMENT_START.test(line)) {
			const m = PLOT.exec(line);
			while (i < lines.length && !lines[i].includes('-->')) {
				i++;
			}
			i++;
			if (m) {
				plot = { attrs: attributes(m[1]), line: i };
			}
			continue;
		}

		if (RULE.test(line)) {
			i++;
			out.push({ t: 'rule', ...span(from) });
			continue;
		}

		const heading = HEADING.exec(line);
		if (heading) {
			i++;
			out.push({ t: 'heading', level: heading[1].length, kids: parseInline(heading[2]), ...span(from) });
			continue;
		}

		if (/^ {0,3}>/.test(line)) {
			const body: string[] = [];
			while (i < lines.length && lines[i].trim() !== '' && (/^ {0,3}>/.test(lines[i]) || !startsBlock(i))) {
				body.push(lines[i].replace(/^ {0,3}> ?/, ''));
				i++;
			}
			out.push({ t: 'quote', blocks: depth < 8 ? blocksOf(body, base + from, depth + 1) : [], ...span(from) });
			continue;
		}

		const bullet = BULLET.exec(line);
		if (bullet && depth < 8) {
			const kind = bullet[2].slice(-1);
			const list: Extract<Block, { t: 'list' }> = { t: 'list', ordered: /\d/.test(bullet[2]), start: parseInt(bullet[2], 10) || 1, loose: false, items: [], line: 0, endLine: 0 };
			while (i < lines.length) {
				const m = BULLET.exec(lines[i]);
				if (!m || m[2].slice(-1) !== kind || RULE.test(lines[i])) {
					break;
				}
				const spaces = m[3].length > 4 || m[4] === '' ? 1 : m[3].length;
				const indent = m[1].length + m[2].length + spaces;
				const itemFrom = i;
				const body = [lines[i].slice(Math.min(indent, lines[i].length))];
				i++;
				while (i < lines.length) {
					if (lines[i].trim() === '') {
						let next = i;
						while (next < lines.length && lines[next].trim() === '') {
							next++;
						}
						if (next < lines.length && lines[next].search(/\S/) >= indent) {
							body.push('');
							i++;
							continue;
						}
						break;
					}
					if (lines[i].search(/\S/) >= indent) {
						body.push(lines[i].slice(indent));
					} else if (body[body.length - 1] !== '' && !BULLET.test(lines[i]) && !startsBlock(i)) {
						body.push(lines[i].trim());
					} else {
						break;
					}
					i++;
				}
				const task = /^\[([ xX])\] +/.exec(body[0]);
				if (task) {
					body[0] = body[0].slice(task[0].length);
				}
				const blocks = blocksOf(body, base + itemFrom, depth + 1);
				list.items.push({ checked: task ? task[1] !== ' ' : undefined, blocks });
				let next = i;
				while (next < lines.length && lines[next].trim() === '') {
					next++;
				}
				const following = next < lines.length ? BULLET.exec(lines[next]) : null;
				if (next > i && following && following[2].slice(-1) === kind) {
					list.loose = true;
					i = next;
				}
			}
			out.push({ ...list, ...span(from) });
			continue;
		}

		if (isTable(i)) {
			const align = splitRow(lines[i + 1]).map((c): Align => c.startsWith(':') ? (c.endsWith(':') ? 'center' : 'left') : c.endsWith(':') ? 'right' : undefined);
			const head = splitRow(line).map(parseInline);
			const rows: Inline[][][] = [];
			i += 2;
			while (i < lines.length && lines[i].trim() !== '' && (lines[i].includes('|') || !startsBlock(i))) {
				const cells = splitRow(lines[i]).slice(0, head.length).map(parseInline);
				while (cells.length < head.length) {
					cells.push([]);
				}
				rows.push(cells);
				i++;
			}
			// "Directly after": the comment line, with no more than blank lines between.
			const attrs = plot && lines.slice(plot.line, from).every(l => l.trim() === '') ? plot.attrs : undefined;
			out.push({ t: 'table', align, head, rows, plot: attrs, ...span(from) });
			continue;
		}

		const para: string[] = [];
		while (i < lines.length && lines[i].trim() !== '' && (i === from || !startsBlock(i))) {
			para.push(lines[i]);
			i++;
		}
		const kids = parseInline(para.map((l, n) => n === para.length - 1 ? l.trim() : l.replace(/^\s+/, '')).join('\n'));
		if (kids.length > 0) {
			out.push({ t: 'para', kids, ...span(from) });
		}
	}
	return out;
}

const HTML_TAG = /^<\/?([a-zA-Z][\w-]*)(\s[^<>]*)?\/?>/;
const HTML_KEEP: Record<string, 'strong' | 'em' | 'kbd' | 'sub' | 'sup' | 'del' | 'code'> = {
	b: 'strong', strong: 'strong', i: 'em', em: 'em', kbd: 'kbd', sub: 'sub', sup: 'sup', del: 'del', s: 'del', code: 'code',
};
const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;

interface Run { t: 'run'; ch: string; n: number; open: boolean; close: boolean }

export function parseInline(src: string): Inline[] {
	return inline(src, 0);
}

function inline(src: string, depth: number): Inline[] {
	const out: (Inline | Run)[] = [];
	let text = '';
	const flush = () => {
		if (text) {
			out.push({ t: 'text', text });
			text = '';
		}
	};
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		const rest = src.slice(i, i + 2);
		if (c === '\\' && i + 1 < src.length) {
			if (src[i + 1] === '\n') {
				flush();
				out.push({ t: 'br' });
			} else if (/[!-/:-@[-`{-~]/.test(src[i + 1])) {
				text += src[i + 1];
			} else {
				text += c + src[i + 1];
			}
			i += 2;
			continue;
		}
		if (c === '`') {
			const ticks = /^`+/.exec(src.slice(i))![0];
			let end = src.indexOf(ticks, i + ticks.length);
			while (end !== -1 && (src[end + ticks.length] === '`' || src[end - 1] === '`')) {
				let k = end;
				while (src[k] === '`') {
					k++;
				}
				end = src.indexOf(ticks, k);
			}
			if (end === -1) {
				text += ticks;
				i += ticks.length;
				continue;
			}
			let body = src.slice(i + ticks.length, end).replace(/\n/g, ' ');
			if (/^ .*\S.* $|^ `.*` $/.test(body)) {
				body = body.slice(1, -1);
			}
			flush();
			out.push({ t: 'code', text: body });
			i = end + ticks.length;
			continue;
		}
		if (c === '\n') {
			const hard = / {2,}$/.test(text);
			text = text.replace(/ +$/, '');
			if (hard) {
				flush();
				out.push({ t: 'br' });
			} else {
				text += '\n';
			}
			i++;
			continue;
		}
		if (depth < 12 && (c === '[' || rest === '![')) {
			const link = readLink(src, c === '!' ? i + 1 : i);
			if (link) {
				flush();
				out.push(c === '!'
					? { t: 'image', src: link.href, alt: link.label }
					: { t: 'link', href: link.href, title: link.title, kids: inline(link.label, depth + 1) });
				i = link.end;
				continue;
			}
		}
		if (c === '<') {
			const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/.exec(src.slice(i));
			if (auto) {
				flush();
				out.push({ t: 'link', href: auto[1], kids: [{ t: 'text', text: auto[1] }] });
				i += auto[0].length;
				continue;
			}
			if (src.startsWith('<!--', i)) {
				const end = src.indexOf('-->', i);
				i = end === -1 ? src.length : end + 3;
				continue;
			}
			const tag = HTML_TAG.exec(src.slice(i));
			if (tag) {
				const name = tag[1].toLowerCase();
				const keep = HTML_KEEP[name];
				if (name === 'br') {
					flush();
					out.push({ t: 'br' });
				} else if (keep && !tag[0].startsWith('</')) {
					const end = src.toLowerCase().indexOf(`</${name}>`, i);
					if (end !== -1 && depth < 12) {
						flush();
						const inner = src.slice(i + tag[0].length, end);
						out.push(keep === 'code' ? { t: 'code', text: unescapeEntities(inner) } : { t: keep, kids: inline(inner, depth + 1) });
						i = end + name.length + 3;
						continue;
					}
				}
				i += tag[0].length;
				continue;
			}
		}
		if (c === 'h' && !/\w$/.test(text)) {
			const url = /^https?:\/\/[^\s<>`]+/.exec(src.slice(i));
			if (url) {
				let href = url[0].replace(/[.,;:!?'"*_~]+$/, '');
				while (href.endsWith(')') && href.split(')').length > href.split('(').length) {
					href = href.slice(0, -1);
				}
				flush();
				out.push({ t: 'link', href, kids: [{ t: 'text', text: href }] });
				i += href.length;
				continue;
			}
		}
		if (c === '*' || c === '_' || rest === '~~') {
			let n = 0;
			while (src[i + n] === c) {
				n++;
			}
			const before = i === 0 ? ' ' : src[i - 1];
			const after = src[i + n] ?? ' ';
			const left = !/\s/.test(after) && (!PUNCT.test(after) || /\s/.test(before) || PUNCT.test(before));
			const right = !/\s/.test(before) && (!PUNCT.test(before) || /\s/.test(after) || PUNCT.test(after));
			flush();
			out.push({
				t: 'run', ch: c, n,
				open: c === '_' ? left && (!right || PUNCT.test(before)) : left,
				close: c === '_' ? right && (!left || PUNCT.test(after)) : right,
			});
			i += n;
			continue;
		}
		if (c === '&') {
			const m = /^&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|\w{2,8});/.exec(src.slice(i));
			if (m) {
				text += unescapeEntities(m[0]);
				i += m[0].length;
				continue;
			}
		}
		text += c;
		i++;
	}
	flush();
	return emphasis(out);
}

function unescapeEntities(s: string): string {
	const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0', rarr: '\u2192', larr: '\u2190', hellip: '…', mdash: '\u2014', ndash: '\u2013', middot: '\u00b7', times: '\u00d7' };
	return s.replace(/&(?:#(\d+)|#[xX]([\da-fA-F]+)|(\w+));/g, (all, dec, hex, name) => {
		if (name) {
			return named[name] ?? all;
		}
		const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
	});
}

function readLink(src: string, at: number): { label: string; href: string; title?: string; end: number } | undefined {
	let depth = 0;
	let i = at;
	for (; i < src.length; i++) {
		if (src[i] === '\\') {
			i++;
		} else if (src[i] === '`') {
			const end = src.indexOf('`', i + 1);
			if (end !== -1) {
				i = end;
			}
		} else if (src[i] === '[') {
			depth++;
		} else if (src[i] === ']' && --depth === 0) {
			break;
		}
	}
	if (i >= src.length || src[i + 1] !== '(') {
		return undefined;
	}
	const m = /^\(\s*(?:<([^<>\n]*)>|((?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*))(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)/.exec(src.slice(i + 1));
	if (!m) {
		return undefined;
	}
	return { label: src.slice(at + 1, i), href: (m[1] ?? m[2]).replace(/\\([!-/:-@[-`{-~])/g, '$1'), title: m[3] ?? m[4], end: i + 1 + m[0].length };
}

/** Pair up emphasis runs, innermost first, after CommonMark. */
function emphasis(nodes: (Inline | Run)[]): Inline[] {
	for (let c = 0; c < nodes.length; c++) {
		const close = nodes[c];
		if (close.t !== 'run' || !close.close || close.n === 0) {
			continue;
		}
		for (let o = c - 1; o >= 0; o--) {
			const open = nodes[o];
			if (open.t !== 'run' || open.ch !== close.ch || !open.open || open.n === 0) {
				continue;
			}
			if ((open.close || close.open) && (open.n + close.n) % 3 === 0 && (open.n % 3 !== 0 || close.n % 3 !== 0)) {
				continue;
			}
			const use = open.n >= 2 && close.n >= 2 ? 2 : 1;
			if (close.ch === '~' && use === 1) {
				break;
			}
			const kids = plain(nodes.slice(o + 1, c));
			const node: Inline = { t: close.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em', kids };
			open.n -= use;
			close.n -= use;
			nodes.splice(o + 1, c - o - 1, node);
			// `close` now sits right after the new node; look at it again if any of it is left.
			c = close.n > 0 ? o + 1 : o + 2;
			break;
		}
	}
	return plain(nodes);
}

function plain(nodes: (Inline | Run)[]): Inline[] {
	const out: Inline[] = [];
	for (const n of nodes) {
		const node: Inline = n.t === 'run' ? { t: 'text', text: n.ch.repeat(n.n) } : n;
		const last = out[out.length - 1];
		if (node.t === 'text') {
			if (node.text === '') {
				continue;
			}
			if (last?.t === 'text') {
				out[out.length - 1] = { t: 'text', text: last.text + node.text };
				continue;
			}
		}
		out.push(node);
	}
	return out;
}

export function inlineText(kids: Inline[]): string {
	return kids.map(k => {
		switch (k.t) {
			case 'text':
			case 'code': return k.text;
			case 'br': return ' ';
			case 'image': return k.alt;
			default: return inlineText(k.kids);
		}
	}).join('').replace(/\n/g, ' ');
}

export function blockText(b: Block): string {
	switch (b.t) {
		case 'para':
		case 'heading': return inlineText(b.kids);
		case 'code': return b.text;
		case 'list': return b.items.map(i => i.blocks.map(blockText).join(' ')).join('\n');
		case 'quote': return b.blocks.map(blockText).join('\n');
		case 'table': return [b.head, ...b.rows].map(r => r.map(inlineText).join('  ')).join('\n');
		case 'rule': return '';
	}
}

/** The first sentence of a paragraph, keeping code and emphasis. */
export function firstSentence(kids: Inline[]): Inline[] {
	const out: Inline[] = [];
	for (let i = 0; i < kids.length; i++) {
		const k = kids[i];
		if (k.t === 'text') {
			// A full stop, then a space and something that can start a sentence.
			const re = /[.!?…:](?=["'\u201d\u2019)\]]*(\s|$))/g;
			for (let m = re.exec(k.text); m; m = re.exec(k.text)) {
				const before = k.text.slice(0, m.index + 1);
				const after = k.text.slice(m.index + 1).replace(/^["'\u201d\u2019)\]]*\s*/, '');
				const abbreviation = /(?:\b(?:e\.g|i\.e|cf|vs|etc|resp|approx|Fig|Sec|No)|\b[A-Z])\.$/.test(before);
				const next = after || (kids[i + 1] ? inlineText(kids.slice(i + 1)).trim() : '');
				if (!abbreviation && (next === '' || !/^[a-z]/.test(next) || kids[i + 1]?.t === 'code' && after === '')) {
					const closing = /^["'\u201d\u2019)\]]*/.exec(k.text.slice(m.index + 1))![0];
					out.push({ t: 'text', text: before.replace(/:$/, '.') + closing });
					return out;
				}
			}
		} else if (k.t === 'br') {
			return out;
		}
		out.push(k);
	}
	return out;
}

export interface LinkActions {
	/** True when the link is dealt with, false when the browser should follow it. */
	follow(href: string): boolean;
}

export function renderInline(kids: Inline[], links?: LinkActions): DocumentFragment {
	const out = document.createDocumentFragment();
	for (const k of kids) {
		switch (k.t) {
			case 'text':
				out.append(k.text);
				break;
			case 'code': {
				const el = document.createElement('code');
				// Long names may break after a dot, slash or underscore.
				k.text.split(/(?<=[./_])(?=\w)/).forEach((part, n) => {
					if (n > 0) {
						el.append(document.createElement('wbr'));
					}
					el.append(part);
				});
				out.append(el);
				break;
			}
			case 'br':
				out.append(document.createElement('br'));
				break;
			case 'image': {
				if (/^https:\/\//.test(k.src)) {
					const img = document.createElement('img');
					img.src = k.src;
					img.alt = k.alt;
					img.loading = 'lazy';
					out.append(img);
				} else {
					out.append(k.alt);
				}
				break;
			}
			case 'link': {
				const inner = renderInline(k.kids, undefined);
				// Browsers skip control characters and spaces in a scheme.
				if (!links || /^(?!https?:|mailto:)[a-z][a-z0-9+.-]*:/i.test(k.href.replace(/[\0- ]/g, ''))) {
					out.append(inner);
					break;
				}
				const a = document.createElement('a');
				a.href = k.href;
				a.target = '_blank';
				a.rel = 'noopener noreferrer';
				if (k.title) {
					a.title = k.title;
				}
				a.addEventListener('click', e => {
					if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
						if (links.follow(k.href)) {
							e.preventDefault();
						}
					}
				});
				a.append(inner);
				out.append(a);
				break;
			}
			default: {
				const el = document.createElement(k.t);
				el.append(renderInline(k.kids, links));
				out.append(el);
			}
		}
	}
	return out;
}

/** Render prose blocks; `special` may take over a block (code, tables). */
export function renderBlocks(blocks: Block[], links: LinkActions | undefined, special?: (b: Block) => Node | undefined): DocumentFragment {
	const out = document.createDocumentFragment();
	for (const b of blocks) {
		const own = special?.(b);
		if (own) {
			out.append(own);
			continue;
		}
		switch (b.t) {
			case 'para': {
				const p = document.createElement('p');
				p.append(renderInline(b.kids, links));
				out.append(p);
				break;
			}
			case 'heading': {
				const p = document.createElement('p');
				const strong = document.createElement('strong');
				strong.append(renderInline(b.kids, links));
				p.append(strong);
				out.append(p);
				break;
			}
			case 'code': {
				const pre = document.createElement('pre');
				pre.textContent = b.text;
				out.append(pre);
				break;
			}
			case 'list': {
				const list = document.createElement(b.ordered ? 'ol' : 'ul');
				if (b.ordered && b.start !== 1) {
					(list as HTMLOListElement).start = b.start;
				}
				for (const item of b.items) {
					const li = document.createElement('li');
					if (item.checked !== undefined) {
						li.className = 'ctr-task';
						li.append(item.checked ? '\u2611 ' : '\u2610 ');
					}
					const only = item.blocks[0];
					if (!b.loose && only?.t === 'para') {
						li.append(renderInline(only.kids, links), renderBlocks(item.blocks.slice(1), links, special));
					} else {
						li.append(renderBlocks(item.blocks, links, special));
					}
					list.append(li);
				}
				out.append(list);
				break;
			}
			case 'quote': {
				const q = document.createElement('blockquote');
				q.append(renderBlocks(b.blocks, links, special));
				out.append(q);
				break;
			}
			case 'table':
				out.append(renderTable(b, links));
				break;
			case 'rule':
				out.append(document.createElement('hr'));
				break;
		}
	}
	return out;
}

export function renderTable(b: TableBlock, links?: LinkActions): HTMLElement {
	const table = document.createElement('table');
	const section = (tag: 'thead' | 'tbody', rows: Inline[][][], cell: 'th' | 'td') => {
		const s = document.createElement(tag);
		for (const r of rows) {
			const tr = document.createElement('tr');
			r.forEach((c, i) => {
				const td = document.createElement(cell);
				if (cell === 'th') {
					td.setAttribute('scope', 'col');
				}
				if (b.align[i]) {
					td.style.textAlign = b.align[i]!;
				}
				td.append(renderInline(c, links));
				tr.append(td);
			});
			s.append(tr);
		}
		table.append(s);
	};
	section('thead', [b.head], 'th');
	section('tbody', b.rows, 'td');
	const wrap = document.createElement('div');
	wrap.className = 'ctr-table';
	wrap.append(table);
	return wrap;
}
