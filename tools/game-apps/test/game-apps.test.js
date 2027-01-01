// The games as phone apps: the pieces on every play page, the file list, and the Android app's signature and rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { filesOf, listOf } from '../src/files.js';
import { GAMES, HOME } from '../src/games.js';
import { fingerprint, newKey, signApk } from '../src/sign-apk.js';
import { SIGNER, signAll } from '../src/sign.js';
import { wanted } from '../scripts/pages.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const here = GAMES.filter((g) => existsSync(new URL(`site/${g.id}/play/index.html`, root)));

test('every full-screen game is a phone app, with its pages up to date (npm run game-apps:pages)', () => {
  const games = readdirSync(new URL('site/', root), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(new URL(`site/${d.name}/play/index.html`, root))).map((d) => d.name).sort();
  assert.deepEqual(here.map((g) => g.id).sort(), games, 'add new games to tools/game-apps/src/games.js');
  for (const [path, text] of wanted()) assert.equal(read(`site/${path}`), text, path);
  assert.equal(new Set(GAMES.map((g) => g.pack)).size, GAMES.length);
});

test('icons: there, and the size the app details say', () => {
  for (const g of here) {
    for (const [file, size] of [['icon-180', 180], ['icon-192', 192], ['icon-512', 512], ['icon-maskable-512', 512]]) {
      const b = readFileSync(new URL(`site/${g.id}/play/${file}.png`, root));
      assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [size, size], `${g.id} ${file}`);
    }
  }
});

