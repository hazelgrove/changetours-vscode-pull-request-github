/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Syntax colours for common languages: a line tokenizer driven by a few facts
 * per language. It knows words, strings, comments and numbers, not grammar.
 * That is enough to read a diff by, and costs a few kilobytes.
 */

/** k keyword, s string, c comment, n number, t type or constructor, p property */
export type TokenKind = '' | 'k' | 's' | 'c' | 'n' | 't' | 'p';
export type Token = [TokenKind, string];

interface Language {
	keywords: Set<string>;
	line?: string[];
	block?: [string, string];
	nested?: boolean;
	/** Quotes of strings that end with the line. */
	quotes?: string;
	/** Quotes of strings that may run over several lines. */
	long?: string[];
	/** `'a` is a type variable and `'x'` a character. */
	tick?: boolean;
	/** Capitalised words are types, modules or constructors. */
	upper?: boolean;
	/** A string or word before a colon is a property. */
	props?: boolean;
	ignoreCase?: boolean;
	/** More characters that belong to words. */
	word?: string;
}

const w = (s: string) => new Set(s.split(' '));

const C_LIKE = { line: ['//'], block: ['/*', '*/'] as [string, string], quotes: '"\'', upper: true };
const JS: Language = {
	...C_LIKE, long: ['`'], word: '$',
	keywords: w('abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let namespace new null of override private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield any boolean never number object string symbol unknown'),
};
const ML_WORDS = 'and as assert begin class constraint do done downto else end exception external false for fun function functor if in include inherit initializer lazy let match method module mutable new nonrec object of open or private rec sig struct then to true try type val virtual when while with';
const PYTHON: Language = {
	line: ['#'], quotes: '"\'', long: ['"""', '\'\'\''], upper: true,
	keywords: w('and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield'),
};
const SHELL: Language = {
	line: ['#'], long: ['"', '\''], word: '-',
	keywords: w('case do done elif else esac export fi for function if in local readonly return set shift source then trap unset until while'),
};

const LANGUAGES: Record<string, Language> = {
	javascript: JS,
	reason: {
		...C_LIKE, quotes: '"', nested: true, tick: true, word: '\'',
		keywords: w(`${ML_WORDS} switch pri pub esfun ref`),
	},
	ocaml: { keywords: w(ML_WORDS), block: ['(*', '*)'], nested: true, long: ['"'], tick: true, upper: true, word: '\'' },
	hazel: {
		keywords: w('let in type fun fix if then else case end test hide eval use of true false module typfun poly rec forall exists and Int Float Bool String'),
		block: ['#', '#'], long: ['"'], upper: true, word: '\'',
	},
	json: { keywords: w('true false null'), line: ['//'], quotes: '"', props: true },
	css: { keywords: w('@media @import @supports @keyframes @layer @font-face !important'), block: ['/*', '*/'], quotes: '"\'', props: true, word: '-@!' },
	python: PYTHON,
	shell: SHELL,
	ruby: { line: ['#'], quotes: '"\'', upper: true, keywords: w('alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require') },
	rust: { ...C_LIKE, quotes: '"', nested: true, tick: true, keywords: w('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while') },
	go: { ...C_LIKE, long: ['`'], keywords: w('break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var') },
	c: { ...C_LIKE, word: '#', keywords: w('#define #elif #else #endif #if #ifdef #ifndef #include #pragma auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long namespace new noexcept nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while') },
	java: { ...C_LIKE, long: ['"""'], word: '@$', keywords: w('abstract as base boolean break byte case catch char class companion const continue data default defer do double else enum extends extension final finally float for fun func guard if implements import in init instanceof int interface internal is let long namespace new null nil object open out override package private protected protocol public readonly record return sealed self short static string struct super switch this throw throws true false try typealias using val var virtual void volatile when where while') },
	haskell: { line: ['--'], block: ['{-', '-}'], nested: true, quotes: '"', tick: true, upper: true, word: '\'', keywords: w('as case class data default deriving do else family forall foreign hiding if import in infix infixl infixr instance let module newtype of qualified then type where') },
	lisp: { line: [';'], long: ['"'], word: '-_:!?*%.', keywords: w('define defun if lambda let library name libraries executable executables rule action deps targets modules preprocess flags public_name test tests') },
	yaml: { line: ['#'], quotes: '"\'', props: true, word: '-', keywords: w('true false null yes no on off') },
	toml: { line: ['#'], quotes: '"\'', long: ['"""'], keywords: w('true false') },
	sql: { line: ['--'], block: ['/*', '*/'], quotes: '"\'', ignoreCase: true, keywords: w('add all alter and as asc between by case check column constraint create cross default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null on or order outer primary references right select set table then union unique update values view when where with') },
	html: { block: ['<!--', '-->'], quotes: '"', keywords: w('') },
};

