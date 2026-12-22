/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Serves the test page of the review screen, with the tours in examples/.
//
//   node scripts/review-screen/serve.js [port] [folder with the built page]
//
// Then open http://127.0.0.1:<port>/?tour=/examples/2339.changetour.md

const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/plain', '.json': 'application/json' };

function serve(port, page = path.join(root, 'dist', 'review-screen')) {
	const page_ = path.resolve(page);
	const server = http.createServer((req, res) => {
		const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		const base = name.startsWith('/examples/') ? path.join(root, 'examples') : page_;
		const file = path.join(base, name === '/' ? 'index.html' : name.replace(/^\/examples\//, '/'));
		if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
			res.writeHead(404).end('Not found');
			return;
		}
		res.writeHead(200, { 'content-type': `${TYPES[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve, reject) => {
		server.on('error', reject);
		server.listen(port, '127.0.0.1', () => resolve(server));
	});
}

module.exports = { serve };

if (require.main === module) {
	const port = parseInt(process.argv[2] || '8123', 10);
	serve(port, process.argv[3]).then(() => console.log(`http://127.0.0.1:${port}/?tour=/examples/2339.changetour.md`));
}