test('the file list follows every link, notices a change, and refuses what an app without internet can\'t load', () => {
  const dir = mkdtempSync(join(tmpdir(), 'game-files-'));
  const site = pathToFileURL(join(dir, '/'));
  const put = (p, s) => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), s); };
  try {
    put('g/play/index.html', '<link rel="stylesheet" href="../../assets/a.css"><script type="module" src="app.js"></script><a href="../../contents/?x=1">More</a>');
    put('assets/a.css', '@font-face { src: url("fonts/f.woff2") }');
    put('assets/fonts/f.woff2', 'f');
    put('g/play/app.js', "import { x } from './b.js';");
    put('g/play/b.js', 'import { y } from "./c.js"; export const x = 1;');
    put('g/play/c.js', 'export const y = 1;');
    const list = listOf(site, 'g');
    assert.deepEqual(Object.keys(list.files), ['assets/a.css', 'assets/fonts/f.woff2', 'g/play/app.js', 'g/play/b.js', 'g/play/c.js', 'g/play/index.html']);
    put('g/play/c.js', 'export const y = 2;');
    assert.notEqual(listOf(site, 'g').version, list.version);
    for (const bad of ["import 'https://example.com/x.js';", "import './none.js';", "import '../../../out.js';"]) {
      put('g/play/b.js', bad);
      assert.throws(() => filesOf(site, 'g'), bad);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The smallest file Android's tools call a zip: nothing in it but the end.
const emptyApk = () => { const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); return end; };

test('signing: a right signature over what is in the file, the same signer each time, never twice', () => {
  const key = newKey();
  const signed = signApk(emptyApk(), key, 'Test');
  const at = signed.length - 22;
  assert.equal(signed.subarray(at - 16, at).toString(), 'APK Sig Block 42');
  assert.equal(signed.readUInt32LE(at + 16), at, 'the directory now starts after the signature');
  assert.equal(at % 4096, 0);
  // Read the block back the way a phone does.
  let b = signed.subarray(8);
  assert.equal(b.readUInt32LE(8), 0x7109871a);
  b = b.subarray(12);
  const next = (buf) => [buf.subarray(4, 4 + buf.readUInt32LE()), buf.subarray(4 + buf.readUInt32LE())];
  const [signer] = next(next(b)[0]);
  const [data, rest] = next(signer);
  const [signatures, rest2] = next(rest);
  const publicKey = createPublicKey({ key: next(rest2)[0], type: 'spki', format: 'der' });
  assert.equal(verify('sha256', data, publicKey, next(next(signatures)[0].subarray(4))[0]), true);
  const digest = next(next(next(data)[0])[0].subarray(4))[0];
  const chunk = createHash('sha256').update(Buffer.from([0xa5, 22, 0, 0, 0])).update(emptyApk()).digest();
  assert.deepEqual(digest, createHash('sha256').update(Buffer.from([0x5a, 1, 0, 0, 0])).update(chunk).digest());
  assert.equal(fingerprint(key, 'Test'), fingerprint(key, 'Test'));
  assert.match(fingerprint(key, 'Test'), /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.throws(() => signApk(signed, key, 'Test'), /already signed/);
  assert.throws(() => signApk(Buffer.from('hello, this is not an app'), key, 'Test'));
});

test('the signing step: one key, made once and never shown; damaged files are refused before anything is signed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'game-sign-'));
  const keys = join(dir, 'keys');
  const list = (data) => writeFileSync(join(dir, 'unsigned.json'), JSON.stringify({ 'a-game.apk': createHash('sha256').update(data).digest('hex') }));
  const said = [];
  const go = () => signAll(dir, keys, (s) => said.push(s));
  try {
    writeFileSync(join(dir, 'a-game.apk'), emptyApk());
    list(Buffer.from('something else'));
    assert.throws(go, /damaged/);
    assert.equal(existsSync(keys), false);
    list(emptyApk());
    const first = go();
    const pem = readFileSync(join(keys, 'game-apps-key.pem'), 'utf8');
    assert.match(said.join('\n'), /Your key was made just now/);
    assert.deepEqual(readFileSync(join(dir, 'signed/a-game.apk')), signApk(emptyApk(), pem, SIGNER));
    assert.equal(go(), first, 'the same key again');
    assert.match(said.at(-1), /already had/);
    assert.equal(readFileSync(join(keys, 'game-apps-key.pem'), 'utf8'), pem);
    for (const secret of pem.split('\n').slice(1, 4)) assert.doesNotMatch(said.join('\n') + readFileSync(join(dir, 'signed/fingerprint.txt'), 'utf8'), new RegExp(secret.replace(/[+/]/g, '.')));
    writeFileSync(join(keys, 'game-apps-key.pem'), 'broken');
    assert.throws(go, /can't be used/);
    assert.equal(readFileSync(join(keys, 'game-apps-key.pem'), 'utf8'), 'broken', 'left alone');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('every game\'s tool page leads to its "Get the app" page', () => {
  for (const g of here) assert.match(read(`site/${g.id}/index.html`), /<a id="get-app" href="play\/get\/">Get the app<\/a>/, g.id);
});

test('the Android app: asks for nothing but internet and vibration, shows only the game, offers the page three things', () => {
  const manifest = read('tools/game-apps/android/AndroidManifest.xml');
  assert.deepEqual([...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map((m) => m[1]), ['android.permission.INTERNET', 'android.permission.VIBRATE']);
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(manifest, /windowSoftInputMode="adjustResize"/, 'the keyboard must not cover a box');
  const app = read('tools/game-apps/android/java/app/GameActivity.java');
  assert.equal(app.match(/@JavascriptInterface/g).length, 3);
  assert.match(app, /onUserInteraction\(\)[^}]*awake\(\)/, 'the screen stays on while a video is made');
  assert.match(app, /setAllowFileAccess\(false\)/);
  assert.doesNotMatch(app, /setWebContentsDebuggingEnabled|setAllowUniversal|onReceivedSslError/);
  assert.match(HOME, /^https:\/\/[a-z0-9.-]+\/$/);
  for (const answer of ['fresh', 'same', 'failed']) assert.match(read('tools/game-apps/android/java/app/Copy.java'), new RegExp(`"${answer}"`), 'what game-app.js understands');
  for (const f of ['GameActivity', 'Copy']) assert.doesNotMatch(read(`tools/game-apps/android/java/app/${f}.java`), /https?:\/\/[a-z]/, 'the address comes from src/games.js');
});

test('app scripts: words as text only, this site only', () => {
  for (const f of ['game-app.js', 'game-get.js', 'game-sw.js']) assert.doesNotMatch(read(`site/assets/${f}`).replaceAll('http://www.w3.org/2000/svg', ''), /innerHTML|outerHTML|insertAdjacent|https?:\/\/|localStorage/, f);
});

test('the lists are written again after the last step that changes pages, or no installed game would ever update', () => {
  const build = read('tools/search-previews/scripts/build.js');
  const at = build.indexOf('writeLists(');
  assert.ok(at > build.indexOf('${speedUpSite(SITE)}'), 'after the pages are made faster');
  const steps = JSON.parse(read('scripts/publish-steps.json')).site;
  assert.deepEqual(steps.at(-1), ['search-previews', 'feeds'], 'and that is the last step of a publish');
});
