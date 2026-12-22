/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Serves the folder it is in, and with --log keeps what the page reports about
// reading: one file of JSON lines for each time a tour is opened.
//
//   node serve.mjs [--host 127.0.0.1] [--port 8123] [--log DIR]
//
// Then open http://127.0.0.1:8123/?tour=<a tour in this folder>, or drop one
// on the page. It has no accounts: with --host it is open to whoever can reach
// it, and all readers' marks are the same marks.

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.md': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
/** The marks of a tour of a thousand hunks fit; nothing else is as large. */
const LARGEST = 512 * 1024;
const SESSION = /^[\w-]{8,64}$/;

/** Another site's name for this address does not count as our own origin. */
function isOurs(host, bound) {
	let name;
	try {
		name = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
	} catch {
		return false;
	}
	const mine = os.hostname().toLowerCase();
	return net.isIP(name) !== 0 || ['localhost', bound.toLowerCase(), mine, mine.replace(/\.local$/, ''), `${mine.replace(/\.local$/, '')}.local`].includes(name);
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		const parts = [];
		let size = 0;
		req.on('data', part => {
			size += part.length;
			if (size > LARGEST) {
				reject(Object.assign(new Error('Too large'), { status: 413 }));
				req.resume();
			} else {
				parts.push(part);
			}
		});
		req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
		req.on('error', reject);
	});
}

class Log {
	constructor(dir) {
		this.dir = path.resolve(dir);
		fs.mkdirSync(this.dir, { recursive: true });
		this.writing = Promise.resolve();
		/** The file of each session. */
		this.files = new Map();
		for (const name of this.names()) {
			this.files.set(name.replace(/^.*?Z_|\.jsonl$/g, ''), name);
		}
	}

	names() {
		return fs.readdirSync(this.dir).filter(n => /^\d{4}-[\dT-]+Z_[\w-]+\.jsonl$/.test(n)).sort();
	}

	async append({ session, tour, events }) {
		const ok = typeof session === 'string' && SESSION.test(session) && typeof tour === 'string' && tour.length <= 300
			&& Array.isArray(events) && events.length > 0 && events.length <= 1000 && events.every(e => e && typeof e === 'object' && !Array.isArray(e) && typeof e.type === 'string');
		if (!ok) {
			throw Object.assign(new Error('Not a batch of events'), { status: 400 });
		}
		const lines = [];
		let name = this.files.get(session);
		if (!name) {
			name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${session}.jsonl`;
			this.files.set(session, name);
			lines.push({ type: 'session', session, tour });
		}
		// One after the other: batches arrive together when a page closes.
		const write = this.writing.catch(() => { }).then(() => fs.promises.appendFile(path.join(this.dir, name), [...lines, ...events].map(e => JSON.stringify(e) + '\n').join('')));
		this.writing = write;
		await write;
	}

	/** The marks as the sessions with this tour left them, played again from the beginning. */
	async marks(tour) {
		await this.writing.catch(() => { });
		const by = new Map();
		const cleared = new Set();
		for (const name of this.names()) {
			const text = await fs.promises.readFile(path.join(this.dir, name), 'utf8');
			const events = text.split('\n').flatMap(line => {
				try {
					return line ? [JSON.parse(line)] : [];
				} catch {
					// Cut off when the computer went down.
					return [];
				}
			});
			if (events[0]?.type !== 'session' || events[0].tour !== tour) {
				continue;
			}
			for (const e of events) {
				if (e.type === 'mark' && Array.isArray(e.marks)) {
					for (const m of e.marks) {
						if (e.on) {
							by.set(m, e.by === 'reading' ? 'reading' : 'hand');
							cleared.delete(m);
						} else {
							by.delete(m);
							cleared.add(m);
						}
					}
				}
			}
		}
		return { viewed: [...by.keys()], by: Object.fromEntries(by), cleared: [...cleared] };
	}
}

/** `more` names further folders: `{ '/examples/': dir }`. */
export function serve({ folder, host = '127.0.0.1', port = 8123, log, more = {} }) {
	const kept = log === undefined ? undefined : new Log(log);
	const places = Object.entries({ ...more, '/': folder }).map(([at, dir]) => [at, fs.realpathSync(dir)]);

	const handle = async (req, res) => {
		const say = (status, text = '', type = 'text/plain') => {
			res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
			res.end(req.method === 'HEAD' ? undefined : text);
		};
		if (!isOurs(req.headers.host ?? '', host)) {
			return say(403, 'Unknown host name');
		}
		const url = new URL(req.url, 'http://x');
		if (req.method === 'POST') {
			if (!kept || url.pathname !== '/log') {
				return say(404, 'Not found');
			}
			if (req.headers.origin !== `http://${req.headers.host}`) {
				return say(403, 'Only for the page served here');
			}
			if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
				return say(415, 'Only JSON');
			}
			let body;
			try {
				body = JSON.parse(await readBody(req));
			} catch (e) {
				return say(e.status ?? 400, e.status ? e.message : 'Not JSON');
			}
			await kept.append(body ?? {});
			return say(204);
		}
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			return say(405, 'Only GET and POST');
		}
		if (kept && url.pathname === '/log/marks') {
			return say(200, JSON.stringify(await kept.marks(url.searchParams.get('tour') ?? '')), 'application/json');
		}
		const name = decodeURIComponent(url.pathname);
		const [at, dir] = places.find(([p]) => name.startsWith(p));
		let file;
		try {
			// The real path: a link does not lead out of the folder.
			file = fs.realpathSync(path.join(dir, name === '/' ? 'index.html' : name.slice(at.length)));
		} catch {
			return say(404, 'Not found');
		}
		if (!file.startsWith(dir + path.sep) || !fs.statSync(file).isFile() || kept && file.startsWith(fs.realpathSync(kept.dir) + path.sep)) {
			return say(404, 'Not found');
		}
		const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
		const data = await fs.promises.readFile(file);
		// So the page knows without asking.
		say(200, kept && path.basename(file) === 'index.html' ? data.toString('utf8').replace('<body', '<body data-log') : data, type);
	};

	const server = http.createServer((req, res) => {
		handle(req, res).catch(e => {
			if (!res.headersSent) {
				res.writeHead(e.status ?? (e instanceof URIError ? 400 : 500), { 'content-type': 'text/plain; charset=utf-8' });
			}
			res.end(e.status ? e.message : 'That did not work');
			if (!e.status && !(e instanceof URIError)) {
				console.error(e);
			}
		});
	});
	return new Promise((resolve, reject) => {
		server.on('error', reject);
		server.listen(port, host, () => resolve(server));
	});
}

const usage = 'Usage: node serve.mjs [--host 127.0.0.1] [--port 8123] [--log DIR]';

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { parseArgs } = await import('node:util');
	let values;
	try {
		({ values } = parseArgs({ options: { host: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '8123' }, log: { type: 'string' }, help: { type: 'boolean' } } }));
	} catch (e) {
		console.error(`${e.message}\n${usage}`);
		process.exit(2);
	}
	if (values.help) {
		console.log(usage);
	} else {
		const { host, port, log } = values;
		const server = await serve({ folder: path.dirname(fileURLToPath(import.meta.url)), host, port: Number(port), log });
		console.log(`http://${net.isIPv6(host) ? `[${host}]` : host}:${server.address().port}/${log ? `  Reading is recorded in ${path.resolve(log)}` : ''}`);
	}
}