const BY_NAME: Record<string, string> = {
	js: 'javascript', jsx: 'javascript', ts: 'javascript', tsx: 'javascript', mjs: 'javascript', cjs: 'javascript', mts: 'javascript', cts: 'javascript', typescript: 'javascript',
	re: 'reason', rei: 'reason', reasonml: 'reason', rescript: 'reason', res: 'reason',
	ml: 'ocaml', mli: 'ocaml', mll: 'ocaml', mly: 'ocaml', eliom: 'ocaml', sml: 'ocaml', fs: 'ocaml',
	hz: 'hazel', hazel: 'hazel', jsonc: 'json', json5: 'json', scss: 'css', less: 'css', py: 'python', pyi: 'python',
	sh: 'shell', bash: 'shell', zsh: 'shell', makefile: 'shell', dockerfile: 'shell', rb: 'ruby', rs: 'rust',
	h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', kt: 'java', kts: 'java', cs: 'java', swift: 'java', scala: 'java',
	hs: 'haskell', lhs: 'haskell', dune: 'lisp', 'dune-project': 'lisp', opam: 'yaml', el: 'lisp', clj: 'lisp', scm: 'lisp', rkt: 'lisp',
	yml: 'yaml', htm: 'html', xml: 'html', svg: 'html', vue: 'html', graphql: 'java', gql: 'java', proto: 'java',
};

/** The language for a file path, or for the first word of a fence. */
export function languageOf(name: string): string | undefined {
	const last = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
	const key = last.slice(last.lastIndexOf('.') + 1);
	const id = BY_NAME[key] ?? key;
	return Object.prototype.hasOwnProperty.call(LANGUAGES, id) ? id : undefined;
}

/** What is still open at the end of a line. */
export interface LineState {
	/** Closing delimiter we are looking for. */
	until?: string;
	kind: 's' | 'c';
	depth: number;
}

const START: LineState = { kind: 'c', depth: 0 };
const NUMBER = /^(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)\w*/;

