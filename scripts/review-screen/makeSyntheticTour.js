/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Writes a made-up tour for trying the review screen at size: 600 hunks in
// about 200 files, 20,000 lines, large new files, and hunks that stand in
// several sections with different lines highlighted. Always the same output.
//
//   node scripts/review-screen/makeSyntheticTour.js out.changetour.md [--pushed]
//
// `--pushed` is the same tour after another push: every tenth hunk is edited,
// and most others have moved down.

const fs = require('fs');

function make({ hunks: wanted = 600, pushed = false } = {}) {
	let seed = 7;
	const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
	const pick = list => list[rnd(list.length)];
	const nouns = ['Token', 'Scope', 'Lens', 'Cursor', 'Frame', 'Batch', 'Ledger', 'Route', 'Patch', 'Signal', 'Query', 'Cell', 'Index', 'Proof', 'Shard', 'Bound'];
	const verbs = ['merge', 'resolve', 'fold', 'trace', 'commit', 'project', 'normalize', 'split', 'lift', 'check'];
	const kinds = [
		{ ext: 're', line: (a, b, n) => pick([`let ${a} = (~${b}: ${pick(nouns)}.t, x) => ${a}_${n}(~${b}, x);`, `| ${pick(nouns)}(${b}) => Some(${a}(${b}, ${n}))`, `  /* ${a} keeps ${b} sorted */`, `  switch (${b}) {`, `  };`, `  let+ ${b} = ${pick(nouns)}.${a}(~limit=${n}, "${b}");`, '']) },
		{ ext: 'ml', line: (a, b, n) => pick([`let ${a} ?(${b} = ${n}) x = ${pick(nouns)}.${a} ~${b} x`, `  | ${pick(nouns)} ${b} -> ${a} ${b} ${n}`, `  (* ${a}: ${b} must not be empty *)`, `  let open ${pick(nouns)} in`, `  match ${b} with`, '']) },
		{ ext: 'ts', line: (a, b, n) => pick([`export function ${a}${n}(${b}: ${pick(nouns)}): ${pick(nouns)}[] {`, `\treturn ${b}.${a}(${n}, '${b}');`, `\t// ${a} runs before ${b}`, `\tconst ${b}${n} = await ${a}(\`${b} \${${n}}\`);`, '}', '']) },
	];
	const files = Array.from({ length: Math.round(wanted / 3) }, (_, i) => {
		const kind = i % 7 === 0 ? kinds[2] : i % 3 === 0 ? kinds[1] : kinds[0];
		const name = `${pick(nouns)}${pick(nouns)}${i}`;
		return { kind, path: i % 6 === 5 ? `test/${name.toLowerCase()}/Test_${name}.${kind.ext}` : `src/${pick(['core', 'web', 'lang/statics', 'lang/dynamics', 'util'])}/${name}.${kind.ext}`, next: 1 };
	});
	const code = (f, n) => f.kind.line(pick(verbs), pick(nouns).toLowerCase(), n);
	let count = 0;
	const hunk = (f, size) => {
		const id = count++;
		const start = f.next;
		const lines = [];
		let o = 0;
		let n = 0;
		const fresh = size > 200;
		if (!fresh) {
			for (let i = 0; i < 3; i++) { lines.push(' ' + code(f, i)); o++; n++; }
		}
		for (let i = 0; i < size; i++) {
			const r = rnd(10);
			const text = code(f, i);
			if (!fresh && r < 2) { lines.push(' ' + text); o++; n++; } else if (!fresh && r < 5) {
				lines.push('-' + text, '+' + text.replace(/\w+/, m => m + '2')); o++; n++;
			} else { lines.push('+' + text); n++; }
		}
		if (!fresh) {
			for (let i = 0; i < 3; i++) { lines.push(' ' + code(f, i)); o++; n++; }
		}
		// After the push: this hunk was edited, or something above moved it.
		if (pushed && id % 10 === 3) { lines.splice(4, 0, '+pushed_afterwards();'); n++; }
		const at = start + (pushed && id % 10 !== 5 ? 12 : 0);
		f.next = start + n + 20 + rnd(80);
		return { file: f.path, at, n, header: `@@ -${fresh ? '0,0' : `${start},${o}`} +${at},${n} @@`, lines };
	};
	const block = (h, highlights, summary) => [
		'<details open>', `<summary><code>${h.file}</code> · ${summary || 'change'}</summary>`, '',
		`<!-- changetour:hunk file=${h.file}${highlights ? ` highlights=${highlights}` : ''}${summary ? ` summary="${summary}"` : ''} -->`, '',
		'```diff', h.header, ...h.lines, '```', '', '</details>', '',
	];
	const point = (h, share) => {
		const from = h.at + Math.floor(h.n * share);
		return `new:${from}-${Math.min(h.at + h.n - 1, from + 6)}`;
	};
	const sentence = () => `${pick(['The', 'Every', 'A'])} \`${pick(nouns)}\` now ${pick(['owns', 'refers to', 'is indexed by', 'can outlive'])} its ${pick(nouns).toLowerCase()}, so that \`${pick(verbs)}\` ${pick(['never has to look twice', 'can stop early', 'sees each one once', 'is total'])}. ${pick(['The alternative was a second pass, which costs a traversal per edit.', 'Check that nothing else relies on the old order.', 'Would a phantom type be clearer here?', 'The types already force the rest.'])}`;

	const out = ['---', 'schemaVersion: 1', 'prNumber: 9999', 'prOwner: example', 'prRepo: synthetic', 'baseSha: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', `headSha: ${(pushed ? 'c' : 'b').repeat(40)}`, '---', '# A made-up change of six hundred hunks', '', sentence(), '', sentence(), ''];
	const kept = [];
	let shown = 0;
	let s = 0;
	let fileAt = 0;
	while (shown < wanted) {
		out.push(`## ${++s}. ${pick(nouns)} and ${pick(nouns).toLowerCase()}${s % 9 === 0 ? ' <!-- collapsed -->' : ''}`, '', sentence(), '');
		for (let sub = 1; sub <= 3 && shown < wanted; sub++) {
			out.push(`### ${s}.${sub} ${pick(['Merge', 'Resolve', 'Trace', 'Lift', 'Split'])} the ${pick(nouns).toLowerCase()}`, '');
			for (let p = 0; p < 3 && shown < wanted; p++) {
				out.push(sentence(), ...(rnd(3) === 0 ? ['', sentence()] : []), '');
				const n = 1 + rnd(5);
				for (let i = 0; i < n && shown < wanted; i++) {
					if (kept.length > 8 && rnd(8) === 0) {
						const h = pick(kept);
						out.push(...block(h, point(h, rnd(80) / 100), 'The same hunk, other lines'));
					} else {
						const f = files[fileAt++ % files.length];
						const h = hunk(f, count % 60 === 7 ? 300 + rnd(300) : count % 12 === 4 ? 60 + rnd(40) : 1 + rnd(14));
						if (h.n > 40 && (h.n < 200 || rnd(3) === 0)) { kept.push(h); }
						out.push(...block(h, h.n > 40 && rnd(3) > 0 ? point(h, 0.3) : undefined, rnd(3) === 0 ? sentence().split('.')[0].replace(/"/g, '') : undefined));
					}
					shown++;
				}
			}
		}
	}
	out.push('<!-- changetour:excluded-section -->', '', '<!-- changetour:exclude file="package-lock.json" reason="generated" -->', '<!-- changetour:exclude file="**/*.snap" reason="recorded output of the tests above" -->', '');
	return out.join('\n');
}

module.exports = { make };

if (require.main === module) {
	const [path] = process.argv.slice(2).filter(a => !a.startsWith('--'));
	if (!path) {
		console.error('Usage: node makeSyntheticTour.js <out.changetour.md> [--pushed]');
		process.exit(2);
	}
	fs.writeFileSync(path, make({ pushed: process.argv.includes('--pushed') }));
}
