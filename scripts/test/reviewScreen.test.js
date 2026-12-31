/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// The review screen in a real browser, on its test page.
//
//   npm run bundle:review-screen && npm run test:review-screen
//
// Needs Playwright's Chromium (`npx playwright-core install chromium`), or
// CHROMIUM=<path to a Chromium>. REVIEW_SCREEN is the folder with the built
// page (default dist/review-screen), PORT a free port; the next one is used, too.

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { make } = require('../review-screen/makeSyntheticTour');
const { serve } = require('../review-screen/serve');

const root = path.join(__dirname, '..', '..');
const built = process.env.REVIEW_SCREEN || path.join(root, 'dist', 'review-screen');
const port = parseInt(process.env.PORT || '8124', 10);
const skip = fs.existsSync(path.join(built, 'change-tour-review.js')) ? false : `not built: ${built}`;
const example = name => fs.readFileSync(path.join(root, 'examples', name), 'utf8');
const DESIGN = 'design-first.changetour.md';
const REAL = '2339.changetour.md';
// What a live example loads: a page that takes the keyboard and
// scrolls to its cursor, at once and again when it has started.
const GREEDY = `<!DOCTYPE html><body style="height:3000px;margin:0"><div style="height:230px"></div><input autofocus><script>
	const take = () => { const i = document.querySelector("input"); window.focus(); i.focus(); i.scrollIntoView({ block: "start" }); };
	take(); setTimeout(take, 400);
</script>`;

let server;
let browser;

before(async () => {
	if (!skip) {
		const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core');
		// One after the other: when one fails, `after` closes what is open.
		server = await serve(port, built);
		browser = await chromium.launch({
			executablePath: process.env.CHROMIUM,
			// On in builds for testing, but not in the browsers people have.
			args: ['--disable-features=BlockingFocusWithoutUserActivation'],
		});
	}
});
after(async () => {
	await browser?.close();
	server?.close();
});

const concurrently = { skip, concurrency: true };

/** A page with a tour open in it. `more` goes to `mount`. */
async function open(t, name, tour, { width = 1440, height = 900, more, setup, greedy, query = '', ...options } = {}) {
	const page = await browser.newPage({ viewport: { width, height }, ...options });
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on('pageerror', e => errors.push(e.stack));
	t.after(async () => {
		await page.close();
		assert.deepStrictEqual(errors, []);
	});
	await page.route(/^https:/, async r => {
		if (greedy) {
			// Late, when the reader is already there.
			await new Promise(done => setTimeout(done, 400));
		}
		await r.fulfill({ contentType: 'text/html', body: greedy ? GREEDY : '<p>An example</p>' }).catch(() => { });
	});
	await page.goto(`http://127.0.0.1:${port}/?test${query}`);
	await setup?.(page);
	await page.evaluate(([n, text, m]) => window.openTour(n, text, m), [name, tour, { reading: false, ...more }]);
	return page;
}

const keys = async (page, ...list) => {
	for (const k of list) {
		await page.keyboard.press(k);
	}
};
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));
/** What the screen says is being read, and whether that is on the screen. */
const here = page => page.evaluate(() => {
	const seen = el => { const r = el?.getBoundingClientRect(); return !!r && r.bottom > 60 && r.top < innerHeight - 20; };
	// Of a folded section, its heading stands for the text.
	const text = document.querySelector('.ctr-head.is-here, .ctr-row.is-here .ctr-passage, .ctr-passage.is-here');
	const change = document.querySelector('.ctr-change.is-here');
	return {
		text: text?.querySelector('p, h2, h3, h4')?.textContent ?? '', textSeen: seen(text), section: document.querySelector('.ctr-place').textContent,
		outline: document.querySelector('.ctr-outline [aria-current] span')?.textContent,
		change: change?.getAttribute('aria-label') ?? '', changeSeen: seen(change), together: !change || !text.matches('.ctr-passage') || !!change.closest('.ctr-row')?.contains(text),
	};
});
const progress = page => page.locator('.ctr-progress').getAttribute('title');
const lines = (page, scope = '.ctr-change.is-here') => page.locator(`${scope} .ctr-l`).count();

test('text and code are always about the same paragraph', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	const seen = new Set();
	await keys(page, 'J');
	for (let i = 0; i < 25; i++) {
		await page.mouse.move(1000, 500);
		await page.mouse.wheel(0, 700);
		await settle(page);
		const at = await here(page);
		assert.ok(at.together && at.textSeen, JSON.stringify(at));
		assert.strictEqual(at.outline, at.section);
		seen.add(at.section);
	}
	assert.ok(seen.size > 2, [...seen].join());
});

test('clicking code finds its paragraph, clicking text its code', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), { height: 1600 });
	const row = page.locator('.ctr-row:has(.ctr-change)').nth(1);
	await row.locator('.ctr-t').first().click();
	const wanted = await row.locator('.ctr-passage p').first().textContent();
	assert.strictEqual((await here(page)).text, wanted);
	const other = page.locator('.ctr-row:has(.ctr-change)').first();
	await other.locator('.ctr-passage p').first().click();
	const at = await here(page);
	assert.strictEqual(at.text, await other.locator('.ctr-passage p').first().textContent());
	assert.ok(at.change);
});

test('the keys go through the whole tour, and back', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN));
	const texts = [];
	for (let i = 0; i < 40; i++) {
		const at = await here(page);
		if (at.text === texts[texts.length - 1]) {
			break;
		}
		assert.ok(at.textSeen, JSON.stringify(at));
		texts.push(at.text);
		await keys(page, 'j');
	}
	assert.ok(texts.length > 5);
	for (const wanted of texts.slice(0, -1).reverse()) {
		await keys(page, 'k');
		if ((await here(page)).text !== wanted) {
			// From the middle of a paragraph, back goes to its beginning first.
			await keys(page, 'k');
		}
		assert.strictEqual((await here(page)).text, wanted);
	}
	const { section } = await here(page);
	await keys(page, 'J', 'J');
	assert.notStrictEqual((await here(page)).section, section);
	await keys(page, 'b', 'g');
	assert.strictEqual(await page.locator('.ctr-scroll').evaluate(e => e.scrollTop), 0);
});

test('every key in the list does something, and `?` shows the list', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	await keys(page, 'j', 'j', '?');
	const listed = await page.locator('.ctr-keys kbd').allTextContents();
	assert.ok(listed.length > 15);
	await keys(page, 'Escape');
	await keys(page, '/', 'x', 'Escape');
	assert.strictEqual(await page.locator('.ctr-search').count(), 0);
	await keys(page, '/');
	await page.keyboard.type('Trampoline');
	await page.locator('.ctr-hit').first().waitFor();
	assert.ok(await page.locator('.ctr-hit.is-code').count() > 0);
	await keys(page, 'Enter');
	assert.strictEqual((await here(page)).section, 'A pausable trampoline');
	await keys(page, 'n', 'o');
	const [, target] = await page.evaluate(() => window.hostLog.find(([what]) => what === 'openFile'));
	assert.ok(target.file && target.startLine > 0);
	await keys(page, 'l');
	assert.strictEqual(await page.locator('.ctr.is-single').count(), 1);
	await keys(page, 'l', 's');
	assert.strictEqual(await page.locator('.ctr-outline').isVisible(), false);
	await keys(page, 'a');
	assert.strictEqual(await page.locator('.ctr-file').count() > 0, true);
});

test('viewed goes on, counts, and comes back with the place', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	await keys(page, 'n', 'v', 'v', 'v');
	assert.strictEqual(await progress(page), '3 of 203 changes viewed');
	await page.waitForTimeout(500);
	const before = await here(page);
	const top = await page.locator('.ctr-row.is-here').evaluate(e => Math.round(e.getBoundingClientRect().top));
	await page.reload();
	await page.evaluate(([n, text]) => window.openTour(n, text), [REAL, example(REAL)]);
	assert.deepStrictEqual(await here(page), before);
	assert.ok(Math.abs(top - await page.locator('.ctr-row.is-here').evaluate(e => Math.round(e.getBoundingClientRect().top))) <= 1);
	assert.strictEqual(await progress(page), '3 of 203 changes viewed');
	await keys(page, 'Shift+V');
	const { section } = await here(page);
	assert.strictEqual(await page.locator('.ctr-outline [aria-current] .ctr-dim').textContent(), '✓', section);
});

test('after a push only changed hunks lose their mark', concurrently, async t => {
	const page = await open(t, 'synthetic', make());
	await page.evaluate(() => document.querySelectorAll('.ctr-head.depth-0 input').forEach(i => i.checked || i.click()));
	assert.strictEqual(await progress(page), '600 of 600 changes viewed');
	const pushed = make({ pushed: true });
	const changed = new Set(pushed.split('<details open>').filter(h => h.includes('+pushed_afterwards')).map(h => h.split('```diff')[1])).size;
	assert.ok(changed > 40);
	const at = await page.evaluate(text => {
		window.mounted.update({ tour: text });
		const open = [...document.querySelectorAll('.ctr-change')].filter(c => !c.querySelector('input').checked);
		return { open: open.length, title: document.querySelector('.ctr-progress').title };
	}, pushed);
	assert.strictEqual(at.title, `${600 - at.open} of 600 changes viewed`);
	// A changed hunk may stand in several places.
	assert.ok(at.open >= changed && at.open < changed * 1.5, `${at.open} lost, ${changed} changed`);
});

test('only the lines that matter are open; the rest opens in place', concurrently, async t => {
	const added = Array.from({ length: 300 }, (_, i) => `+let line_${i + 1} = ${i};`);
	const block = marks => ['<details open>', '<summary><code>big.ml</code> · x</summary>', '', `<!-- changetour:hunk file=big.ml highlights=${marks} -->`, '', '```diff', '@@ -0,0 +1,300 @@', ...added, '```', '', '</details>', ''];
	const tour = ['---', 'schemaVersion: 1', '---', '# T', '', '## One', '', 'First.', '', ...block('new:100-101'), '## Two', '', 'Second.', '', ...block('new:200-201')].join('\n');
	const page = await open(t, 'folds', tour);
	assert.strictEqual(await lines(page), 2);
	// The head has what is around a piece.
	assert.deepStrictEqual(await page.locator('.ctr-change.is-here .ctr-fold').allTextContents(), []);
	assert.strictEqual(await page.locator('.ctr-change.is-here .ctr-all').textContent(), 'of 300');
	await keys(page, 'e');
	await settle(page);
	assert.ok(await lines(page) > 20);
	assert.strictEqual(await page.locator('.ctr-change.is-here .ctr-all').textContent(), 'only these');
	await keys(page, 'e');
	await settle(page);
	assert.strictEqual(await lines(page), 2);
	await keys(page, 'J');
	assert.strictEqual(await page.locator('.ctr-change.is-here .ctr-all').textContent(), 'of 300');
	// One hunk in two places: one entry in All changes, with the way back to both.
	await keys(page, 'a');
	assert.strictEqual(await page.locator('.ctr-file .ctr-change').count(), 1);
	assert.deepStrictEqual(await page.locator('.ctr-where button').allTextContents(), ['One', 'Two']);
	await page.locator('.ctr-where button').first().click();
	assert.strictEqual((await here(page)).section, 'One');
});

