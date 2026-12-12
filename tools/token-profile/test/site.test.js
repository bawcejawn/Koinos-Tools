// The token profile page: the wallet is asked for a profile message signature only (never a transaction), nothing is
// read from the chain, everything is text, a logo is only a checked data: picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/token-profile/index.html');
const app = read('site/token-profile/app.js');
const lib = read('tools/token-profile/src/token-profile.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a profile, a link or the token list is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('a logo is only ever a checked picture drawn on a canvas: no img from a profile, no data: or blob: address', () => {
  assert.doesNotMatch(code(app), /el\('img'|src:|createObjectURL|['`"]data:/);
  assert.match(app, /createImageBitmap\(new Blob\(\[logo\.bytes\], \{ type: logo\.mime \}\)\)/);
  assert.match(lib, /LOGO_TYPES = Object\.freeze\(\{ png: 'image\/png', jpeg: 'image\/jpeg', webp: 'image\/webp' \}\)/);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /img-src 'self';/);
});

test('the wallet is asked for a profile message signature only; no key fields; no chain reads', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|signHash|privateKey|fromWif|fromSeed|Serializer|new Contract|new Provider|localStorage|sessionStorage/);
  assert.match(app, /signProfile\(walletSigner\(token\), message\)/);
  assert.match(app, /if \(usingPocket\(\)\) return say\('make-status', 'Pocket Signer can\\'t sign token profiles/);
  assert.match(lib, /readProfileMessage\(message\);\n  const signature = await signer\.signMessage\(message\);/);
  const files = [...code(app).matchAll(/getJson\('([^']+)'\)/g)].map((m) => m[1]).sort();
  assert.deepEqual(files, ['../token-list/mainnet.json', 'profiles.json']);
  assert.doesNotMatch(code(lib), /fetch\(/);
});

test('scripts: this site only, koilib through the import map; links outside open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.match(app, /const outLink = \(href, text\) => el\('a', \{ href, target: '_blank', rel: 'noopener noreferrer', text \}\)/);
  for (const dir of ['tools/token-profile/src', 'tools/wallet-proof/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the listing issue template exists and asks only for the link', () => {
  const t = read('.github/ISSUE_TEMPLATE/token-profile.yml');
  assert.match(t, /label: Profile link/);
  assert.match(page, /https:\/\/github\.com\/bawcejawn\/Koinos-Tools\/issues\/new\?template=token-profile\.yml/);
});
