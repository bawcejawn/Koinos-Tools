// Install the hub as an app: the manifest, icons, the offline copy's rules, every page's CSP, and the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { ICONS } from '../scripts/icons.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/installable-app/index.html');
const app = read('site/installable-app/app.js');
const install = read('site/assets/install.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

// Runs sw.js in a pretend service worker scope and returns its rules.
function loadSw(scope = 'https://bawcejawn.github.io/Koinos-Tools/') {
  const listeners = {};
  const self = { location: new URL('sw.js', scope), registration: { scope }, addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting() {}, clients: { claim() {} } };
  vm.runInNewContext(read('site/sw.js'), { self, URL, caches: {}, fetch: () => {}, Response: {} });
  return { ...self.__koinosToolsSw, listeners };
}

test('manifest: name, start and scope at the site root, icons that exist at the right size', () => {
  const m = JSON.parse(read('site/app.webmanifest'));
  assert.equal(m.name, 'Koinos Tools');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'standalone');
  const png = (p) => { const b = readFileSync(new URL(`site/${p}`, root)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const icon of m.icons.filter((i) => i.type === 'image/png')) {
    const [w, h] = png(icon.src);
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const [file, size] of ICONS) assert.deepEqual(png(`assets/${file}`), [size, size], file);
});

test('offline copy: only this site\'s own GET requests, never the preview add-on, the book, nodes or wallets', () => {
  const { handles, listeners } = loadSw();
  const get = (url, method = 'GET', mode = 'navigate') => handles({ url, method, mode });
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/'), true);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/allowances/app.js'), true);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/sign-preview/v1/preview.js'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/sign-preview/v1/frame.html'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/book/'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/sw.js'), false);
  assert.equal(get('https://bawcejawn.github.io/OtherRepo/'), false, 'other sites on the same origin');
  assert.equal(get('https://api.koinos.io/'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/', 'POST'), false);
  // Data is never kept; files with a ?query are not kept; pages are, by path.
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/token-list/mainnet.json', 'GET', 'cors'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/lib/chain-memory/mainnet/koinos-facts.json', 'GET', 'cors'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/assets/style.css?v=2', 'GET', 'no-cors'), false);
  assert.equal(get('https://bawcejawn.github.io/Koinos-Tools/pay-links/?to=1abc&amount=5', 'GET', 'navigate'), true);
  const { keyOf } = loadSw();
  assert.equal(keyOf({ url: 'https://bawcejawn.github.io/Koinos-Tools/pay-links/?to=1abc&amount=5#k' }), 'https://bawcejawn.github.io/Koinos-Tools/pay-links/');
  for (const t of ['install', 'activate', 'fetch']) assert.equal(typeof listeners[t], 'function', t);
  // Network first; the copy only when offline, and only from our own cache (the origin is shared).
  const sw = read('site/sw.js');
  assert.match(sw, /event\.respondWith\(fetch\(request\)\.then/);
  assert.match(sw, /if \(self\.navigator\.onLine !== false\) throw error;/);
  assert.doesNotMatch(code(sw), /caches\.match\(/, 'never search every cache on the origin');
  assert.match(sw, /response\.status === 200 && response\.type === 'basic'/);
});

test('every page of the hub allows its manifest and the offline copy in its CSP; frozen and book pages untouched', () => {
  const files = readdirSync(new URL('site/', root), { recursive: true }).map(String).map((f) => f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.html') && !/^(lib|book|sign-preview\/v1)\//.test(f));
  let n = 0;
  for (const f of files) {
    const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(read(`site/${f}`))?.[1];
    if (!csp) continue;
    n += 1;
    assert.match(csp, /manifest-src 'self'/, f);
    if (f !== 'offline.html') assert.match(csp, /worker-src 'self'/, f);
  }
  assert.ok(n > 60, `${n} pages`);
  assert.doesNotMatch(read('site/sign-preview/v1/frame.html'), /manifest-src/);
  assert.match(read('tools/kit/scaffold/templates.js'), /manifest-src 'self'; worker-src 'self'/);
});

test('install.js: registers only on https or this computer, never on the book; touches no wallet', () => {
  assert.match(install, /\['127\.0\.0\.1', 'localhost'\]\.includes\(location\.hostname\)/);
  assert.doesNotMatch(code(install), /kondor|localStorage|fetch\(|innerHTML/);
  assert.match(install, /const automated = navigator\.webdriver && !globalThis\.__koinosToolsSwTest;/, 'off in other tools\' browser tests');
  assert.match(read('site/assets/shell.js'), /if \(!document\.body\.classList\.contains\('book'\) && !document\.body\.classList\.contains\('book-page'\)\) startApp\(\);/);
});

test('the page: text only, no node, no wallet, strict CSP', () => {
  assert.doesNotMatch(code(app), /innerHTML|outerHTML|insertAdjacentHTML|eval\(|kondor|localStorage|fetch\(|signTransaction/);
  assert.match(page, /never asks for a private key or seed phrase/);
  assert.match(page, /connect-src 'self';/);
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
});
