/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Opens a tour in VS Code and looks at the review screen there.
//
//   npm run compile && npm run test:review-screen-vscode
//
// VSCODE is the VS Code to use, the program itself and not the shell script
// `code`; without it one is downloaded. EXTENSION is the folder of the built
// extension (default: this repository), PICTURES a folder for screenshots.
// On Linux without a screen it starts itself again under xvfb-run.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const root = path.join(__dirname, '..', '..');
const extension = path.resolve(process.env.EXTENSION || root);
const built = fs.existsSync(path.join(extension, 'dist', 'webview-code-tour-editor.js')) && fs.existsSync(path.join(extension, 'dist', 'extension.js'));
const ID = 'hannahpotter.changetours-vscode-pull-request-github';
const TOUR = '2339.changetour.md';

if (built && process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
	test('in VS Code, on a screen of its own', () => {
		const env = { ...process.env };
		// Or the tests in there would report to this process.
		delete env.NODE_TEST_CONTEXT;
		const { status, error } = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1600x1000x24', process.execPath, '--test', __filename], { stdio: 'inherit', env });
		assert.ifError(error);
		assert.strictEqual(status, 0);
	});
} else {
	inVSCode({ skip: built ? false : `not built: ${extension}` });
}

function inVSCode(options) {
	let app;
	let win;
	const problems = [];
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tour-in-vscode-'));
	const settings = path.join(dir, 'data', 'User', 'settings.json');
	const set = values => fs.writeFileSync(settings, JSON.stringify({
		'workbench.startupEditor': 'none', 'workbench.secondarySideBar.defaultVisibility': 'hidden', 'telemetry.telemetryLevel': 'off',
		'update.mode': 'none', 'extensions.autoCheckUpdates': false, 'chat.disableAIFeatures': true, ...values,
	}));

	before(async () => {
		if (options.skip) {
			return;
		}
		const executablePath = process.env.VSCODE || await require('@vscode/test-electron').downloadAndUnzipVSCode();
		fs.mkdirSync(path.dirname(settings), { recursive: true });
		set({ 'workbench.colorTheme': 'Default Dark Modern' });
		const work = path.join(dir, 'work');
		fs.mkdirSync(work);
		fs.copyFileSync(path.join(root, 'examples', TOUR), path.join(work, TOUR));
		const env = { ...process.env };
		delete env.ELECTRON_RUN_AS_NODE;
		const { _electron } = require(process.env.PLAYWRIGHT || 'playwright-core');
		app = await _electron.launch({
			executablePath, env,
			args: ['--no-sandbox', '--disable-gpu', '--disable-updates', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', `--enable-proposed-api=${ID}`,
				`--user-data-dir=${path.join(dir, 'data')}`, `--extensions-dir=${path.join(dir, 'extensions')}`, `--extensionDevelopmentPath=${extension}`, work],
		});
		win = await app.firstWindow();
		win.setDefaultTimeout(20000);
		win.on('pageerror', e => problems.push(String(e.stack)));
		win.on('console', m => /content security policy/i.test(m.text()) && /changetour|ctr-/.test(m.text()) && problems.push(m.text()));
		await win.locator('.monaco-workbench').waitFor();
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1600, height: 1000 }));
	});
	after(() => app?.close());

	const keys = async (...list) => {
		for (const k of list) {
			await win.keyboard.press(k);
			await win.waitForTimeout(100);
		}
	};
	const picture = name => process.env.PICTURES && win.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });
	/** Wait until `look` says yes; what it saw last is in the message. */
	const until = async (look, what) => {
		let seen;
		for (let i = 0; i < 100; i++) {
			seen = await look();
			if (seen) {
				return seen;
			}
			await win.waitForTimeout(100);
		}
		assert.fail(`never: ${what}`);
	};
	/** The frames with a screen in them, in no order. */
	const screens = async () => {
		const out = [];
		for (const f of win.frames()) {
			// A frame may go away while we ask.
			if (await f.locator('.ctr-scroll').count().catch(() => 0)) {
				out.push(f);
			}
		}
		return out;
	};
	const open = async () => {
		await win.keyboard.press('Control+p');
		await win.locator('.quick-input-widget input').first().fill(TOUR);
		await win.locator('.quick-input-list .monaco-list-row', { hasText: TOUR }).first().waitFor();
		await win.keyboard.press('Enter');
		const [frame] = await until(async () => { const s = await screens(); return s.length > 0 && s; }, 'a screen');
		await until(() => frame.evaluate(() => document.hasFocus()), 'the screen has the keyboard');
		return frame;
	};
	const progress = frame => frame.locator('.ctr-progress').getAttribute('title');
	const place = frame => frame.locator('.ctr-place').textContent();

	test('a tour opens in the review screen, in the colours of the theme, and has the keyboard', options, async () => {
		const frame = await open();
		assert.strictEqual(await frame.locator('h1').textContent(), 'Evaluator streaming');
		assert.ok(await frame.locator('.ctr-outline button').count() > 10);
		await picture('opening');
		await keys('J', 'n');
		assert.strictEqual(await place(frame), 'A pausable trampoline');
		assert.ok(await frame.locator('.ctr-change.is-here .ctr-l').count() > 5);
		await picture('dark');
		for (const [theme, appearance, contrast] of [['Default Light Modern', 'light', false], ['Default High Contrast', 'dark', true], ['Default High Contrast Light', 'light', true], ['Default Dark Modern', 'dark', false]]) {
			set({ 'workbench.colorTheme': theme });
			const same = () => frame.evaluate(() => {
				const root = document.querySelector('.viewer-root > div:last-child').shadowRoot.querySelector('.ctr');
				const probe = document.createElement('i');
				probe.style.backgroundColor = 'var(--vscode-editor-background)';
				document.body.append(probe);
				const wanted = getComputedStyle(probe).backgroundColor;
				probe.remove();
				return [root.dataset.appearance, root.classList.contains('is-contrast'), getComputedStyle(root).backgroundColor === wanted].join();
			});
			await until(async () => await same() === `${appearance},${contrast},true`, theme);
			await picture(theme.replace(/^Default /, '').replace(/ /g, '-').toLowerCase());
		}
	});

	test('marks are there again after closing at once', options, async () => {
		let [frame] = await screens();
		await keys('m');
		assert.strictEqual(await progress(frame), '1 of 203 changes viewed');
		await win.keyboard.press('Shift+V');
		await win.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w');
		await until(async () => (await screens()).length === 0, 'closed');
		frame = await open();
		assert.strictEqual(await progress(frame), '2 of 203 changes viewed');
		assert.strictEqual(await place(frame), 'A pausable trampoline');
	});

	test('`x` is kept, in a folded section about the section', options, async () => {
		const [frame] = await screens();
		await keys('J', 'x');
		await frame.locator('.ctr-strip', { hasText: 'EvaluatorState.re line 1' }).waitFor();
		await frame.evaluate(() => document.querySelector('.viewer-root > div:last-child').shadowRoot.querySelector('.ctr-head[data-s="1"] .ctr-head-toggle').click());
		await keys('x', 'x');
		await win.keyboard.type('too long');
		await keys('Enter');
		await picture('folded');
		const said = () => fs.readdirSync(path.join(dir, 'data', 'User', 'workspaceStorage'), { recursive: true }).filter(f => f.endsWith(`${TOUR}.jsonl`))
			.flatMap(f => fs.readFileSync(path.join(dir, 'data', 'User', 'workspaceStorage', f), 'utf8').trim().split('\n').map(l => JSON.parse(l)));
		await until(() => said().length >= 3, 'three lines of feedback');
		assert.deepStrictEqual(said().map(f => [f.about, f.file, f.text]), [['hunk', 'src/language/dynamics/state/EvaluatorState.re', undefined], ['section', undefined, undefined], ['section', undefined, 'too long']]);
		assert.deepStrictEqual(said()[1].sections, ['Write-only evaluator state']);
		await keys('e');
	});

	test('the shortcuts of VS Code work in a text field, and one comes back to it', options, async () => {
		const [frame] = await screens();
		await keys('/');
		await win.keyboard.type('slice');
		await keys('Control+p');
		await win.locator('.quick-input-widget').waitFor({ state: 'visible' });
		await keys('Escape');
		await until(() => frame.evaluate(() => document.hasFocus()), 'the keyboard is back');
		await win.keyboard.type('Done');
		assert.strictEqual(await frame.locator('.ctr-search input').inputValue(), 'sliceDone');
		await keys('Escape');
	});

	/** The active field of the screen, wherever it is in the frame. */
	const field = frame => frame.evaluate(() => {
		const el = document.querySelector('.viewer-root > div:last-child').shadowRoot.activeElement;
		return el && [el.value, el.selectionStart];
	});
	const command = async name => {
		await win.keyboard.press('F1');
		await win.locator('.quick-input-widget input').first().fill(`>${name}`);
		await win.locator('.quick-input-list .monaco-list-row', { hasText: name }).first().waitFor();
		await win.keyboard.press('Enter');
	};

	test('a text being written survives new threads, another tour, the theme and the edit mode', options, async () => {
		const [frame] = await screens();
		const tour = path.join(dir, 'work', TOUR);
		const text = fs.readFileSync(tour, 'utf8');
		const [, owner] = /^prOwner: (.*)$/m.exec(text);
		const [, repo] = /^prRepo: (.*)$/m.exec(text);
		// As the extension says it when the pull request is checked out.
		const tell = message => frame.evaluate(res => window.postMessage({ res }, '*'), message);
		await tell({ command: 'codeTourEditor.updateActivePR', activePR: { number: 2339, owner, repo } });
		await frame.locator('.viewer-pr-warning').waitFor({ state: 'detached' });
		await win.waitForTimeout(500);
		await keys('g', 'n', 'c');
		await frame.locator('.ctr-writer textarea').waitFor();
		await win.keyboard.type('half done');
		await keys('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
		const same = async what => assert.deepStrictEqual(await field(frame), ['half done', 4], what);
		const about = await frame.locator('.ctr-change:has(.ctr-writer)').getAttribute('aria-label');
		const numbers = () => frame.locator('.ctr-writer-lines input').last().inputValue();
		const line = Number(await numbers());
		const file = about.replace(/, line \d+$/, '');
		await tell({ command: 'codeTourViewer.threadsLoaded', threads: [{ id: 'T', path: file, diffSide: 'RIGHT', startLine: line, endLine: line, originalStartLine: line, originalEndLine: line, isResolved: false, comments: [{ id: 1, body: 'Why?', user: { login: 'a' } }] }] });
		await frame.locator('.ctr-change .ctr-thread').first().waitFor();
		await same('new threads');
		// Somebody writes another version of the tour, in which this file's hunks are ten lines further down.
		let here = false;
		fs.writeFileSync(tour, text.split('\n').map(l => {
			here = l.startsWith('<!-- changetour:hunk ') ? l.includes(`file=${file}`) : here;
			return here ? l.replace(/^@@ -(\d+)(,\d+)? \+(\d+)/, (_, a, n, b) => `@@ -${a}${n ?? ''} +${Number(b) + 10}`) : l;
		}).join('\n').replace('# Evaluator streaming', '# Evaluator streaming, again'));
		await frame.locator('h1', { hasText: 'again' }).waitFor();
		await same('another tour');
		assert.strictEqual(Number(await numbers()), line + 10);
		set({ 'workbench.colorTheme': 'Default Light Modern' });
		await frame.locator('.ctr[data-appearance=light]').waitFor();
		await same('the theme');
		await picture('writing');
		set({ 'workbench.colorTheme': 'Default Dark Modern' });
		await command('Toggle Edit / Review Mode');
		await until(async () => !await frame.locator('.ctr').isVisible(), 'the edit mode');
		await command('Toggle Edit / Review Mode');
		await frame.locator('.ctr-writer textarea').waitFor();
		await frame.locator('.ctr-writer textarea').click();
		assert.strictEqual((await field(frame))[0], 'half done');
		await keys('Escape');
		fs.writeFileSync(tour, text);
		await frame.locator('h1', { hasText: /streaming$/ }).waitFor();
		await keys('g', 'J', 'J');
	});

	test('beside another editor it is one column, at the same place', options, async () => {
		const [frame] = await screens();
		const before = await place(frame);
		await keys('Control+\\');
		const both = await until(async () => { const s = await screens(); return s.length === 2 && s; }, 'two editors');
		for (const f of both) {
			await until(() => f.locator('.ctr.is-single').count(), 'one column');
			assert.strictEqual(await place(f), before);
			await until(() => f.evaluate(() => {
				const { top } = document.querySelector('.viewer-root > div:last-child').shadowRoot.querySelector('.ctr-row.is-here .ctr-passage').getBoundingClientRect();
				return top > 0 && top < innerHeight / 2;
			}), 'its paragraph on the screen');
		}
		await picture('narrow');
	});

	test('two editors with one tour add to each other\'s marks', options, async () => {
		const both = await screens();
		const count = async f => Number(/^\d+/.exec(await progress(f))[0]);
		const before = await count(both[0]);
		assert.strictEqual(await count(both[1]), before);
		const changes = f => f.locator('.ctr-change > .ctr-change-head input[type=checkbox]');
		const n = await changes(both[0]).count();
		// Each marks another one, one right after the other.
		await changes(both[0]).nth(n - 1).click();
		await changes(both[1]).nth(n - 2).click();
		for (const f of both) {
			await until(async () => await count(f) === before + 2, 'both marks in both editors');
		}
		await win.waitForTimeout(600);
		await keys('Control+w');
		await until(async () => (await screens()).length === 1, 'one editor');
		await (await screens())[0].locator('.ctr-scroll').click({ position: { x: 5, y: 200 } });
		await keys('Control+w');
		await until(async () => (await screens()).length === 0, 'none');
		const frame = await open();
		assert.strictEqual(await count(frame), before + 2);
	});

	test('nothing went wrong on the way', options, () => assert.deepStrictEqual(problems, []));
}
