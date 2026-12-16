// @ts-check
/**
 * Serves the repository over http for manual testing: Chrome runs extensions on
 * file:// pages only with "Allow access to file URLs" turned on, http just works.
 *
 *   npm run playground            → http://localhost:8080/tests/playground.html
 *   node scripts/serve.js 9000    → another port
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** @type {Record<string, string>} */
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Starts the server.
 * @param {number} port  0 picks a free port.
 * @returns {Promise<http.Server>}
 */
function startServer(port) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const filePath = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
    // Never serve anything outside the repository.
    if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(response);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (require.main === module) {
  const port = Number(process.argv[2]) || 8080;
  startServer(port).then(() => {
    console.log(`Playground: http://localhost:${port}/tests/playground.html`);
  });
}

module.exports = { startServer };
