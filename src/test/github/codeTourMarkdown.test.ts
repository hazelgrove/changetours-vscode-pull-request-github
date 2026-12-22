/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { default as assert } from 'assert';
import { parseCodeTourMarkdown, serializeCodeTourMarkdown, TourGroupNode, TourNode, TourTextNode } from '../../github/codeTourMarkdown';

const FRONTMATTER = ['---', 'schemaVersion: 1', 'prNumber: 1', 'prOwner: o', 'prRepo: r', '---'];

const HUNK = [
	'<details open>',
	'<summary><code>a.ts</code> · x</summary>',
	'',
	'<!-- changetour:hunk file=a.ts -->',
	'',
	'```diff',
	'@@ -1 +1 @@',
	'-a',
	'+b',
	'```',
	'',
	'</details>',
];

function parse(...body: string[]) {
	return parseCodeTourMarkdown([...FRONTMATTER, '# Title', '', ...body].join('\n'));
}

function shape(nodes: TourNode[]): unknown[] {
	return nodes.map(n => n.type === 'group' ? [n.title, shape(n.children)] : n.type);
}

describe('codeTourMarkdown', () => {
	describe('fenced code blocks in the narration', () => {
		it('does not read a comment line inside a fence as a heading', () => {
			const code = ['```hazel live', '# a comment #', 'let x = 1 in x', '```'];
			const doc = parse('## Design', '', 'For example:', '', ...code, '', 'And so on.', '', ...HUNK);
			assert.deepStrictEqual(shape(doc.children), [['Design', ['text', 'hunk']]]);
			const text = (doc.children[0] as TourGroupNode).children[0] as TourTextNode;
			assert.strictEqual(text.content, ['For example:', '', ...code, '', 'And so on.'].join('\n'));
			assert.strictEqual(text.sourceStartLine, 11);
			assert.strictEqual(text.sourceEndLine, 18);
		});

		it('does not take the title from a fence', () => {
			const doc = parseCodeTourMarkdown([...FRONTMATTER, '```sh', '# install', '```', '# Title'].join('\n'));
			assert.strictEqual(doc.title, 'Title');
		});

		it('keeps hunks and directives inside a fence as text', () => {
			const doc = parse('````', ...HUNK, ':::hunk file=a.ts', '<!-- changetour:excluded-section -->', '````', '', '## After');
			assert.deepStrictEqual(shape(doc.children), ['text', ['After', []]]);
		});

		it('closes a fence only with the same character, at least as long and without an info string', () => {
			const doc = parse('~~~~ sh', '# one', '~~~', '```', '# two', '~~~~ sh', '# three', '~~~~', '## After');
			assert.deepStrictEqual(shape(doc.children), ['text', ['After', []]]);
		});

		it('treats a fence that is never closed as ordinary text', () => {
			const doc = parse('```', 'text', '', '## After');
			assert.deepStrictEqual(shape(doc.children), ['text', ['After', []]]);
		});

		it('does not take inline code for a fence', () => {
			const doc = parse('```x``` is code', '', '## Between', '', '```', '# c', '```');
			assert.deepStrictEqual(shape(doc.children), ['text', ['Between', ['text']]]);
		});

		it('survives a round trip', () => {
			const doc = parse('## Design', '', '```hazel', '# a comment #', '```', '', ...HUNK);
			const again = parseCodeTourMarkdown(serializeCodeTourMarkdown(doc));
			assert.deepStrictEqual(shape(again.children), shape(doc.children));
		});
	});
});