test('comments are posted, failures keep the text, replies arrive', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	await keys(page, 'n', 'c');
	await page.keyboard.type('please fail');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-writer .ctr-error:not(:empty)').waitFor();
	assert.strictEqual(await page.locator('.ctr-writer textarea').inputValue(), 'please fail');
	await page.locator('.ctr-writer textarea').fill('A **real** question');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-thread strong', { hasText: 'real' }).waitFor();
	await page.locator('.ctr-thread button', { hasText: 'Reply' }).click();
	await page.keyboard.type('and an answer');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-comment').nth(1).waitFor();
	// Letters typed in a comment are not commands.
	assert.strictEqual(await progress(page), '0 of 203 changes viewed');
	await keys(page, 'Shift+C');
	await page.keyboard.type('On the text.');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-talk .ctr-thread').waitFor();
	const sent = await page.evaluate(() => window.hostLog.filter(([what]) => what === 'postComment').pop()[1]);
	assert.strictEqual(sent.file, `.changetours/${REAL}`);
	assert.ok(example(REAL).split('\n').slice(sent.startLine - 1, sent.endLine).join(' ').length > 10);
});

test('an example takes neither keys nor scrolling before it is asked to', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), { greedy: true });
	await keys(page, 'j', 'j');
	await page.locator('.ctr-live iframe').nth(1).waitFor();
	await page.waitForTimeout(1200);
	const frames = page.frames().filter(f => f.url().startsWith('https:'));
	assert.strictEqual(frames.length, 2);
	const before = await here(page);
	await keys(page, 'j', 'j');
	assert.notStrictEqual((await here(page)).text, before.text);
	for (const f of frames) {
		assert.strictEqual(await f.evaluate(() => document.querySelector('input').value), '');
	}
	await keys(page, 'k', 'k');
	const box = await page.locator('.ctr-live-frame').first().boundingBox();
	await page.mouse.move(box.x + 40, box.y + 40);
	const top = await page.locator('.ctr-scroll').evaluate(e => e.scrollTop);
	await page.mouse.wheel(0, 120);
	await settle(page);
	assert.ok(await page.locator('.ctr-scroll').evaluate(e => e.scrollTop) > top);
	assert.deepStrictEqual(await page.locator('.ctr-live').first().locator('.ctr-live-side').allTextContents(), ['Before', 'After']);
	const size = await page.locator('.ctr-live-frame').first().boundingBox();
	assert.strictEqual(size.height, box.height);
});

test('an example is as high as its program, and the reader can resize it', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), { greedy: true, query: '&fit=1' });
	const heights = () => page.locator('.ctr-live').first().locator('.ctr-live-mount').evaluateAll(es => es.map(e => e.offsetHeight));
	const first = await heights();
	const grip = page.locator('.ctr-live-grip').first();
	await keys(page, 'j', 'j');
	await page.locator('.ctr-live iframe').nth(1).waitFor();
	await page.waitForTimeout(600);
	await grip.evaluate(e => e.scrollIntoView({ block: 'center' }));
	await settle(page);
	const at = await grip.boundingBox();
	await page.mouse.move(at.x + at.width / 2, at.y + 6);
	await page.mouse.down();
	await page.mouse.move(at.x + at.width / 2, at.y - 60, { steps: 4 });
	await page.mouse.up();
	assert.deepStrictEqual(await heights(), first.map(h => h - 66), 'dragged up over the frame, both sides alike');
	await grip.press('ArrowDown');
	assert.deepStrictEqual(await heights(), first.map(h => h - 41));
	await grip.dblclick();
	assert.deepStrictEqual(await heights(), first);
});

test('an example has room, and is still in view when its page has started', concurrently, async t => {
	for (const [width, columns] of [[1440, 1], [1900, 2], [390, 1]]) {
		const page = await open(t, DESIGN, example(DESIGN), { width, greedy: true });
		await keys(page, 'j', 'j', 'j', 'k');
		await page.locator('.ctr-live iframe').nth(1).waitFor();
		// Where things are in the pictures painted from now on, for a while.
		const painted = await page.evaluate(async () => {
			const tops = new Set();
			for (const end = performance.now() + 1300; performance.now() < end;) {
				await new Promise(requestAnimationFrame);
				tops.add(document.querySelector('.ctr-live-frame').getBoundingClientRect().top);
			}
			return [...tops];
		});
		assert.strictEqual(painted.length, 1, painted.join());
		const at = await page.evaluate(() => {
			const [a, b] = [...document.querySelectorAll('.ctr-live-frame')].map(f => f.getBoundingClientRect());
			return {
				top: a.top, height: a.height, columns: a.top === b.top ? 2 : 1, wide: document.querySelector('.ctr-live iframe').clientWidth,
				text: document.querySelector('.is-here .ctr-passage').getBoundingClientRect(), right: Math.max(a.right, b.right), bar: document.querySelector('.ctr-bar').getBoundingClientRect(),
			};
		});
		assert.strictEqual(at.bar.top, 0);
		assert.strictEqual(at.columns, columns);
		assert.ok(at.right <= width, `the frame ends at ${at.right} of ${width}`);
		assert.ok(at.wide >= 700 && at.height >= 300, JSON.stringify(at));
		assert.ok(at.text.top >= at.bar.bottom && at.top >= at.text.bottom && at.top + at.height <= 900, JSON.stringify(at));
		// The reader can still scroll.
		const top = await page.locator('.ctr-scroll').evaluate(e => e.scrollTop);
		await page.mouse.move(width / 2, 700);
		await page.mouse.wheel(0, 200);
		await page.waitForTimeout(100);
		assert.strictEqual(await page.locator('.ctr-scroll').evaluate(e => e.scrollTop), top + 200);
	}
});

test('the comment above an example is its caption, once', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN));
	const live = page.locator('.ctr-live').first();
	assert.strictEqual(await live.locator('figcaption span').first().textContent(), 'one definition for all lists');
	await live.locator('button', { hasText: 'Code' }).click();
	const code = await live.locator('.ctr-block').textContent();
	assert.ok(code.startsWith('type List(a)'), code);
});

test('text without code beside it has the room', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN));
	const [alone, beside] = await page.evaluate(() => ['.is-prose .ctr-passage', '.ctr-row:not(.is-prose, .is-stacked, .ctr-opening) .ctr-passage'].map(s => document.querySelector(s).clientWidth));
	assert.ok(alone > 600 && alone < 800 && beside < 480, `${alone} ${beside}`);
});

test('every hunk names its file, and goes on doing so while its code scrolls', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	const names = await page.evaluate(() => [...document.querySelectorAll('.ctr-change')].map(c => [c.querySelector('.ctr-name')?.textContent, c.querySelector('.ctr-path')?.title]));
	assert.strictEqual(names.length, 203);
	assert.ok(names.every(([name, full]) => name && full.endsWith(name)));
	assert.ok(names.some(([name, full]) => !name.includes('/') && full.includes('/')));
	await keys(page, 'J', 'J', 'n');
	await page.mouse.move(1000, 500);
	for (let i = 0; i < 12; i++) {
		await page.mouse.wheel(0, 230);
		await settle(page);
		const at = await page.evaluate(() => {
			const top = document.querySelector('.ctr-scroll').getBoundingClientRect().top;
			const under = [...document.querySelectorAll('.ctr-change')].find(c => { const r = c.getBoundingClientRect(); return r.top < top && r.bottom > top + 60; });
			return under && { head: under.querySelector('.ctr-change-head').getBoundingClientRect().top - top, seen: document.elementFromPoint(under.getBoundingClientRect().left + 60, top + 18)?.closest('.ctr-change-head') !== null };
		});
		assert.ok(!at || Math.abs(at.head) < 1 && at.seen, JSON.stringify(at));
	}
});

test('findings stand at their lines, are counted, and have a key and actions', concurrently, async t => {
	const notes = JSON.parse(example('design-first.notes.json'));
	const page = await open(t, DESIGN, example(DESIGN));
	await page.evaluate(list => window.mounted.update({ notes: window.withActions(list) }), notes);
	assert.match(await page.locator('.ctr-meta').textContent(), /2 findings/);
	const count = () => page.locator('.ctr-outline .ctr-notes').allTextContents();
	assert.deepStrictEqual(await count(), ['', '1', '', '']);
	await keys(page, 'f');
	await settle(page);
	const note = page.locator('.ctr-note:focus');
	assert.match(await note.textContent(), /captures a free variable/);
	const [line, box] = await note.evaluate(n => [n.previousElementSibling.querySelector('.ctr-l:last-child .ctr-n').dataset.n, n.getBoundingClientRect().toJSON()]);
	assert.strictEqual(line, '24');
	assert.ok(box.top > 60 && box.bottom < 900);
	assert.match((await here(page)).text, /Substitution stops/);
	// An answered one is a line, not in the count.
	assert.ok(await page.locator('details.ctr-note').count() > 0);
	await keys(page, 'f');
	assert.match(await page.locator('.ctr-note:focus').textContent(), /manual still says.*docs\/types\.md, lines 40/);
	await keys(page, 'F', 'F');
	await page.locator('.ctr-row:not(.ctr-ending) .ctr-note button', { hasText: 'Fixed' }).click();
	await page.locator('details.ctr-note', { hasText: 'bug, fixed' }).first().waitFor();
	assert.deepStrictEqual(await count(), ['', '', '', '']);
	await keys(page, 'a');
	assert.ok(await page.locator('.ctr-file .ctr-note').count() >= 1);
});

test('a finding about several places is told once', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN));
	const at = (id, file, line) => ({ id, kind: 'nit', headline: `About ${id}`, file, side: 'new', startLine: line, endLine: line });
	await page.evaluate(notes => window.mounted.update({ notes }), [
		at('both', 'docs/types.md', 0), at('both', 'docs/other.md', 7),
		at('inside', 'src/language/statics/Typ.re', 24), at('inside', 'docs/types.md', 0),
	]);
	const outside = page.locator('.ctr-outside .ctr-note');
	assert.strictEqual(await outside.count(), 1);
	assert.match(await outside.textContent(), /docs\/types\.md; docs\/other\.md, line 7/);
	assert.strictEqual(await page.locator('.ctr-row:not(.ctr-ending) .ctr-note').count(), 1);
	assert.match(await page.locator('.ctr-meta').textContent(), /2 findings/);
});

test('without a way to render examples the program is shown', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), {
		setup: p => p.evaluate(() => {
			const { mount } = window.ChangeTourReview;
			window.ChangeTourReview.mount = (el, _host, data) => mount(el, {}, data);
		}),
	});
	assert.strictEqual(await page.locator('.ctr-live').count(), 0);
	assert.ok(await page.locator('.ctr-block').count() > 0);
	// Nor are there controls for what the page cannot do.
	assert.strictEqual(await page.locator('[aria-label="Open the file"], .ctr-on-text').count(), 0);
	await keys(page, 'j', 'n', 'c', 'o', 'w', 'v');
});

test('a plot has its table one click away', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN));
	const plot = page.locator('figure:has(.ctr-svg)').first();
	assert.ok(await plot.locator('svg [role=img], svg[role=img], svg[aria-label]').count() > 0);
	assert.strictEqual(await plot.locator('table').isVisible(), false);
	await plot.locator('button', { hasText: 'Table' }).click();
	assert.strictEqual(await plot.locator('table').isVisible(), true);
});

test('says what changed since the tour was written', concurrently, async t => {
	const tour = example(DESIGN);
	const files = [{ file: 'src/new.ts', patch: '@@ -0,0 +1 @@\n+x' }];
	const page = await open(t, DESIGN, tour, { more: { pullRequest: { headSha: 'abc', files } } });
	assert.match(await page.locator('.ctr-notice').textContent(), /different in the pull request now.*1 change of the pull request is not in the tour/);
	await page.locator('.ctr-notice button', { hasText: 'Show' }).click();
	assert.match((await page.locator('.ctr-file.is-here').getAttribute('aria-label')), /new\.ts/);
});

