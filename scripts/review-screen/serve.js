/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Serves the built test page of the review screen, with the tours in examples/.
//
//   node scripts/review-screen/serve.js [port] [folder with the built page] [folder for the log]
//
// Then open http://127.0.0.1:<port>/?tour=/examples/2339.changetour.md

const path = require('path');

const root = path.join(__dirname, '..', '..');

async function serve(port, folder = path.join(root, 'dist', 'review-screen'), log) {
	const own = await import('../../webviews/reviewScreen/testPage/serve.mjs');
	return own.serve({ folder, port, log, more: { '/examples/': path.join(root, 'examples') } });
}

module.exports = { serve };

if (require.main === module) {
	const port = parseInt(process.argv[2] || '8123', 10);
	serve(port, process.argv[3], process.argv[4]).then(() => console.log(`http://127.0.0.1:${port}/?tour=/examples/2339.changetour.md`));
}
