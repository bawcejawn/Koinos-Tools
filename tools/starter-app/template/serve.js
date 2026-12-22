// Runs the app on this computer, and makes a folder to publish it.
//   npm start        open http://127.0.0.1:8080 (only this computer can open it)
//   npm run practice the same app with fake coins and a throwaway wallet, on the local test chain kit (practice.js)
//   npm run contract:deploy  build your own contract (contract/) and put it on that test chain
//   npm run build    copy the app into dist/, ready for GitHub Pages or any static host
// It serves only the files listed below, nothing else from your computer. No dependencies.

import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));

// The app's own files. Made a new file (a script, a picture)? Add its name here, or the browser gets "Not found".
export const APP_FILES = ['index.html', 'app.js', 'config.js', 'koinos.js', 'send.js', 'mana-station.js', 'guestbook.js', 'guestbook-abi.js', 'connect-button-kit.js', 'style.css'];
// Wallet and chain code from node_modules (exact versions in package.json): served at lib/.
export const LIBS = Object.freeze({
  'lib/long.js': 'node_modules/long/umd/index.js',
  'lib/koinos.min.js': 'node_modules/koilib/dist/koinos.min.js',
  'lib/kondor.min.js': 'node_modules/kondor-js/dist/kondor.min.js',
});
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

/** Where a web path's file is on disk, or null when it is not one of the app's files. */
export function fileFor(path, root = HERE, libRoot = root) {
  const name = path === '/' ? 'index.html' : String(path).replace(/^\//, '');
  if (APP_FILES.includes(name)) return join(root, name);
  if (Object.hasOwn(LIBS, name)) return join(libRoot, LIBS[name]);
  return null;
}

/** A web server for the app. files: { name: () => text } served instead of the file on disk (practice mode). */
export function createAppServer(root = HERE, libRoot = root, { files = {}, log = () => {} } = {}) {
  const server = createServer((req, res) => {
    const no = (status, text) => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end(text); };
    // Only pages opened by this computer's own name: a website that points its name at 127.0.0.1 gets nothing.
    const { port } = server.address() ?? {};
    const names = ['127.0.0.1', 'localhost'].flatMap((h) => (port === 80 ? [h, `${h}:80`] : [`${h}:${port}`]));
    if (!names.includes(String(req.headers.host).toLowerCase())) return no(421, 'Wrong address');
    let path;
    try {
      path = new URL(req.url, 'http://x').pathname;
    } catch {
      return no(400, 'Bad address');
    }
    const file = req.method === 'GET' ? fileFor(path, root, libRoot) : null;
    const name = path === '/' ? 'index.html' : path.slice(1);
    let body;
    try {
      body = file && (Object.hasOwn(files, name) ? files[name]() : readFileSync(file));
    } catch (e) {
      if (Object.hasOwn(files, name)) log(e.message);
      body = null;
    }
    if (!body) {
      if (!file && /^[\w-]+\.\w+$/.test(name) && existsSync(join(root, name))) log(`${name} is in your folder but not in APP_FILES (serve.js), so it is not served. Add its name there, then start again.`);
      return file ? no(500, `Could not read ${name}. Did you run "npm install"?`) : no(404, 'Not found');
    }
    res.writeHead(200, { 'content-type': TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin', 'x-frame-options': 'DENY' });
    res.end(body);
  });
  return server;
}

/** Copies the app into out (default dist/), ready to publish. Returns the files written. */
export function build(out = join(HERE, 'dist'), root = HERE, libRoot = root) {
  rmSync(out, { recursive: true, force: true });
  const written = [];
  for (const name of [...APP_FILES, ...Object.keys(LIBS)]) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    copyFileSync(fileFor(`/${name}`, root, libRoot), join(out, name));
    written.push(name);
  }
  return written;
}

/** Starts the server on this computer: on `port` when you named one, else the first free one from 8080. Returns the port. */
export async function listen(server, port = 0) {
  const tries = port ? [port] : Array.from({ length: 20 }, (_, i) => 8080 + i);
  for (const p of tries) {
    const problem = await new Promise((done) => {
      server.once('error', done);
      server.listen(p, '127.0.0.1', () => { server.off('error', done); done(null); });
    });
    if (!problem) return p;
    if (problem.code !== 'EADDRINUSE' && problem.code !== 'EACCES') throw problem;
  }
  throw new Error(`${port ? `Port ${port} is` : 'Ports 8080 to 8099 are'} in use by another program. Close it, then try again.`);
}

async function main(args = process.argv.slice(2)) {
  const { values: options } = parseArgs({ args, options: { build: { type: 'boolean' }, practice: { type: 'boolean' }, 'no-koin': { type: 'boolean' }, station: { type: 'string' } } });
  if (options.build) {
    console.log(`Wrote ${build().length} files to dist/. Publish that folder.`);
    return;
  }
  let practice = null;
  if (!options.practice && (options['no-koin'] || options.station)) throw new Error('--no-koin and --station are for practice mode: npm run practice -- --no-koin');
  if (options.practice) {
    const [{ startPractice }, { Signer }] = await Promise.all([import('./practice.js'), import('koilib')]);
    practice = await startPractice({ Signer, koin: options['no-koin'] ? '0' : '100', station: options.station });
  }
  const port = await listen(createAppServer(HERE, HERE, { files: practice?.files, log: console.log }), Number(process.env.PORT) || 0);
  console.log(`Your app is running: open http://127.0.0.1:${port}  (Ctrl+C stops it)`);
  if (practice) console.log(`Practice mode: fake coins on your local test chain. Practice wallet: ${practice.address}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(`\n${e.message}\n`); process.exit(1); });
}