test('one column on a phone, and nothing wider than it', concurrently, async t => {
	const page = await open(t, REAL, example(REAL), { width: 390, height: 844, hasTouch: true, isMobile: true });
	for (const key of ['g', 'n', 'n', 'G', 'a', 'j']) {
		await keys(page, key);
		await settle(page);
		const wide = await page.evaluate(() => [...document.querySelectorAll('.ctr *')].filter(e => !e.closest('.ctr-x, .ctr-table, .ctr-block, .ctr-sr') && e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0 && !e.closest('.ctr-dir, .ctr-place')).slice(0, 3).map(e => e.className || e.tagName));
		assert.deepStrictEqual(wide, [], key);
	}
	await keys(page, 'a', 'g', 'n');
	const at = await page.evaluate(() => {
		const row = document.querySelector('.ctr-row.is-here');
		return [row.querySelector('.ctr-passage').getBoundingClientRect().bottom, row.querySelector('.ctr-change').getBoundingClientRect().top];
	});
	assert.ok(at[0] <= at[1]);
});

test('works in a shadow root, beside strong styles of the page', concurrently, async t => {
	const page = await open(t, REAL, example(REAL), {
		setup: async p => {
			const css = fs.readFileSync(path.join(built, 'change-tour-review.css'), 'utf8');
			await p.addStyleTag({ content: 'button:not(.a):not(.b):not(.c) { background: red !important }' });
			await p.evaluate(text => {
				const { mount } = window.ChangeTourReview;
				window.ChangeTourReview.mount = (el, host, data) => {
					const root = el.attachShadow({ mode: 'open' });
					root.innerHTML = '<style></style><div style="height:100%"></div>';
					root.firstChild.textContent = text;
					return mount(root.lastChild, host, data);
				};
			}, css);
		},
	});
	await keys(page, 'n', 'v', 'v', 'c');
	await page.keyboard.type('jjj');
	assert.strictEqual(await page.locator('.ctr-writer textarea').inputValue(), 'jjj');
	assert.strictEqual(await progress(page), '2 of 203 changes viewed');
	assert.notStrictEqual(await page.locator('.ctr-tool').first().evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(255, 0, 0)');
});

for (const appearance of ['light', 'dark']) {
	test(`text has enough contrast (${appearance})`, concurrently, async t => {
		const page = await open(t, DESIGN, example(DESIGN), { colorScheme: appearance, more: { pullRequest: { headSha: 'abc', files: [] } } });
		const measure = () => page.evaluate(() => {
			const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
			const rgb = (...colours) => {
				canvas.clearRect(0, 0, 1, 1);
				for (const c of colours) {
					canvas.fillStyle = c;
					canvas.fillRect(0, 0, 1, 1);
				}
				return [...canvas.getImageData(0, 0, 1, 1).data];
			};
			const light = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
			const bad = new Set();
			const walk = document.createTreeWalker(document.querySelector('.ctr'), NodeFilter.SHOW_TEXT);
			for (let n = walk.nextNode(); n; n = walk.nextNode()) {
				const el = n.parentElement;
				if (!n.data.trim() || !el.checkVisibility({ opacityProperty: true }) || el.closest('.ctr-sr, :disabled, iframe')) {
					continue;
				}
				const behind = [];
				for (let e = el; e; e = e.parentElement) {
					behind.unshift(getComputedStyle(e).backgroundColor);
				}
				const style = getComputedStyle(el);
				const back = rgb('#fff', ...behind);
				const front = rgb('#fff', ...behind, el.closest('svg') ? style.fill : style.color);
				const [a, b] = [light(back), light(front)].sort((x, y) => y - x);
				const ratio = (a + 0.05) / (b + 0.05);
				if (ratio < 4.5) {
					bad.add(`${el.className?.baseVal ?? el.className} ${ratio.toFixed(2)} "${n.data.trim().slice(0, 20)}"`);
				}
			}
			return [...bad];
		});
		const bad = [];
		for (const key of ['g', 'n', 'n', 'J', 'J', 'G', 'a', '?']) {
			await keys(page, key);
			await settle(page);
			bad.push(...await measure());
		}
		assert.deepStrictEqual(bad, []);
	});
}

// Alone, after the others: a loaded machine would be measured instead.
// ---- reading. The numbers are smaller than the real ones, so that a test takes seconds.

const QUICK = { line: 10, removed: 10, word: 5, aside: 100, floor: 300, ceiling: 600 };
const hunk = (file, count, marks) => ['<details open>', `<summary><code>${file}</code> \u00b7 x</summary>`, '', `<!-- changetour:hunk file=${file}${marks ? ` highlights=${marks}` : ''} -->`, '', '```diff', `@@ -0,0 +1,${count} @@`, ...Array.from({ length: count }, (_, i) => `+let ${file.replace(/\W/g, '_')}_${i + 1} = ${i};`), '```', '', '</details>', ''];
/** Two short hunks, a long one, a paragraph without code, and one hunk far below. */
const SMALL = ['---', 'schemaVersion: 1', '---', '# T', '', 'To begin with.', '', '## One', '', 'First.', '', ...hunk('a.ml', 3), ...hunk('b.ml', 4), '## Two', '', 'Second.', '', ...hunk('long.ml', 55), '## Three', '', 'Only words here, and a few more of them.', '', '## Four', '', 'Last.', '', ...hunk('z.ml', 2)].join('\n');
const checked = page => page.evaluate(() => [...document.querySelectorAll('.ctr-change')].filter(c => c.querySelector('input').checked).map(c => c.querySelector('.ctr-name').textContent));
const remembered = page => page.waitForTimeout(450).then(() => page.evaluate(() => window.hostLog.filter(([what]) => what === 'remember').pop()?.[1]));
const recorded = page => page.evaluate(() => window.hostLog.filter(([what]) => what === 'record').flatMap(([, events]) => events));

test('what stood in view long enough is checked off, and nothing moves', concurrently, async t => {
	const page = await open(t, 'reading', SMALL, { more: { reading: QUICK } });
	await keys(page, 'J');
	const where = () => page.evaluate(() => [document.querySelector('.ctr-scroll').scrollTop, ...[...document.querySelectorAll('.ctr-change')].map(c => c.getBoundingClientRect().top)]);
	const before = await where();
	assert.deepStrictEqual(await checked(page), []);
	await page.waitForTimeout(1600);
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
	assert.deepStrictEqual(await where(), before);
	assert.strictEqual(await page.locator('.ctr-head input').first().isChecked(), true, 'the section, too');
	assert.strictEqual(await progress(page), '2 of 4 changes viewed');
	// The long one was in view to its half; the rest is read further down.
	const read = page.locator('.ctr-change', { hasText: 'long.ml' }).locator('.ctr-read');
	const n = Number(/^(\d+) of 55 lines seen$/.exec(await read.textContent())?.[1]);
	assert.ok(n > 5 && n < 55, await read.textContent());
	await page.mouse.move(1000, 500);
	for (let i = 0; i < 2; i++) {
		await page.mouse.wheel(0, 450);
		await page.waitForTimeout(1300);
	}
	assert.ok((await checked(page)).includes('long.ml'));
	assert.strictEqual(await read.textContent(), '');
	const memory = await remembered(page);
	assert.ok(memory.viewed.length >= 3 && memory.viewed.every(m => memory.by[m] === 'reading'));
	// A paragraph without code is read as well: its section is complete.
	assert.ok(memory.viewed.some(m => !m.includes('.ml|')));
	assert.strictEqual(await page.locator('.ctr-head input').nth(2).isChecked(), true);
});

test('who stays on a part of a hunk and goes on to its end is done with it', concurrently, async t => {
	const tour = ['---', 'schemaVersion: 1', '---', '# T', '', 'To begin with.', '', '## One', '', 'First.', '', ...hunk('skimmed.ml', 58), '## Two', '', 'Second.', '', ...hunk('flown.ml', 58), '## Three', '', 'Last.', '', ...hunk('z.ml', 40)].join('\n');
	const page = await open(t, 'skimming', tour, { height: 650, more: { reading: { ...QUICK, floor: 600 } } });
	await keys(page, 'J');
	await page.waitForTimeout(1600);
	assert.deepStrictEqual(await checked(page), [], 'the end was not on the screen');
	const read = page.locator('.ctr-change', { hasText: 'skimmed.ml' }).locator('.ctr-read');
	const n = Number(/^(\d+) of 58 lines seen$/.exec(await read.textContent())?.[1]);
	assert.ok(n >= 20 && n < 40, await read.textContent());
	// Fast over the rest, and over the whole next one.
	await page.mouse.move(1000, 400);
	for (let i = 0; i < 12; i++) {
		await page.mouse.wheel(0, 250);
		await page.waitForTimeout(60);
	}
	await settle(page);
	assert.deepStrictEqual((await checked(page)).filter(f => f !== 'z.ml'), ['skimmed.ml']);
	assert.strictEqual(await read.textContent(), '', 'nothing of it is folded');
});

test('small steps lose no time', concurrently, async t => {
	// Three stays of 400 ms, shorter than the beat, where 900 are needed.
	const tour = ['---', 'schemaVersion: 1', '---', '# T', '', 'To begin with.', '', '## One', '', 'First.', '', ...hunk('a.ml', 9), '## Two', '', 'Last.', '', ...hunk('z.ml', 80)].join('\n');
	const page = await open(t, 'small steps', tour, { more: { reading: { ...QUICK, floor: 900 } } });
	await keys(page, 'J');
	await page.mouse.move(1000, 500);
	for (let i = 0; i < 4; i++) {
		await page.mouse.wheel(0, 12);
		await page.waitForTimeout(400);
	}
	assert.ok((await checked(page)).includes('a.ml'));
});

test('who scrolls with the wheel reads here, though another window has the focus', concurrently, async t => {
	const page = await open(t, 'elsewhere', SMALL, { more: { reading: QUICK } });
	await keys(page, 'J');
	await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), []);
	await page.mouse.move(1000, 500);
	await page.mouse.wheel(0, 2);
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
});

test('what flew past is not checked off', concurrently, async t => {
	const page = await open(t, 'flying', make({ hunks: 120 }), { more: { reading: { ...QUICK, floor: 700 } } });
	await page.mouse.move(1000, 500);
	const start = Date.now();
	for (let i = 0; Date.now() - start < 2500; i++) {
		// Down and up again and again: many short visits are not a long one.
		await page.mouse.wheel(0, i % 20 < 10 ? 1400 : -1400);
		await page.waitForTimeout(30);
	}
	assert.strictEqual(await progress(page), '0 of 120 changes viewed');
});

test('a hunk with folded lines is checked off for what it shows, and says how much was seen', concurrently, async t => {
	const page = await open(t, 'folded', ['---', 'schemaVersion: 1', '---', '# T', '', 'To begin with.', '', '## One', '', 'First.', '', ...hunk('big.ml', 96)].join('\n'), { more: { reading: QUICK } });
	await keys(page, 'J');
	await page.waitForTimeout(1600);
	assert.strictEqual(await page.locator('.ctr-read').textContent(), '24 of 96 lines seen');
	assert.deepStrictEqual(await checked(page), ['big.ml']);
	assert.deepStrictEqual(Object.values((await remembered(page)).read), ['1-24']);
	// The next visit says it, too.
	const kept = await remembered(page);
	await page.evaluate(memory => window.mounted.update({ memory }), kept);
	assert.strictEqual(await page.locator('.ctr-read').textContent(), '24 of 96 lines seen');
	await keys(page, 'e');
	for (let i = 0; i < 3; i++) {
		await page.waitForTimeout(1300);
		await page.mouse.move(1000, 500);
		await page.mouse.wheel(0, 600);
	}
	await page.waitForTimeout(1300);
	// The rest is counted once it is open.
	assert.strictEqual(await page.locator('.ctr-read').textContent(), '');
	assert.deepStrictEqual(await checked(page), ['big.ml']);
});

