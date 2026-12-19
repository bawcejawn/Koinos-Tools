// Pocket Signer's own site. It holds a person's key in a browser tab, so it lives alone on its own origin:
// no other page can share its storage or script it. Its source stays in this repo (tools/pocket-signer/app/,
// with its tests); this script writes the site's files:
//
//   node tools/pocket-signer/src/export.js --out tools/pocket-signer/out
//
// Only what the page needs is copied: its own files, the shared style, the pinned koilib and long bundles,
// the tool code it imports (found by following its imports, nothing else), and this site's public lists for
// the "Check before you sign" box. Nothing is loaded from any other site.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_FILES } from '../../wallet-scanner/src/scanner.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// legal.html: Terms of Use, Privacy Policy and Legal notices (Carl, 2026-12-19). It runs no script, so it can never
// touch a key; it is a page of plain text next to the key page, like 404.html.
export const APP_FILES = ['index.html', 'app.js', 'pocket.css', 'legal.html'];
export const LIB = ['long/index.js', 'long/LICENSE', 'koilib/koinos.min.js', 'koilib/koinos.min.js.LICENSE.txt', 'koilib/LICENSE'];
// The exact koilib and long builds the page may ship (koilib 10.0.0, long 5.3.2). The export refuses any other
// bytes, so nothing that runs during an install can swap the code that holds the key (A Few Pools review,
// 2026-12-09). Updating either library means updating these on purpose.
export const LIB_SHA256 = Object.freeze({
  'koilib/koinos.min.js': '4489a8f4bc28c778adad61fcaff42853cac113cdea67004ef53f241ccf7364d0',
  'long/index.js': 'ea6da8d5fff04abc358b94488dbbb7eeb46e5027cc05303b1761cea94bef7821',
});
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const SHARED = [['assets/style.css', 'assets/style.css'], ['assets/koilib-global.js', 'assets/koilib-global.js']];
const IMPORTMAP = /<script type="importmap">([^<]*)<\/script>/;

const README = `# Pocket Signer

Open your own Koinos key on your phone, sign with a check before every signature, then disconnect.
An extra way in for phone users, next to wallets such as Kondor and Koin Vault. Nothing is kept on any server.

Do not edit these files here. They are made from the source in https://github.com/bawcejawn/Koinos-Tools
(tools/pocket-signer/, tested there) by \`npm run pocket-signer:export\`.

MIT licensed. Bundled: koilib and long (pinned builds, their own MIT/Apache licenses).
Terms of Use, Privacy Policy and Legal notices: \`legal.html\` (a page with no script).
\`version.json\` lists the source commit and the sha256 of every file published here.

## Rules for this site

- Served by Cloudflare Pages (since 2026-12-10) at exactly https://pocket-signer.pages.dev, its own web origin.
  The page refuses to run anywhere else, including Cloudflare's per-upload <hash>.pocket-signer.pages.dev copies.
- Uploaded by the owner only (Cloudflare account with 2FA), from \`npm run pocket-signer:export\` of a reviewed
  Koinos-Tools commit. \`_headers\` keeps it out of other sites' frames.
`;

