/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// A page around the review screen that keeps everything in memory (and what
// the reviewer did, per tour, in localStorage). Open a tour with the button,
// by dropping it, or with `?tour=<url>`.
/* global ChangeTourReview */
(() => {
	const query = new URLSearchParams(location.search);
	const element = document.getElementById('review');
	const picker = document.getElementById('pick');
	let mounted;
	let comments = 0;
	const wait = ms => new Promise(r => setTimeout(r, ms));
	const log = window.hostLog = [];

	const makeHost = name => ({
		openFile: t => { log.push(['openFile', t]); },
		openLink: url => { log.push(['openLink', url]); if (!query.has('test')) window.open(url, '_blank', 'noopener'); },
		remember: memory => { log.push(['remember', memory]); localStorage.setItem(`review:${name}`, JSON.stringify(memory)); },
		async loadLines(t) {
			log.push(['loadLines', t]);
			await wait(50);
			// We have no repository here; say so, in the right place.
			const last = 1200;
			return Array.from({ length: Math.max(0, Math.min(t.endLine, last) - t.startLine + 1) }, (_, i) => `// line ${t.startLine + i} of ${t.file} (made up by the test page)`);
		},
		async postComment(c) {
			log.push(['postComment', c]);
			await wait(150);
			if (c.body.includes('fail')) {
				throw new Error('the test page was asked to fail');
			}
			const { body, ...where } = c;
			return { id: `t${++comments}`, ...where, comments: [{ id: `c${comments}`, author: 'you', createdAt: new Date().toISOString(), body }] };
		},
		async reply(thread, body) {
			log.push(['reply', thread.id, body]);
			await wait(150);
			return { id: `c${++comments}`, author: 'you', createdAt: new Date().toISOString(), body };
		},
		renderExample(el, program, options) {
			if (options.language !== 'hazel') {
				el.textContent = program;
				return { update() { }, unmount() { el.textContent = ''; } };
			}
			const branch = options.side === 'before' ? 'dev' : query.get('branch') || 'parameterized-types-4';
			const base = query.get('examples') || 'https://build.hazel.org';
			const src = p => `${base}/${branch}/?name=${encodeURIComponent('example')}&share=${encodeURIComponent(p)}`;
			const frame = document.createElement('iframe');
			frame.title = options.side ? `Hazel, ${options.side} the change` : 'Hazel';
			frame.allow = 'focus-without-user-activation \'none\'';
			frame.src = src(program);
			el.append(frame);
			return {
				update(p) { if (frame.src !== src(p)) frame.src = src(p); },
				unmount() { frame.remove(); },
			};
		},
	});

	function open(name, tour, more) {
		mounted?.unmount();
		picker.hidden = true;
		element.hidden = false;
		let memory;
		try { memory = JSON.parse(localStorage.getItem(`review:${name}`) ?? 'null') ?? undefined; } catch { }
		const started = performance.now();
		mounted = window.mounted = ChangeTourReview.mount(element, makeHost(name), { tour, memory, tourFile: `.changetours/${name}`, appearance: query.get('appearance') ?? undefined, ...more });
		document.body.offsetHeight;
		window.openedIn = performance.now() - started;
		document.title = name;
	}
	window.openTour = open;

	const read = async file => file && open(file.name, await file.text());
	document.getElementById('file').addEventListener('change', e => read(e.target.files[0]));
	document.addEventListener('dragover', e => e.preventDefault());
	document.addEventListener('drop', e => { e.preventDefault(); read(e.dataTransfer.files[0]); });
	const url = query.get('tour');
	if (url) {
		fetch(url).then(r => r.ok ? r.text() : Promise.reject(new Error(`${r.status} for ${url}`)))
			.then(text => open(url.split('/').pop(), text))
			.catch(e => { document.getElementById('problem').textContent = e.message; });
	}
})();