test('of a long hunk the new lines are shown, not only the removed ones before them', concurrently, async t => {
	const rows = (sign, name, n) => Array.from({ length: n }, (_, i) => `${sign}let ${name}${i} = ${i}`);
	const shown = page => page.locator('.ctr-l').allTextContents().then(l => l.join('\n'));
	const page = await open(t, 'long and new', tourOf('Words.', '', block('a.ml', diff(1, ...rows('-', 'gone', 60), ...rows('+', 'fresh', 40)))));
	await settle(page);
	const text = await shown(page);
	assert.match(text, /fresh0 .*fresh10 /s);
	assert.doesNotMatch(text, /gone0 /);
	assert.match(await page.locator('.ctr-fold').first().textContent(), /more lines|lines/);
	const removed = await open(t, 'long and removed', tourOf('Words.', '', block('a.ml', diff(1, ...rows('-', 'gone', 100)))));
	await settle(removed);
	assert.match(await shown(removed), /gone0 .*gone10 /s);
});

test('parts of a long hunk are pieces of their own, under one name', concurrently, async t => {
	const rows = Array.from({ length: 120 }, (_, i) => i === 3 ? '+type judgement = {' : i === 59 ? '+let rec kind_of = t => {' : i === 89 ? '+    let local = 1' : `+  line${i + 1}`);
	const tour = tourOf('Words.', '', block('a.ml', diff(1, ...rows), ' highlights=new:4-10'), block('a.ml', diff(1, ...rows), ' highlights=new:60-70,new:90-90'));
	const page = await open(t, 'pieces', tour, { more: { reading: QUICK } });
	await settle(page);
	const heads = () => page.locator('.ctr-change-name').allTextContents();
	assert.deepStrictEqual(await heads(), ['a.mllines 4\u201310judgementof 120', 'a.mllines 60\u201370, 90kind_ofof 120']);
	const lines = i => page.locator('.ctr-change').nth(i).locator('.ctr-l').count();
	assert.deepStrictEqual([await lines(0), await lines(1)], [7, 12]);
	// Between its two stretches a piece says what it leaves out; around it, only the head does.
	assert.deepStrictEqual(await page.locator('.ctr-fold').allTextContents(), ['19 more lines']);
	// A resolved thread elsewhere in the hunk stays there; an open one is shown once, at the first piece.
	const at = (id, line, resolved) => ({ id, file: 'a.ml', side: 'new', startLine: line, endLine: line, resolved, comments: [{ id: `${id}c`, author: 'ada', createdAt: '2026-01-01T00:00:00Z', body: `Says ${id}` }] });
	await page.evaluate(threads => window.mounted.update({ threads }), [at('old', 30, true), at('stray', 100, false), at('own', 65, false)]);
	await settle(page);
	const said = i => page.locator('.ctr-change').nth(i).locator('.ctr-thread').allTextContents().then(l => l.map(x => /Says (old|stray|own)/.exec(x)?.[1]));
	assert.deepStrictEqual([await said(0), await said(1)], [['stray'], ['own']]);
	await page.evaluate(() => window.mounted.update({ threads: [] }));
	await settle(page);
	// Each piece is read for itself.
	await page.mouse.move(1000, 500);
	await page.waitForTimeout(1600);
	assert.strictEqual(await progress(page), '2 of 2 changes viewed');
	assert.deepStrictEqual(await page.locator('.ctr-read').allTextContents(), ['', '']);
	await page.locator('.ctr-all').first().click();
	assert.ok(await page.locator('.ctr-change').first().locator('.ctr-chunk').count() > 1);
	assert.strictEqual(await page.locator('.ctr-all').first().textContent(), 'only these');
	await page.locator('.ctr-all').first().click();
	await settle(page);
	assert.deepStrictEqual([await lines(0), await page.locator('.ctr-all').first().textContent()], [7, 'of 120']);
});

test('what is folded away or replaced is not in view', concurrently, async t => {
	const page = await open(t, 'gone', SMALL, { query: '&record', more: { reading: { ...QUICK, floor: 60000, ceiling: 60000 } } });
	await page.waitForTimeout(700);
	const seen = () => page.evaluate(() => window.mounted.watcher.view.map(v => v.target.name));
	assert.ok((await seen()).includes('a.ml:1'));
	await page.locator('.ctr-head-toggle').first().click();
	assert.deepStrictEqual(await page.evaluate(() => { window.mounted.watcher.look(); return window.mounted.watcher.view.map(v => v.target.name).filter(n => n.includes('.ml') && !n.startsWith('long')); }), []);
	assert.deepStrictEqual(await page.evaluate(text => { window.mounted.update({ tour: text }); return window.mounted.watcher.view.length; }, SMALL.replace('First.', 'First of all.')), 0);
});

test('time counts only while somebody is there to read', concurrently, async t => {
	const page = await open(t, 'away', SMALL, {
		more: { reading: { ...QUICK, idle: 2500 } },
		setup: p => p.evaluate(() => {
			window.away = { hidden: true };
			Object.defineProperty(document, 'visibilityState', { get: () => window.away.hidden ? 'hidden' : 'visible' });
			document.hasFocus = () => !window.away.blurred;
			window.go = away => { window.away = away; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event(away.blurred ? 'blur' : 'focus')); };
		}),
	});
	await keys(page, 'J');
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), [], 'hidden');
	await page.evaluate(() => window.go({ blurred: true }));
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), [], 'behind another window');
	await keys(page, '?');
	await page.evaluate(() => window.go({}));
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), [], 'behind a dialog');
	await page.waitForTimeout(1500);
	await page.evaluate(() => document.querySelector('dialog').close());
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), [], 'nobody there');
	await page.mouse.move(900, 400);
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
});

test('one key takes the latest automatic marks back; what was cleared stays clear', concurrently, async t => {
	const page = await open(t, 'undo', SMALL, { more: { reading: QUICK } });
	await keys(page, 'J');
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
	await keys(page, 'z');
	assert.deepStrictEqual(await checked(page), []);
	assert.match(await page.locator('.ctr-strip').textContent(), /2 marks set by reading taken back/);
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), [], 'not again');
	await page.locator('.ctr-change input').first().click();
	const memory = await remembered(page);
	assert.deepStrictEqual([Object.values(memory.by).filter(b => b === 'hand').length, memory.cleared.length], [1, 1]);
	// Cleared by hand, and cleared after opening the page again.
	await page.locator('.ctr-change input').first().click();
	await page.waitForTimeout(500);
	await page.evaluate(([text, reading]) => window.openTour('undo', text, { reading }), [SMALL, QUICK]);
	await page.waitForTimeout(1300);
	assert.deepStrictEqual(await checked(page), []);
});

test('a host that asks for it gets a record of reading', concurrently, async t => {
	const page = await open(t, 'record', SMALL, { query: '&record', more: { reading: QUICK } });
	await keys(page, 'J');
	await page.waitForTimeout(1300);
	await keys(page, 'j', 'c');
	await page.keyboard.type('secret words');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-thread').waitFor();
	await keys(page, 'z', 'x', '/');
	await page.keyboard.type('let long');
	await page.locator('.ctr-hit').first().waitFor();
	await keys(page, 'Enter');
	await page.locator('.ctr-head-toggle').first().click();
	const before = (await recorded(page)).length;
	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	assert.ok((await recorded(page)).length > before, 'handed over when the page is hidden');
	await page.evaluate(() => window.mounted.unmount());
	const events = await recorded(page);
	assert.ok(!JSON.stringify(events).includes('secret') && !JSON.stringify(events).includes('let long'));
	assert.deepStrictEqual([events[0].type, events[0].format, events[events.length - 1].type], ['open', 1, 'close']);
	assert.ok(Math.abs(Date.parse(events[0].start) - Date.now()) < 60000);
	const of = type => events.filter(e => e.type === type);
	const views = of('view');
	views.forEach((v, i) => assert.ok(v.from < v.time && (i === 0 || v.from >= views[i - 1].time), JSON.stringify(v)));
	const stay = views.filter(v => v.hunks.some(h => h.hunk === 'b.ml:1' && h.lines === '1-4')).reduce((ms, v) => ms + v.time - v.from, 0);
	assert.ok(stay > 1000, `${stay}`);
	assert.deepStrictEqual(of('mark').map(m => [m.on, m.by, m.marks.length]).slice(0, 1), [[true, 'reading', 2]]);
	assert.ok(of('mark').some(m => !m.on && m.by === 'undo'));
	assert.deepStrictEqual(of('comment').map(c => c.state), ['started', 'posted']);
	assert.deepStrictEqual(of('feedback').map(f => f.kind), ['wasted']);
	assert.deepStrictEqual(of('fold').map(f => [f.what, f.open]), [['One', false]]);
	assert.deepStrictEqual(of('move').map(m => m.how), ['key', 'key', 'search']);
	// Nobody asked: nothing is recorded, and there is nothing to say it to.
	const quiet = await open(t, 'no record', SMALL, { more: { reading: QUICK } });
	await keys(quiet, 'J', 'x', '?');
	assert.strictEqual(await quiet.locator('.ctr-strip').isVisible(), false);
	assert.strictEqual(await quiet.locator('.ctr-keys').getByText('wasted').count(), 0);
	assert.strictEqual(await quiet.locator('.ctr-more').count(), 0);
	assert.deepStrictEqual(await recorded(quiet), []);
});

test('one key says that something wasted attention or was missing', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), { query: '&record' });
	const said = () => page.evaluate(() => window.hostLog.filter(([what]) => what === 'feedback').map(([, f]) => f));
	await keys(page, 'n', 'x');
	const [first] = await said();
	assert.deepStrictEqual([first.kind, first.about, first.file], ['wasted', 'hunk', 'src/language/statics/Typ.re']);
	assert.ok(first.startLine > 0 && first.sections.length > 0 && first.paragraph.length > 10 && first.source.startLine > 0);
	// The keys go on working at once.
	const text = (await here(page)).text;
	await keys(page, 'j');
	assert.notStrictEqual((await here(page)).text, text);
	await keys(page, 'X', 'X');
	await page.keyboard.type('What of j and k?');
	await keys(page, 'Enter');
	const [, missing, why] = await said();
	assert.deepStrictEqual([missing.kind, missing.text, why.id, why.text], ['missing', undefined, missing.id, 'What of j and k?']);
	assert.strictEqual(await page.locator('.ctr-strip').isVisible(), false);
	await keys(page, 'g', 'j', 'j');
	const live = page.locator('.ctr-live').first();
	await live.locator('.ctr-more').click();
	await page.locator('.ctr-menu').getByText('Something is missing').click();
	await page.locator('.ctr-strip').getByText('Take back').click();
	const last = (await said()).slice(-2);
	assert.ok(last[0].about === 'example' && last[0].program.includes('type List(a)') && !last[0].withdrawn && last[1].withdrawn && last[0].id === last[1].id);
});

test('in a folded section the keys are about the section, not about what cannot be seen', concurrently, async t => {
	const page = await open(t, 'folded section', SMALL, { query: '&record' });
	const said = () => page.evaluate(() => window.hostLog.filter(([what]) => what === 'feedback').map(([, f]) => f));
	await keys(page, 'J');
	await page.locator('.ctr-head-toggle').first().click();
	await keys(page, 'x');
	assert.match(await page.locator('.ctr-strip').textContent(), /Wasted my attention: the section \u201cOne\u201d/);
	await keys(page, 'X');
	const [wasted, missing] = await said();
	const { id, ...rest } = JSON.parse(JSON.stringify(wasted));
	assert.deepStrictEqual(rest, { kind: 'wasted', about: 'section', sections: ['One'] });
	assert.deepStrictEqual([missing.kind, missing.about], ['missing', 'section']);
	assert.notStrictEqual(missing.id, id);
	// Open again, it is about the hunk; and in All changes nothing is folded away.
	await keys(page, 'e', 'x');
	assert.strictEqual((await said()).pop().file, 'a.ml');
	await page.locator('.ctr-head-toggle').first().click();
	await keys(page, 'a', 'x');
	assert.strictEqual((await said()).pop().about, 'hunk');
});