export function tokenizeLine(id: string, line: string, state: LineState = START): { tokens: Token[]; state: LineState } {
	const lang = LANGUAGES[id];
	const tokens: Token[] = [];
	const push = (kind: TokenKind, text: string) => {
		const last = tokens[tokens.length - 1];
		if (last && last[0] === kind) {
			last[1] += text;
		} else if (text) {
			tokens.push([kind, text]);
		}
	};
	let { until, kind, depth } = state;
	let i = 0;
	/** Which of these signs starts where we are. */
	const signHere = (signs: string[] | undefined) => signs?.find(s => line.startsWith(s, i));
	const wordChar = (c: string | undefined) => c !== undefined && (/[\w$\u00c0-\uffff]/.test(c) && (c !== '$' || !!lang.word?.includes('$')) || !!lang.word?.includes(c));

	while (i < line.length) {
		if (until) {
			let j = i;
			let closed = false;
			while (j < line.length) {
				if (kind === 's' && line[j] === '\\') {
					j += 2;
				} else if (line.startsWith(until, j)) {
					j += until.length;
					if (--depth <= 0) {
						closed = true;
						break;
					}
				} else if (kind === 'c' && lang.nested && lang.block && line.startsWith(lang.block[0], j)) {
					depth++;
					j += lang.block[0].length;
				} else {
					j++;
				}
			}
			push(kind, line.slice(i, j));
			i = j;
			if (closed) {
				until = undefined;
			}
			continue;
		}
		const c = line[i];
		const lineComment = signHere(lang.line);
		if (lineComment && (lineComment !== '#' || i === 0 || /[\s;]/.test(line[i - 1]))) {
			push('c', line.slice(i));
			break;
		}
		if (lang.block && line.startsWith(lang.block[0], i)) {
			// In Hazel, comments open and close with the same sign, on one line.
			push('c', lang.block[0]);
			i += lang.block[0].length;
			if (lang.block[0] === lang.block[1]) {
				const end = line.indexOf(lang.block[1], i);
				push('c', end === -1 ? line.slice(i) : line.slice(i, end + 1));
				i = end === -1 ? line.length : end + 1;
			} else {
				until = lang.block[1];
				kind = 'c';
				depth = 1;
			}
			continue;
		}
		const long = signHere(lang.long);
		if (long) {
			push('s', long);
			i += long.length;
			until = long;
			kind = 's';
			depth = 1;
			continue;
		}
		if (lang.tick && c === '\'') {
			const char = /^'(?:\\.[^']*|[^'\\])'/.exec(line.slice(i));
			if (char) {
				push('s', char[0]);
				i += char[0].length;
			} else {
				const v = /^'\w+/.exec(line.slice(i));
				push(v ? 't' : '', v ? v[0] : c);
				i += v ? v[0].length : 1;
			}
			continue;
		}
		if (lang.quotes?.includes(c)) {
			let j = i + 1;
			while (j < line.length && line[j] !== c) {
				j += line[j] === '\\' ? 2 : 1;
			}
			j = Math.min(j + 1, line.length);
			push(lang.props && /^\s*:/.test(line.slice(j)) ? 'p' : 's', line.slice(i, j));
			i = j;
			continue;
		}
		if (/\d/.test(c)) {
			const m = NUMBER.exec(line.slice(i))![0];
			push('n', m);
			i += m.length;
			continue;
		}
		if (id === 'html' && c === '<') {
			const m = /^<\/?[\w:-]+/.exec(line.slice(i));
			if (m) {
				push('k', m[0]);
				i += m[0].length;
				continue;
			}
		}
		if (wordChar(c)) {
			let j = i + 1;
			while (wordChar(line[j])) {
				j++;
			}
			const word = line.slice(i, j);
			if (lang.props && /^\s*:(\s|$)/.test(line.slice(j)) && /^[\s{,;"-]*$/.test(line.slice(0, i))) {
				push('p', word);
			} else if (lang.keywords.has(lang.ignoreCase ? word.toLowerCase() : word) && line[i - 1] !== '.') {
				push('k', word);
			} else {
				push(lang.upper && /^[A-Z]/.test(word) ? 't' : '', word);
			}
			i = j;
			continue;
		}
		push('', c);
		i++;
	}
	return { tokens, state: { until, kind, depth } };
}

/**
 * The state a run of lines starts in. A hunk can begin inside a block comment;
 * it does when the first delimiter in it is a closing one.
 */
export function startState(id: string, lines: Iterable<string>): LineState {
	const block = LANGUAGES[id].block;
	if (block && block[0] !== block[1]) {
		for (const line of lines) {
			const open = line.indexOf(block[0]);
			const close = line.indexOf(block[1]);
			if (open !== -1 && (close === -1 || open < close)) {
				break;
			}
			if (close !== -1) {
				return { until: block[1], kind: 'c', depth: 1 };
			}
		}
	}
	return START;
}

/** Cut tokens at `[from, to)` and hand each piece to `emit`, saying whether it lies inside. */
export function splitTokens(tokens: Token[], from: number, to: number, emit: (kind: TokenKind, text: string, inside: boolean) => void): void {
	let at = 0;
	for (const [kind, text] of tokens) {
		const end = at + text.length;
		const a = Math.min(Math.max(from, at), end) - at;
		const b = Math.min(Math.max(to, at), end) - at;
		if (a > 0) {
			emit(kind, text.slice(0, a), false);
		}
		if (b > a) {
			emit(kind, text.slice(a, b), true);
		}
		if (b < text.length && Math.max(a, b) < text.length) {
			emit(kind, text.slice(Math.max(a, b)), false);
		}
		at = end;
	}
}