/** Every file of this repo that `entry` imports, following relative imports (bare names like 'koilib' are left). */
export function importClosure(entries, root = ROOT) {
  const seen = new Set();
  const todo = [...entries];
  const bare = new Set();
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    // A dynamic import could load a file this walk cannot see: refuse rather than publish an incomplete site.
    if (/(?:^|[^.\w])import\s*\(/.test(text.replace(/^\s*\/\/.*$/gm, ''))) throw new Error(`${relative(root, file)} uses a dynamic import(), which the export cannot follow.`);
    for (const m of text.matchAll(/(?:^|\n)\s*(?:(?:import|export)\s[^'"]*?from\s+|import\s+)['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (spec.startsWith('.')) todo.push(resolve(dirname(file), spec));
      else bare.add(spec);
    }
  }
  return { files: [...seen].map((f) => relative(root, f).split('\\').join('/')).sort(), bare: [...bare].sort() };
}

/** The sha256 CSP source for the page's import map (an inline script). */
export function importMapHash(html) {
  const m = IMPORTMAP.exec(html);
  if (!m) throw new Error('index.html has no import map');
  return createHash('sha256').update(m[1]).digest('base64');
}

/**
 * The Koinos-Tools commit being exported, or 'unknown' outside a git checkout. Refuses (throws) when Pocket Signer's
 * own files differ from that commit (audit AB-144): a key-handling site is only ever made from committed code. (Its
 * libraries are checked separately, by their pinned SHA-256.)
 */
export function sourceCommit(root) {
  let sha;
  let dirty;
  try {
    sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) return 'unknown';
    dirty = execFileSync('git', ['status', '--porcelain', '--', 'tools/pocket-signer', ':!tools/pocket-signer/out'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
  if (dirty) throw new Error(`Pocket Signer's files differ from commit ${sha.slice(0, 12)} (${dirty.split('\n').length} changed). Export only from committed code. Nothing was exported.`);
  return sha;
}

export function exportSite({ out, root = ROOT, lib = join(root, 'site', 'lib'), commit = sourceCommit(root) } = {}) {
  if (!out) throw new TypeError('out is required');
  for (const f of LIB) if (!existsSync(join(lib, f))) throw new Error(`site/lib/${f} is missing: run "npm run build:site" first`);
  // Each bundle is read once: the bytes checked are the bytes written.
  const libData = new Map(LIB.map((f) => [f, readFileSync(join(lib, f))]));
  for (const [f, want] of Object.entries(LIB_SHA256)) {
    if (sha256(libData.get(f)) !== want) throw new Error(`site/lib/${f} is not the pinned build (sha256 differs). Nothing was exported.`);
  }
  const app = join(root, 'tools', 'pocket-signer', 'app');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const written = [];
  const put = (to, data) => {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    writeFileSync(join(out, to), data);
    written.push(to);
  };
  // The page imports ./lib/tools/<id>/src/...: map those to this repo's tools/<id>/src/...
  const appJs = readFileSync(join(app, 'app.js'), 'utf8');
  const entries = [...appJs.matchAll(/from '\.\/lib\/(tools\/[^']+)'/g)].map((m) => join(root, m[1]));
  const { files, bare } = importClosure(entries, root);
  const unknown = bare.filter((b) => b !== 'koilib');
  if (unknown.length) throw new Error(`The page's code imports ${unknown.join(', ')}, which the site does not have.`);
  for (const f of files) put(`lib/${f}`, readFileSync(join(root, f)));
  for (const f of APP_FILES) {
    let data = readFileSync(join(app, f), 'utf8');
    if (f === 'index.html') data = data.replace('IMPORTMAP_HASH', importMapHash(data));
    put(f, data);
  }
  for (const [from, to] of SHARED) put(to, readFileSync(join(root, 'site', from)));
  for (const f of LIB) put(`lib/${f}`, libData.get(f));
  // The public lists the check box reads (the same files Koinos Tools publishes), copied, never fetched.
  for (const path of Object.values(SITE_FILES)) {
    const from = join(root, 'site', path);
    if (existsSync(from)) put(`data/${path}`, readFileSync(from));
  }
  const registry = JSON.parse(readFileSync(join(root, 'site', 'abi-registry', 'registry.json'), 'utf8'));
  put('data/abi-registry/registry.json', JSON.stringify(registry));
  for (const a of registry.abis) put(`data/abi-registry/${a.file}`, readFileSync(join(root, 'site', 'abi-registry', a.file)));
  // Cloudflare Pages serves 404.html for an address with no file. Without it, ANY address (a mistyped link, a list
  // file that is not there) came back as the key page itself with 200 (walk-through, 2026-12-16). This page runs no
  // script at all, so it can never touch a key.
  put('404.html', NOT_FOUND_HTML);
  put('README.md', README);
  put('LICENSE', readFileSync(join(root, 'LICENSE')));
  // Cloudflare Pages (the site's home since 2026-12-10) reads _headers: real HTTP headers, which a <meta> tag cannot
  // give. No page may show the key page in a frame (clickjacking), even before app.js runs. No
  // Cross-Origin-Opener-Policy: the Connect wallet link needs window.opener between the two tabs.
  // What is live, so anyone can check it: the source commit and every file's sha256 (not _headers: Cloudflare reads
  // it and never serves it as a file).
  const hashes = Object.fromEntries(written.slice().sort().map((f) => [f, sha256(readFileSync(join(out, f)))]));
  put('version.json', `${JSON.stringify({ name: 'Pocket Signer', source: 'https://github.com/bawcejawn/Koinos-Tools', commit, files: hashes }, null, 2)}\n`);
  put('_headers', HEADERS);
  return written.sort();
}

/** Pocket Signer's "page not found" page: no scripts (its CSP allows none), a link back to the key page. */
export const NOT_FOUND_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'">
  <meta name="robots" content="noindex">
  <title>Page not found · Pocket Signer</title>
  <link rel="stylesheet" href="/pocket.css">
</head>
<body>
  <main>
    <h1>Page not found</h1>
    <p>There is nothing at this address. Pocket Signer has only one page.</p>
    <p><a href="/">Open Pocket Signer</a> · <a href="/legal.html">Terms, Privacy and Legal notices</a></p>
  </main>
</body>
</html>
`;

/** Cloudflare Pages headers for every file of the key page's site. */
export const HEADERS = `/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--out');
  if (at < 0 || !process.argv[at + 1]) {
    console.error('Usage: node tools/pocket-signer/src/export.js --out <folder>');
    process.exit(1);
  }
  const written = exportSite({ out: resolve(process.argv[at + 1]) });
  console.log(`Pocket Signer site: ${written.length} files in ${process.argv[at + 1]}`);
}