test('a comment in a folded section opens it, so that one sees what one types', concurrently, async t => {
	for (const key of ['c', 'Shift+C']) {
		const page = await open(t, 'folded comment', SMALL);
		await keys(page, 'J');
		await page.locator('.ctr-head-toggle').first().click();
		await keys(page, key);
		await page.keyboard.type('va');
		assert.strictEqual(await page.locator('.ctr-writer textarea').inputValue(), 'va', key);
		assert.ok(await page.locator('.ctr-writer textarea').isVisible());
	}
});

test('the same key on the next paragraph is about that one, not a reason for the first', concurrently, async t => {
	const words = ['---', 'schemaVersion: 1', '---', '# T', '', '## One', '', 'First.', '', '## Two', '', 'Second.', ''].join('\n');
	const page = await open(t, 'paragraphs', words, { query: '&record' });
	await keys(page, 'x', 'j', 'x');
	const said = await page.evaluate(() => window.hostLog.filter(([what]) => what === 'feedback').map(([, f]) => f.paragraph));
	assert.strictEqual(new Set(said).size, 2, said.join());
});

test('what is typed stays in the text field, and shortcuts of the page around still work there', concurrently, async t => {
	const page = await open(t, DESIGN, example(DESIGN), { query: '&record' });
	await page.evaluate(() => { window.outside = []; addEventListener('keydown', e => window.outside.push((e.ctrlKey ? 'Ctrl+' : '') + e.key)); });
	const outside = () => page.evaluate(() => window.outside.splice(0).filter(k => k !== 'Control' && k !== 'Ctrl+Control'));
	for (const [open, field] of [[['n', 'c'], '.ctr-writer textarea'], [['Escape', 'x', 'x'], '.ctr-strip input'], [['Escape', '/'], '.ctr-search input']]) {
		await keys(page, ...open);
		await page.locator(field).waitFor();
		await outside();
		await keys(page, 'a', 'ArrowLeft', 'Control+z', 'Control+b');
		assert.deepStrictEqual(await outside(), ['Ctrl+b'], field);
	}
});

test('a comment goes on where it was when the window had lost the focus', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	await keys(page, 'n', 'c');
	await page.keyboard.type('first');
	const away = clear => page.evaluate(on => {
		if (on) {
			document.activeElement.blur();
		}
		window.dispatchEvent(new Event('blur'));
	}, clear);
	const back = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
	// As VS Code does it.
	await away(true);
	await back();
	await page.keyboard.type(' vj');
	assert.strictEqual(await page.locator('.ctr-writer textarea').inputValue(), 'first vj');
	assert.strictEqual(await progress(page), '0 of 203 changes viewed');
	// The reader had left it: it stays left.
	await page.evaluate(() => document.activeElement.blur());
	await page.waitForTimeout(150);
	await away(false);
	await back();
	assert.strictEqual(await page.evaluate(() => document.activeElement === document.body), true);
});

test('a screen that had no size for a while is where it was', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	for (const go of [['J', 'J', 'n', 'n'], ['a', 'j', 'j']]) {
		await keys(page, ...go);
		await settle(page);
		const where = () => page.evaluate(() => [document.querySelector('.ctr-scroll').scrollTop, document.querySelector('.ctr-place').textContent]);
		const before = await where();
		assert.ok(before[0] > 500);
		// What VS Code does to an editor it hides.
		await page.evaluate(() => { document.querySelector('.ctr').parentElement.style.display = 'none'; });
		await settle(page);
		await page.evaluate(() => { document.querySelector('.ctr').parentElement.style.display = ''; });
		await settle(page);
		assert.deepStrictEqual(await where(), before);
	}
});

