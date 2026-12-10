// Runs the app on this computer, and makes a folder to publish it.
//   npm start        open http://127.0.0.1:8080 (only this computer can open it)
//   npm run build    copy the app into dist/, ready for GitHub Pages or any static host
// It serves only the files listed below, nothing else from your computer. No dependencies.

import { createServer } from 'node:http';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// The app's own files.
export const APP_FILES = ['index.html', 'app.js', 'config.js', 'koinos.js', 'connect-button-kit.js', 'style.css'];
// Wallet and chain code from node_modules (exact versions in package.json): served at lib/.
export const LIBS = Object.freeze({
  'lib/long.js': 'node_modules/long/umd/index.js',
  'lib/koinos.min.js': 'node_modules/koilib/dist/koinos.min.js',
  'lib/kondor.min.js': 'node_modules/kondor-js/dist/kondor.min.js',
});
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

/** Where a web path's file is on disk, or null when it is not one of the app's files. */
export function fileFor(path, root = HERE, libRoot = root) {
  const name = path === '/' ? 'index.html' : String(path).replace(/^\//, '');
  if (APP_FILES.includes(name)) return join(root, name);
  if (Object.hasOwn(LIBS, name)) return join(libRoot, LIBS[name]);
  return null;
}

/** A web server for the app. */
export function createAppServer(root = HERE, libRoot = root) {
  return createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const file = req.method === 'GET' ? fileFor(path, root, libRoot) : null;
    let body;
    try {
      body = file && readFileSync(file);
    } catch {
      body = null;
    }
    if (!body) {
      res.writeHead(file ? 500 : 404, { 'content-type': 'text/plain' });
      return res.end(file ? 'Run "npm install" first.' : 'Not found');
    }
    res.writeHead(200, { 'content-type': TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
}

/** Copies the app into out (default dist/), ready to publish. Returns the files written. */
export function build(out = join(HERE, 'dist'), root = HERE, libRoot = root) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'lib'), { recursive: true });
  const written = [];
  for (const name of [...APP_FILES, ...Object.keys(LIBS)]) {
    copyFileSync(fileFor(`/${name}`, root, libRoot), join(out, name));
    written.push(name);
  }
  return written;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--build')) {
    console.log(`Wrote ${build().length} files to dist/. Publish that folder.`);
  } else {
    const port = Number(process.env.PORT) || 8080;
    createAppServer().listen(port, '127.0.0.1', () => console.log(`Your app is running: open http://127.0.0.1:${port}  (Ctrl+C stops it)`));
  }
}