test('beside the code or above it, the paragraph stays at its height on the screen', concurrently, async t => {
	const page = await open(t, REAL, example(REAL));
	await keys(page, 'J', 'J', 'J', 'J', 'j');
	const at = () => page.evaluate(() => [document.querySelector('.ctr-place').textContent, Math.round(document.querySelector('.ctr-row.is-here').getBoundingClientRect().top)]);
	const before = await at();
	for (const width of [620, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		await settle(page);
		const after = await at();
		assert.ok(after[0] === before[0] && Math.abs(after[1] - before[1]) <= 2, `${width}: ${before} ${after}`);
	}
});

test('why something cannot be done is there to be seen', concurrently, async t => {
	const page = await open(t, REAL, example(REAL), { more: { unavailable: { files: 'Check it out to open its files.', comments: 'Check it out to comment.' } } });
	await keys(page, 'n', 'o');
	assert.match(await page.locator('.ctr-strip').innerText(), /to open its files/);
	await keys(page, 'c');
	assert.match(await page.locator('.ctr-strip').innerText(), /to comment/);
});

test('beside a folded heading the button is one line, on a phone too', concurrently, async t => {
	const tour = SMALL.replace('## Two', '## Two, with a heading that is much too long for a single line');
	const page = await open(t, 'phone', tour, { width: 390, height: 844, hasTouch: true, isMobile: true });
	await page.evaluate(() => document.querySelectorAll('.ctr-head-toggle').forEach(b => b.click()));
	const heads = await page.evaluate(() => [...document.querySelectorAll('.ctr-section-fold')].map(b => [b.getBoundingClientRect().height, b.getBoundingClientRect().right]));
	assert.ok(heads.length === 4 && heads.every(([height, right]) => height < 40 && right <= 390), JSON.stringify(heads));
});

// ------------------------------------------------------------ texts being written

const head = ['---', 'schemaVersion: 1', '---', '# T', ''];
/** A hunk from its lines, with their signs; `at` is its first line before and after. */
const diff = (at, ...rows) => {
	const count = sign => rows.filter(r => r[0] !== sign).length;
	return [`@@ -${at},${count('+')} +${at},${count('-')} @@`, ...rows].join('\n');
};
const block = (file, patch, more = '') => ['<details open>', '<summary>x</summary>', '', `<!-- changetour:hunk file=${file}${more} -->`, '', '```diff', patch, '```', '', '</details>', ''];
const tourOf = (...parts) => [...head, ...parts.flat()].join('\n');
const ROWS = [' let first = 1', ' let second = 2', '-let old = 3', '+let fresh = 3', '+let other = 4', ' let last = 5', ' }'];
const update = (page, changes) => page.evaluate(c => window.mounted.update(c), changes);
const posted = page => page.evaluate(() => window.hostLog.filter(([what]) => what === 'postComment').map(([, c]) => [c.file, c.side, c.startLine, c.endLine, c.body]));
/** Click the number of a line of code, from its text. */
const clickLine = (page, text, file = '') => page.locator(`.ctr-change${file && `[aria-label^="${file}"]`} .ctr-l`, { hasText: text }).first().locator('.ctr-n').click();
/** The line of code right above the box, its text and where its caret is. */
const writing = page => page.evaluate(() => {
	const area = document.querySelector('.ctr-body .ctr-writer textarea, .ctr-tray .ctr-writer textarea');
	const above = area && [...document.querySelectorAll('.ctr-l')].filter(l => l.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
	return { text: area?.value, caret: area?.selectionStart, focus: !!area && document.activeElement === area, above: above?.textContent.trim(), numbers: [...document.querySelectorAll('.ctr-writer-lines input')].map(i => i.value).join('-') };
});
/** `half done`, with the caret after `half`. */
const typeHalf = async page => {
	await page.keyboard.type('half done');
	await keys(page, 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
};
const stillHalf = async (page, what) => {
	const { text, caret, focus } = await writing(page);
	assert.deepStrictEqual({ text, caret, focus }, { text: 'half done', caret: 4, focus: true }, what);
};
/** Browsers without `moveBefore` are to do the same. */
const oldBrowser = page => page.evaluate(() => { delete Element.prototype.moveBefore; });

test('a comment being written goes along with its lines when the tour is updated', concurrently, async t => {
	const tour = (at, rows = ROWS) => tourOf('Words.', '', block('a.ml', diff(at, ...rows)));
	const with1 = (i, line) => ROWS.map((r, k) => k === i ? line : r);
	for (const [what, changes, line] of [
		['the hunk moved', { tour: tour(110) }, 113],
		['only the pull request moved', { pullRequest: { headSha: 'b', files: [{ file: 'a.ml', patch: diff(110, ...ROWS) }] } }, 113],
		['a line above it is new', { tour: tour(100, [...ROWS.slice(0, 2), '+let inserted = 0', ...ROWS.slice(2)]) }, 104],
		['another line of the hunk changed', { tour: tour(120, with1(3, '+let fresh = 33')) }, 123],
		['the paragraph is another one', { tour: tour(110).replace('Words.', 'Other words.') }, 113],
		['the hunk changed in the pull request only', { pullRequest: { headSha: 'b', files: [{ file: 'a.ml', patch: diff(130, ...with1(3, '+let fresh = 33')) }] } }, 133],
	]) {
		const page = await open(t, `along ${what}`, tour(100));
		await clickLine(page, 'let other');
		await typeHalf(page);
		assert.strictEqual((await writing(page)).numbers, '103-103');
		await update(page, changes);
		await stillHalf(page, what);
		// The code around it is drawn a moment later.
		await settle(page);
		assert.strictEqual((await writing(page)).above, 'let other = 4', what);
		await keys(page, 'Control+Enter');
		await page.locator('.ctr-writer').waitFor({ state: 'detached' });
		assert.deepStrictEqual(await posted(page), [['a.ml', 'new', line, line, 'half done']], what);
	}
});

test('several lines and removed lines go along, too', concurrently, async t => {
	const page = await open(t, 'several', tourOf('Words.', '', block('a.ml', diff(100, ...ROWS))));
	await page.locator('.ctr-l', { hasText: 'let second' }).locator('.ctr-n').hover();
	await page.mouse.down();
	await page.locator('.ctr-l', { hasText: 'let other' }).locator('.ctr-n').hover();
	await page.mouse.up();
	await page.keyboard.type('range');
	assert.strictEqual((await writing(page)).numbers, '101-103');
	await update(page, { tour: tourOf('Words.', '', block('a.ml', diff(90, ...ROWS))) });
	assert.strictEqual((await writing(page)).numbers, '91-93');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-writer').waitFor({ state: 'detached' });
	await clickLine(page, 'let old');
	await page.keyboard.type('gone');
	await update(page, { tour: tourOf('Words.', '', block('a.ml', diff(95, ...ROWS))) });
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-writer').waitFor({ state: 'detached' });
	assert.deepStrictEqual(await posted(page), [['a.ml', 'new', 91, 93, 'range'], ['a.ml', 'old', 97, 97, 'gone']]);
});

test('a comment whose line is gone, changed or in doubt is kept and asks for its line', concurrently, async t => {
	const other = block('b.ml', diff(1, ' one', '+two', ' three'));
	const before = tourOf('Words.', '', block('a.ml', diff(100, ...ROWS)), other);
	const twice = [...ROWS.slice(0, 2), '+let other = 4', '-let old = 3', '+let changed = 0', '+let other = 4', '+let new_last = 5', ' }'];
	for (const [what, tour, file] of [
		['changed', tourOf('Words.', '', block('a.ml', diff(110, ...ROWS.map(r => r.replace('other = 4', 'other = 5')))), other), 'a.ml'],
		['gone', tourOf('Words.', '', block('a.ml', diff(110, ...ROWS.filter(r => !r.includes('other')))), other), 'a.ml'],
		['there twice', tourOf('Words.', '', block('a.ml', diff(110, ...twice)), other), 'a.ml'],
		['without its hunk', tourOf('Words.', '', other), 'b.ml'],
	]) {
		const page = await open(t, `asks ${what}`, before);
		await clickLine(page, 'let other');
		await typeHalf(page);
		await update(page, { tour });
		await stillHalf(page, what);
		assert.ok(await page.locator('.ctr-writer textarea').isVisible());
		assert.match(await page.locator('.ctr-writer-asks').innerText(), /Click the number of the line/, what);
		assert.match(await page.locator('.ctr-writer-quote').innerText(), /let other = 4/);
		await keys(page, 'Control+Enter');
		await page.waitForTimeout(200);
		assert.deepStrictEqual(await posted(page), [], what);
		// Where it is not found, the next update may have it again.
		await update(page, { tour: before });
		assert.deepStrictEqual([(await writing(page)).numbers, await page.locator('.ctr-writer-asks').isVisible()], ['103-103', false], what);
		await update(page, { tour });
		await clickLine(page, file === 'a.ml' ? 'let first' : 'two', file);
		await stillHalf(page, what);
		await keys(page, 'Control+Enter');
		await page.locator('.ctr-writer').waitFor({ state: 'detached' });
		assert.deepStrictEqual(await posted(page), [[file, 'new', ...file === 'a.ml' ? [110, 110] : [2, 2], 'half done']], what);
	}
});

test('a hunk that is older than the pull request sends the present line, or none', concurrently, async t => {
	const now = ROWS.map(r => r.replace('fresh = 3', 'fresh = 33'));
	const page = await open(t, 'older', tourOf('Words.', '', block('a.ml', diff(100, ...ROWS))), { more: { pullRequest: { headSha: 'b', files: [{ file: 'a.ml', patch: diff(140, ...now) }] } } });
	await clickLine(page, 'let fresh');
	assert.strictEqual(await page.locator('.ctr-writer').count(), 0);
	assert.match(await page.locator('.ctr-strip').innerText(), /no longer has this line/);
	await clickLine(page, 'let last');
	await page.keyboard.type('here');
	assert.match(await page.locator('.ctr-writer-lines').innerText(), /now 144 to 144/);
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-writer').waitFor({ state: 'detached' });
	assert.deepStrictEqual(await posted(page), [['a.ml', 'new', 144, 144, 'here']]);
});

const LONG = Array.from({ length: 40 }, (_, i) => i === 20 ? '+let middle = 20' : ` let line${i} = ${i}`);
const THREAD = { id: 'T', file: 'a.ml', side: 'new', startLine: 120, endLine: 120, comments: [{ id: '1', author: 'a', body: 'Why?' }] };
const MORE = { id: 'M', file: 'a.ml', side: 'new', startLine: 119, endLine: 119, comments: [{ id: '2', author: 'b', body: 'And this?' }] };

test('what is being typed survives every redraw, with its caret', concurrently, async t => {
	const tour = (at = 100, words = 'Second.') => tourOf('First.', '', block('a.ml', diff(at, ...LONG), ` highlights=new:${at + 20}-${at + 20}`), words, '', block('b.ml', diff(1, ' one', '+two', ' three')));
	const moved = [THREAD, MORE].map(x => ({ ...x, startLine: x.startLine + 10, endLine: x.endLine + 10 }));
	for (const old of [false, true]) {
		for (const [what, begin] of [
			['reply', page => page.locator('.ctr-thread button', { hasText: 'Reply' }).first().click()],
			['paragraph', page => keys(page, 'Shift+C')],
			['line', page => clickLine(page, 'let middle')],
		]) {
			const page = await open(t, `survives ${what} ${old}`, tour(), { more: { threads: [THREAD] } });
			if (old) {
				await oldBrowser(page);
			}
			await begin(page);
			await typeHalf(page);
			const top = () => page.evaluate(() => Math.round(document.activeElement.getBoundingClientRect().top));
			const before = await top();
			for (const [step, go] of [
				['new threads', () => update(page, { threads: [THREAD, MORE] })],
				['unfolding', () => page.locator('.ctr-change .ctr-fold').first().click()],
				['findings', () => update(page, { notes: [{ id: 'n', kind: 'bug', headline: 'Look', file: 'a.ml', startLine: 118, endLine: 118 }] })],
				['why one cannot comment', () => update(page, { unavailable: { comments: 'Not now.' } })],
				['that one can again', () => update(page, { unavailable: {} })],
				['a new tour', () => update(page, { tour: tour(110), threads: moved })],
				['other words elsewhere', () => update(page, { tour: tour(110, 'Another second.') })],
				['the theme', () => update(page, { appearance: 'dark' })],
				['a small window', () => page.setViewportSize({ width: 600, height: 900 })],
				['a large window', () => page.setViewportSize({ width: 1440, height: 900 })],
			]) {
				await go();
				await settle(page);
				await stillHalf(page, `${what}: ${step}, ${old ? 'old' : 'new'} browser`);
				if (!step.includes('window') && step !== 'unfolding') {
					assert.ok(Math.abs(await top() - before) <= 2 || step === 'new threads' && !old, `${what} jumps: ${step} ${before} ${await top()}`);
				}
			}
			await page.keyboard.type('!');
			await keys(page, 'Control+Enter');
			await page.locator('.ctr-writer').waitFor({ state: 'detached' });
			const sent = await page.evaluate(() => window.hostLog.filter(([w]) => w === 'postComment' || w === 'reply').map(([w, a, b]) => w === 'reply' ? [a, b] : [a.file, a.body]));
			assert.deepStrictEqual(sent, [[what === 'reply' ? 'T' : what === 'line' ? 'a.ml' : `.changetours/survives paragraph ${old}`, 'half! done']]);
		}
	}
});

test('a reply or a paragraph comment without its place stands at the bottom', concurrently, async t => {
	const page = await open(t, 'bottom', tourOf('First.', '', block('a.ml', diff(100, ...LONG)), 'Second.', '', block('b.ml', diff(1, ' one', '+two', ' three'))), { more: { threads: [THREAD] } });
	await page.locator('.ctr-thread button', { hasText: 'Reply' }).click();
	await typeHalf(page);
	await update(page, { threads: [] });
	await stillHalf(page, 'the thread is not there');
	assert.ok(await page.locator('.ctr-tray textarea').isVisible());
	await update(page, { threads: [THREAD] });
	await stillHalf(page, 'it is back');
	assert.strictEqual(await page.locator('.ctr-thread textarea').count(), 1);
	await keys(page, 'Escape', 'g', 'Shift+C');
	await typeHalf(page);
	await update(page, { tour: tourOf('Another first.', '', block('a.ml', diff(100, ...LONG)), 'Second.', '', block('b.ml', diff(1, ' one', '+two', ' three'))) });
	await stillHalf(page, 'the paragraph is another');
	assert.match(await page.locator('.ctr-tray').innerText(), /paragraph this was about is gone or changed.*First\./);
	await page.locator('.ctr-passage', { hasText: 'Second.' }).getByRole('button', { name: 'Comment on this paragraph' }).click();
	await stillHalf(page, 'chosen again');
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-passage', { hasText: 'Second.' }).locator('.ctr-thread').waitFor();
});

test('two boxes open at once do not disturb each other', concurrently, async t => {
	const parts = (one, two) => tourOf('First.', '', block('a.ml', one), 'Second.', '', ...two ? [block('a.ml', two)] : []);
	const [a, b] = [ROWS, [' let x = 1', '+let y = 2', '+let z = 3', ' let w = 4']];
	const page = await open(t, 'two', parts(diff(100, ...a), diff(106, ...b)));
	await clickLine(page, 'let other');
	await page.keyboard.type('about other');
	await clickLine(page, 'let z');
	await page.keyboard.type('about z');
	const boxes = () => page.evaluate(() => [...document.querySelectorAll('.ctr-writer')].map(w => [w.querySelector('textarea').value, w.querySelector('input').value]));
	assert.deepStrictEqual(await boxes(), [['about other', '103'], ['about z', '108']]);
	// The push made one hunk of the two.
	await update(page, { tour: parts(diff(200, ...a, ...b)) });
	assert.deepStrictEqual(await boxes(), [['about other', '203'], ['about z', '208']]);
	// `c` goes on with what is open and does not move it.
	await keys(page, 'Escape');
	assert.deepStrictEqual(await boxes(), [['about other', '203']]);
	await keys(page, 'k', 'c');
	await page.keyboard.type('!');
	assert.deepStrictEqual(await boxes(), [['about other!', '203']]);
	// While one is on its way, the reader writes the next, a paragraph's.
	await keys(page, 'Control+Enter');
	await page.locator('.ctr-passage', { hasText: 'First.' }).getByRole('button', { name: 'Comment on this paragraph' }).click({ force: true });
	await page.keyboard.type('mv');
	await page.locator('.ctr-change .ctr-thread').waitFor();
	await page.keyboard.type('vm');
	assert.strictEqual(await page.locator('.ctr-talk textarea').inputValue(), 'mvvm');
	assert.strictEqual(await progress(page), '0 of 1 changes viewed'.replace('changes', 'change'));
});

test('a comment on a hunk the author folded opens it, and it stays open', concurrently, async t => {
	const tour = words => tourOf(words, '', block('a.ml', diff(100, ...ROWS), ' collapsed').map(l => l.replace('<details open>', '<details>')), '## Later <!-- collapsed -->', '', 'Hidden.', '', block('b.ml', diff(1, ' one', '+two', ' three')));
	const page = await open(t, 'author folded', tour('First.'));
	assert.strictEqual(await page.locator('.ctr-change .ctr-l').first().isVisible(), false);
	await keys(page, 'c');
	await typeHalf(page);
	await stillHalf(page);
	await update(page, { tour: tour('First!') });
	await stillHalf(page, 'updated');
});

test('a view that is not shown keeps its texts, and so does a screen that is hidden', concurrently, async t => {
	const page = await open(t, 'views', tourOf('First.', '', block('a.ml', diff(100, ...ROWS)), 'Second.', '', block('b.ml', diff(1, ' one', '+two', ' three'))));
	await clickLine(page, 'let other');
	await page.keyboard.type('kept');
	await page.locator('.ctr-tabs button', { hasText: 'All' }).click();
	await update(page, { tour: tourOf('First.', '', block('a.ml', diff(110, ...ROWS))) });
	await page.locator('.ctr-tabs button', { hasText: 'Tour' }).click();
	await settle(page);
	const { text, numbers, above } = await writing(page);
	assert.deepStrictEqual([text, numbers, above], ['kept', '113-113', 'let other = 4']);
	// The edit mode of VS Code hides the screen, whatever is open in it.
	await page.locator('.ctr-bar button[aria-label="Find"]').click();
	await page.evaluate(() => { document.getElementById('review').style.display = 'none'; });
	await settle(page);
	await keys(page, 'm');
	assert.strictEqual(await page.locator('dialog').count(), 0);
	await page.evaluate(() => { document.getElementById('review').style.display = ''; });
	await settle(page);
	assert.strictEqual((await writing(page)).text, 'kept');
	assert.match(await progress(page), /^0 of/);
});

test('Escape while a character is being composed does not drop the text', concurrently, async t => {
	const page = await open(t, 'composing', SMALL);
	await keys(page, 'n', 'c');
	await page.keyboard.type('text');
	const escape = isComposing => page.locator('.ctr-writer textarea').evaluate((el, on) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: on, bubbles: true, cancelable: true })), isComposing);
	await escape(true);
	assert.strictEqual((await writing(page)).text, 'text');
	await escape(false);
	assert.strictEqual(await page.locator('.ctr-writer').count(), 0);
});

test('the search box goes on over an update, and finds things where they are now', concurrently, async t => {
	const page = await open(t, 'search', SMALL);
	await keys(page, '/');
	await page.keyboard.type('Last');
	await settle(page);
	await keys(page, 'ArrowLeft');
	await update(page, { tour: SMALL.replace('## Two', '## New\n\nLast but one.\n\n## Two') });
	assert.deepStrictEqual(await page.evaluate(() => { const i = document.activeElement; return [i.value, i.selectionStart]; }), ['Last', 3]);
	assert.strictEqual(await page.locator('.ctr-hit.is-text').count(), 2);
	await keys(page, 'ArrowDown');
	const wanted = await page.locator('.ctr-hit[aria-selected] .ctr-hit-where').textContent();
	await keys(page, 'Enter');
	assert.strictEqual((await here(page)).section, wanted);
});

test('why something wasted attention is not sent half, and not lost when it cannot be sent', concurrently, async t => {
	const page = await open(t, 'why', SMALL, { query: '&record', setup: p => p.clock.install() });
	const said = () => page.evaluate(() => window.hostLog.filter(([what]) => what === 'feedback').map(([, f]) => [f.startLine, f.text]));
	await keys(page, 'n', 'x', 'x');
	await page.keyboard.type('half');
	// VS Code takes the focus away; the reader comes back after a while.
	await page.evaluate(() => document.activeElement.blur());
	await update(page, { tour: SMALL.replace('First.', 'First of all.') });
	await page.clock.runFor(30000);
	assert.strictEqual(await page.locator('.ctr-strip input').isVisible(), true);
	assert.strictEqual((await said()).length, 1);
	await page.locator('.ctr-strip input').press('End');
	await page.keyboard.type(' a day');
	await keys(page, 'Enter');
	assert.strictEqual((await said()).pop()[1], 'half a day');
	assert.strictEqual(await page.locator('.ctr-strip').isVisible(), false);
	await page.clock.runFor(30000);
	assert.strictEqual((await said()).length, 2);
});

test('a reason that could not be sent is there again', concurrently, async t => {
	const page = await open(t, 'refused', SMALL);
	await page.evaluate(async tour => {
		window.mounted.unmount();
		window.tries = [];
		window.mounted = window.ChangeTourReview.mount(document.getElementById('review'), { feedback: async f => { window.tries.push(f.text); if (f.text && window.tries.length < 3) { throw new Error('no network'); } } }, { tour, reading: false });
	}, SMALL);
	await keys(page, 'n', 'x', 'x');
	await page.keyboard.type('too long');
	await keys(page, 'Enter');
	await page.locator('.ctr-strip', { hasText: 'Not sent: no network' }).waitFor();
	assert.strictEqual(await page.locator('.ctr-strip input').inputValue(), 'too long');
	await page.locator('.ctr-strip input').press('Enter');
	await settle(page);
	assert.strictEqual(await page.locator('.ctr-strip').isVisible(), false);
	assert.deepStrictEqual(await page.evaluate(() => window.tries), [undefined, 'too long', 'too long'].map(x => x ?? null).map((x, i) => i === 0 ? undefined : x));
});

test('after an update the same key is not taken for a reason on another hunk', concurrently, async t => {
	const page = await open(t, 'same key', tourOf('A.', '', block('a.ml', diff(1, '+a')), 'B.', '', block('b.ml', diff(1, '+b'))), { query: '&record' });
	await keys(page, 'x');
	await update(page, { tour: tourOf('B.', '', block('b.ml', diff(1, '+b'))) });
	await keys(page, 'g', 'x');
	assert.deepStrictEqual(await page.evaluate(() => window.hostLog.filter(([what]) => what === 'feedback').map(([, f]) => f.file)), ['a.ml', 'b.ml']);
});

test('two screens with one tour add to the marks, and do not take each other\'s', concurrently, async t => {
	const context = await browser.newContext();
	t.after(() => context.close());
	const start = async () => {
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		await page.goto(`http://127.0.0.1:${port}/?test`);
		await page.evaluate(([text]) => window.openTour('shared', text, { reading: false }), [SMALL]);
		return page;
	};
	const [one, two] = [await start(), await start()];
	const kept = page => page.evaluate(() => JSON.parse(localStorage.getItem('review:shared')));
	const both = async wanted => {
		for (const page of [one, two]) {
			await page.locator(`.ctr-progress[title="${wanted} of 4 changes viewed"]`).waitFor({ state: 'attached' });
		}
		await one.waitForTimeout(450);
	};
	await keys(one, 'n', 'm');
	await both(1);
	await keys(two, 'n', 'n', 'm');
	await both(2);
	assert.strictEqual((await kept(one)).viewed.length, 2);
	// Taking back counts, too, and moving about in one brings nothing back.
	await keys(one, 'm');
	await both(1);
	await keys(two, 'j', 'k');
	await two.waitForTimeout(450);
	const { viewed, cleared, by } = await kept(two);
	assert.deepStrictEqual([viewed.length, cleared.length, Object.values(by)], [1, 1, ['hand']]);
	assert.deepStrictEqual([await checked(one), await checked(two)], [['b.ml'], ['b.ml']]);
});

test('in a folded section `m` is about the section, and `o` opens the section first', concurrently, async t => {
	const page = await open(t, 'folded m', SMALL);
	const opened = () => page.evaluate(() => window.hostLog.filter(([what]) => what === 'openFile').map(([, f]) => f.file));
	await keys(page, 'J');
	const toggle = page.locator('.ctr-head-toggle').first();
	await toggle.click();
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
	assert.strictEqual(await page.locator('.ctr-head input').first().isChecked(), true);
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), []);
	assert.strictEqual(await toggle.getAttribute('aria-expanded'), 'false');
	await keys(page, 'o');
	assert.strictEqual(await toggle.getAttribute('aria-expanded'), 'true');
	assert.ok((await here(page)).changeSeen);
	assert.deepStrictEqual(await opened(), ['a.ml']);
	// Open, both are about the hunk again.
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), ['a.ml']);
	// A folded file in All changes is the same.
	await keys(page, 'a', 'g');
	const file = page.locator('.ctr-file').first();
	if (await file.locator('.ctr-file-body').isVisible()) {
		await file.locator('.ctr-head-toggle').click();
	}
	await keys(page, 'o');
	assert.ok(await file.locator('.ctr-change').first().isVisible());
});

test('a tick there was no time to see is not undone, by box or key', concurrently, async t => {
	const page = await open(t, 'unseen', SMALL);
	const marksNow = async () => (await remembered(page)).viewed;
	const tickElsewhere = marks => update(page, { marks: { viewed: Object.fromEntries(marks.map(m => [m, 'reading'])), cleared: [] } });
	const box = page.locator('.ctr-change input').first();
	await keys(page, 'n', 'm');
	const one = await marksNow();
	// A tick by hand was seen.
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), []);
	await marksNow();

	for (const [what, press] of [['m', () => keys(page, 'm')], ['click', () => box.click()]]) {
		await tickElsewhere(one);
		await press();
		assert.deepStrictEqual(await checked(page), ['a.ml'], what);
		assert.deepStrictEqual(Object.values((await remembered(page)).by), ['hand'], what);
		// Now it has been seen.
		await press();
		assert.deepStrictEqual(await checked(page), [], what);
		await marksNow();
	}

	await keys(page, 'V');
	const section = await marksNow();
	await keys(page, 'V');
	await marksNow();
	await tickElsewhere(section);
	await keys(page, 'V');
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
	await keys(page, 'V');
	assert.deepStrictEqual(await checked(page), []);
	await marksNow();

	// After a second the key means what it says.
	await tickElsewhere(one);
	await page.waitForTimeout(1100);
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), []);

	// The box is not replaced under the pointer.
	await box.hover();
	await page.mouse.down();
	await update(page, { tour: SMALL.replace('First.', 'Changed.') });
	await page.mouse.up();
	await page.getByText('Changed.').first().waitFor();
	assert.deepStrictEqual(await checked(page), ['a.ml']);
});

test('a tick by reading is not undone by a key pressed at once', concurrently, async t => {
	const page = await open(t, 'unseen reading', SMALL, { more: { reading: QUICK } });
	await keys(page, 'J');
	await page.waitForFunction(() => document.querySelector('.ctr-change input').checked, undefined, { polling: 50 });
	await keys(page, 'm');
	assert.deepStrictEqual(await checked(page), ['a.ml', 'b.ml']);
});

test('the server beside the page keeps the log and gives the marks back', { skip }, async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-log-'));
	const logging = await serve(port + 1, built, dir);
	t.after(() => logging.close());
	const home = `http://127.0.0.1:${logging.address().port}`;
	const visit = async () => {
		const context = await browser.newContext();
		t.after(() => context.close());
		const page = await context.newPage();
		await page.goto(`${home}/?test`);
		await page.evaluate(([text, reading]) => window.openTour('small.changetour.md', text, { reading }), [SMALL, QUICK]);
		return page;
	};
	const first = await visit();
	assert.match(await first.locator('#kept').innerText(), /keeps a record/);
	await keys(first, 'J');
	await first.waitForTimeout(1300);
	const box = first.locator('.ctr-change input').first();
	await box.click();
	// The first click keeps a box that reading has only just ticked, or ticks an empty one.
	if (await box.isChecked()) {
		await box.click();
	}
	await keys(first, 'x', 'x');
	await first.keyboard.type('too long');
	// Closed without a word: the last batch arrives all the same.
	await first.close({ runBeforeUnload: false });
	const files = () => fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)));
	for (let i = 0; i < 40 && !files()[0]?.some(e => e.type === 'close'); i++) {
		await new Promise(r => setTimeout(r, 50));
	}
	const [lines] = files();
	assert.deepStrictEqual([lines[0].type, lines[0].tour], ['session', 'small.changetour.md']);
	assert.ok(lines.some(e => e.type === 'open') && lines.some(e => e.type === 'view'));
	assert.ok(lines.some(e => e.type === 'mark' && !e.on) && lines.some(e => e.type === 'close'));
	assert.ok(lines.some(e => e.type === 'said' && e.kind === 'wasted'));
	// Another browser, with no marks of its own.
	const second = await visit();
	await second.locator('.ctr-change').first().waitFor();
	assert.deepStrictEqual(await checked(second), ['b.ml']);
	await second.waitForTimeout(1300);
	assert.ok(!(await checked(second)).includes('a.ml'), 'cleared by hand, and still clear');

	const post = (body, headers = {}, at = '/log') => fetch(home + at, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', origin: home, ...headers } }).then(r => r.status);
	const good = { session: 'abcdefgh-1', tour: 't', events: [{ type: 'x' }] };
	assert.strictEqual(await post(good), 204);
	assert.strictEqual(await post(good, { origin: 'http://evil.example' }), 403);
	assert.strictEqual(await post(good, { 'content-type': 'text/plain' }), 415);
	assert.strictEqual(await post(good, {}, '/index.html'), 404);
	assert.strictEqual(await post('{'), 400);
	assert.strictEqual(await post({ ...good, session: '../../../../x' }), 400);
	assert.strictEqual(await post({ ...good, events: ['x'] }), 400);
	assert.strictEqual(await post({ ...good, events: [{ type: 'x'.repeat(600 * 1024) }] }), 413);
	// A name of another site that points here.
	const status = await new Promise((resolve, reject) => http.get({ port: logging.address().port, host: '127.0.0.1', path: '/log/marks?tour=t', headers: { host: 'evil.example' } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject));
	assert.strictEqual(status, 403);
	for (const at of ['/../package.json', '/%2e%2e/%2e%2e/package.json', '/examples/..%2f..%2fpackage.json']) {
		assert.strictEqual(await new Promise(r => http.get({ port: logging.address().port, host: '127.0.0.1', path: at }, x => { x.resume(); r(x.statusCode); })), 404, at);
	}
	// What was refused is not in it.
	assert.deepStrictEqual(files().filter(l => l[0].session === good.session), [[{ type: 'session', session: good.session, tour: 't' }, { type: 'x' }]]);
	assert.ok(files().every(l => l[0].session === good.session || l[0].tour === 'small.changetour.md'));
});

test('600 hunks open in under a second and scroll without stutter', { skip }, async t => {
	const page = await open(t, 'synthetic', make());
	const opened = await page.evaluate(() => window.openedIn);
	assert.ok(opened < 1000, `opened in ${opened} ms`);
	const drawn = await page.locator('.ctr-l').count();
	assert.ok(drawn < 3000, `${drawn} lines drawn`);
	const scroll = () => page.evaluate(async () => {
		const box = document.querySelector('.ctr-scroll');
		box.scrollTop = 0;
		const times = [];
		let last = performance.now();
		for (let i = 0; i < 180; i++) {
			box.scrollTop += 300;
			await new Promise(requestAnimationFrame);
			const now = performance.now();
			times.push(now - last);
			last = now;
		}
		times.sort((a, b) => a - b);
		return { p95: times[Math.floor(times.length * 0.95)], max: times[times.length - 1] };
	});
	// Other work on the machine can only make frames longer, so the best of
	// three passes says most about the screen.
	let slow = await scroll();
	for (let i = 0; i < 2 && slow.p95 >= 34; i++) {
		t.diagnostic(`again; 95% of the frames within ${Math.round(slow.p95)} ms`);
		slow = await scroll();
	}
	t.diagnostic(`opened in ${Math.round(opened)} ms; frames while scrolling: 95% within ${Math.round(slow.p95)} ms, longest ${Math.round(slow.max)} ms`);
	assert.ok(slow.p95 < 34, JSON.stringify(slow));
	assert.ok(await page.locator('.ctr-l').count() < 6000);
});

const filesHeading = '## The changed files <!-- changetour:files -->';

test('changed files use ordinary passages and open only the requested diff', concurrently, async t => {
	const files = [
		{ file: 'src/row.ts', patch: diff(9, '-const old = 1;', '+const row = 2;') },
		{ file: 'test/row.ts', patch: diff(4, '+check(row);') },
		{ file: 'images/row.png' },
		{ file: 'out/a.txt', patch: diff(1, '+a') },
		{ file: 'out/b.txt', patch: diff(1, '+b') },
	];
	const tour = tourOf('## Rules', '', 'A row.', '', block(files[0].file, files[0].patch),
		filesHeading, '', '### Checker', '', 'In order.', '',
		'- `src/row.ts`: Check a **row**.', '  - Keep its labels.',
		'- `test/row.ts`, `images/row.png`: Examples.', '', '### Generated', '', '- `out/**`: Saved output.');
	const page = await open(t, 'descriptions', tour);
	assert.strictEqual(await page.locator('.ctr-file-item').count(), 0);
	assert.ok(await page.locator('.ctr-passage li code').count() >= 4);
	await update(page, { pullRequest: { files } });
	const rows = page.locator('.is-description');
	assert.strictEqual(await rows.count(), 3);
	assert.strictEqual(await rows.locator('.ctr-change').count(), 0);
	assert.strictEqual(await page.locator('.ctr-notice').count(), 0);
	assert.strictEqual(await rows.first().locator('strong').textContent(), 'row');
	assert.match(await rows.first().innerText(), /Keep its labels/);
	assert.match(await rows.last().innerText(), /2 files/);
	await rows.last().locator('button').first().click();
	assert.strictEqual(await rows.last().locator('.ctr-file-item').count(), 3);
	assert.strictEqual(await rows.locator('.ctr-change').count(), 0);
	await rows.first().locator('.ctr-file-item-toggle').click();
	await rows.first().locator('.ctr-check input').check();
	assert.strictEqual(await page.locator('.ctr-change input').first().isChecked(), true);
	assert.strictEqual(await progress(page), '1 of 1 change viewed');
	await rows.first().getByRole('button', { name: 'Show lines around' }).click();
	await page.waitForFunction(() => window.hostLog.some(([kind]) => kind === 'loadLines'));
	await rows.first().locator('.ctr-where button').click();
	assert.strictEqual(await page.locator('.ctr-change.is-here').count(), 1);
	const group = rows.nth(1);
	await group.locator('.ctr-file-item-toggle').click();
	await group.locator('.ctr-file-item-toggle').nth(2).click();
	await group.getByText('Open file').click();
	assert.strictEqual(await page.evaluate(() => window.hostLog.find(([k]) => k === 'openFile')[1].file), 'images/row.png');
	await group.locator('.ctr-file-item-toggle').nth(1).click();
	await clickLine(page, 'check(row)');
	await page.keyboard.type('Why?');
	await keys(page, 'Control+Enter');
	await group.locator('.ctr-comment').waitFor();
	assert.deepStrictEqual(await posted(page), [['test/row.ts', 'new', 4, 4, 'Why?']]);
});

test('changed files leave 92,000 lines unsplit on opening', concurrently, async t => {
	const base = tourOf('## Overview', '', 'Review the rules.');
	const page = await open(t, 'timing', base);
	const result = await page.evaluate(([intro, heading]) => {
		const files = Array.from({ length: 438 }, (_, i) => {
			const count = i < 20 ? 211 : 210;
			return { file: 'rules/' + i + '.ts', patch: '@@ -0,0 +1,' + count + ' @@\n' + '+const value = 42;\n'.repeat(count) };
		});
		const tour = intro + '\n\n' + heading + '\n' + files.map(({ file }, i) =>
			(i % 20 ? '' : '\n### Part ' + (i / 20 + 1) + '\n\n') + '- `' + file + '`: Check the value.').join('\n');
		const time = text => {
			const start = performance.now();
			window.openTour('speed', text, { pullRequest: { files }, reading: false });
			document.querySelector('.ctr-page').getBoundingClientRect();
			return performance.now() - start;
		};
		const without = time(intro);
		const split = String.prototype.split;
		let parsed = 0;
		try {
			String.prototype.split = function (...args) {
				if (this.startsWith('@@ ')) {
					parsed++;
				}
				return split.apply(this, args);
			};
			const withFiles = time(tour);
			const before = parsed;
			const drawn = document.querySelectorAll('.ctr-change').length;
			document.querySelector('.ctr-file-item-toggle').click();
			return { without, withFiles, before, drawn, parsed };
		} finally {
			String.prototype.split = split;
		}
	}, [base, filesHeading]);
	t.diagnostic(JSON.stringify(result));
	assert.strictEqual(result.before, 0);
	assert.strictEqual(result.drawn, 0);
	assert.ok(result.parsed > 0);
	assert.ok(result.withFiles <= result.without + 150);
});

test('changed files can be searched, stepped through and folded on a phone', concurrently, async t => {
	const file = 'src/one/two/three/four/five/six/seven/eight/Label.ts';
	const tour = tourOf(filesHeading, '', '### Labels', '', '- `' + file + '`: Explain the label.', '- `test/**`: Verify diagnostics.');
	const files = [{ file, patch: diff(10, '+const label = "example";') }, { file: 'test/a.ts', patch: diff(14, '+checkLabel();') }];
	const page = await open(t, 'phone', tour, { width: 390, more: { pullRequest: { files } } });
	const rows = page.locator('.is-description');
	await keys(page, 'j');
	assert.match(await page.locator('.is-description.is-here').innerText(), /Verify diagnostics/);
	await keys(page, 'k');
	assert.match(await page.locator('.is-description.is-here').innerText(), /Explain the label/);
	assert.ok(await rows.first().evaluate(row => {
		const name = row.querySelector('.ctr-name').getBoundingClientRect();
		return name.right <= innerWidth && name.width > 30 && row.querySelector('p').getBoundingClientRect().top >= name.bottom;
	}));
	await page.locator('.ctr-head-toggle').last().click();
	assert.strictEqual(await rows.first().isVisible(), false);
	await keys(page, '/');
	await page.getByRole('combobox').fill('diagnostics');
	await keys(page, 'Enter');
	assert.match(await page.locator('.is-description.is-here').innerText(), /Verify diagnostics/);
	assert.strictEqual(await page.locator('.ctr-change').count(), 0);
	await keys(page, '/');
	await page.getByRole('combobox').fill('checkLabel');
	await page.locator('.ctr-hit.is-code').click();
	assert.match(await page.locator('.ctr-change.is-here').innerText(), /checkLabel/);
});

test('changed files count and show only the present patch after a push', concurrently, async t => {
	const file = 'src/row.ts';
	const tour = tourOf('## Rules', '', 'Compare.', '', block(file, diff(1, '+const old = 1;')),
		filesHeading, '', '- `src/row.ts`: Compare rows.');
	const page = await open(t, 'current', tour, { more: { pullRequest: { files: [{ file, patch: diff(1, '+const current = 2;') }] } } });
	const row = page.locator('.is-description');
	assert.strictEqual(await row.locator('.ctr-file-item-count').textContent(), '+1');
	await row.locator('.ctr-file-item-toggle').click();
	assert.strictEqual(await row.locator('.ctr-change').count(), 1);
	await row.getByText('current').first().waitFor();
	await update(page, { pullRequest: { files: [{ file }] } });
	assert.strictEqual(await row.locator('.ctr-file-item-count').textContent(), '');
	assert.match(await row.innerText(), /No patch available/);
});

test('changedSince flags described files and counts only their unshown hunks as missing', concurrently, async t => {
	const shown = diff(1, '+let row = 1;');
	const files = [
		{ file: 'src/row.ts', patch: shown + '\n' + diff(30, '+check(row);') },
		{ file: 'test/a.ts', patch: diff(2, '+same();') },
		{ file: 'test/b.ts', patch: diff(4, '+different();') },
	];
	const tour = tourOf('## Rows', '', 'Define rows.', '', block(files[0].file, shown), filesHeading, '',
		'- `test/**`: Exercise the rules.', '- `src/row.ts`: Check rows.');
	const page = await open(t, 'changed-since', tour, { more: { pullRequest: { files } } });
	const notice = page.locator('.ctr-notice');
	assert.strictEqual(await notice.count(), 0);
	await update(page, { pullRequest: { files, changedSince: ['src/row.ts', 'test/b.ts'] } });
	assert.strictEqual(await notice.innerText(), '2 described files changed since this tour was written. Show');
	const rows = page.locator('.is-description');
	assert.strictEqual(await rows.locator('.ctr-since:visible').count(), 2);
	await notice.getByText('Show').click();
	const children = rows.first().locator('.ctr-file-item-body .ctr-file-item');
	assert.strictEqual(await children.count(), 2);
	assert.doesNotMatch(await children.first().innerText(), /changed after this tour/);
	assert.match(await children.last().innerText(), /changed after this tour/);
	assert.strictEqual(await rows.locator('.ctr-change').count(), 0);
	const end = page.locator('.ctr-ending');
	assert.match(await end.innerText(), /2 changes the tour says nothing about/);
	await end.getByText('Show').click();
	assert.strictEqual(await page.getByText('Not in the tour.', { exact: true }).count(), 2);
	assert.match(await page.locator('.ctr-change.is-here').innerText(), /check\(row\)/);
});
