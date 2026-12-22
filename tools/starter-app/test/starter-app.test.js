// Starter app: the page's command and file list, and that the template is what the page says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FOLDER, FILES, PIN, TEMPLATE, cleanFolder, getCommand } from '../src/starter-app.js';
import { TEMPLATE as GET_TEMPLATE } from '../get.mjs';
import { readPin, STARTER_TEMPLATE } from '../../../scripts/installer-pin.js';
import { APP_FILES, LIBS, build } from '../template/serve.js';
import { BUNDLES } from '../../../scripts/build-site.js';
import * as codegen from '../../../scripts/contract-codegen.js';
import * as messages from '../template/contract/messages.js';
import { ABI } from '../template/guestbook-abi.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE_DIR = fileURLToPath(new URL('../template/', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('the command copies the template, installs and starts, with a checked folder name', () => {
  const pin = readPin();
  assert.deepEqual({ ...PIN }, { commit: pin.commit, getSha256: pin.scripts['tools/starter-app/get.mjs'], treeSha256: pin.starterTreeSha256 });
  assert.equal(getCommand(), `$c='${pin.commit}'; irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/starter-app/get.mjs') -OutFile get-starter.mjs; ` +
    `if ((Get-FileHash get-starter.mjs).Hash -ne '${PIN.getSha256}') { Remove-Item get-starter.mjs; throw 'This is not the pinned get-starter.mjs. Nothing was run.' }; node get-starter.mjs $c ${PIN.treeSha256} ${DEFAULT_FOLDER}`);
  assert.equal(getCommand('x', { windows: false }), `c=${pin.commit}; curl -fsSL -o get-starter.mjs "https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/$c/tools/starter-app/get.mjs" && ` +
    `echo "${PIN.getSha256}  get-starter.mjs" | shasum -a 256 -c - && node get-starter.mjs "$c" ${PIN.treeSha256} x`);
  assert.match(getCommand('shop_2'), / shop_2$/);
  assert.doesNotMatch(getCommand() + getCommand('x', { windows: false }), /\/-\/raw\/main\/|degit/);
  const readme = read('tools/starter-app/README.md');
  const page = read('site/starter-app/index.html');
  for (const c of [getCommand(), getCommand(DEFAULT_FOLDER, { windows: false })]) {
    assert.ok(readme.includes(c), 'README shows the pinned command');
    assert.ok(page.includes(c.replaceAll('&', '&amp;')), 'page shows the pinned command before its script runs');
  }
  assert.equal(cleanFolder('  '), DEFAULT_FOLDER);
  for (const bad of ['my app', '../x', 'a;rm -rf', '-x', 'x'.repeat(41), 'é']) assert.throws(() => getCommand(bad), /folder name/, bad);
  assert.ok(existsSync(join(ROOT, TEMPLATE)), 'the template folder is where the command points');
  assert.equal(GET_TEMPLATE, TEMPLATE);
  assert.equal(STARTER_TEMPLATE, TEMPLATE);
});

test('every file the page lists is in the template', () => {
  for (const f of FILES) assert.ok(existsSync(join(TEMPLATE_DIR, f.name)), f.name);
  for (const f of APP_FILES) assert.ok(existsSync(join(TEMPLATE_DIR, f)), f);
});

test('the template uses the same library versions as this site, pinned exactly, with install scripts off', () => {
  const pkg = JSON.parse(readFileSync(join(TEMPLATE_DIR, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(TEMPLATE_DIR, 'package-lock.json'), 'utf8'));
  const site = Object.fromEntries(BUNDLES.map(([name, version]) => [name, version]));
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.equal(version, site[name], `${name} matches scripts/build-site.js`);
    assert.equal(lock.packages[`node_modules/${name}`].version, version, `${name} in the lock file`);
  }
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['koilib', 'kondor-js', 'long']);
  assert.match(readFileSync(join(TEMPLATE_DIR, '.npmrc'), 'utf8'), /^ignore-scripts=true$/m);
});

test('the template\'s Connect button is the kit\'s, unchanged', () => {
  assert.equal(readFileSync(join(TEMPLATE_DIR, 'connect-button-kit.js'), 'utf8'), read('tools/connect-button-kit/src/connect-button-kit.js'));
});

test('the template pins the frozen preview add-on (v2, AB-141) with the same hash as the sign preview page', () => {
  const html = readFileSync(join(TEMPLATE_DIR, 'index.html'), 'utf8');
  const tag = (s) => s.match(/https:\/\/koinos-tools\.pages\.dev\/sign-preview\/v2\/preview\.js" integrity="(sha384-[^"]+)"/)?.[1];
  assert.ok(tag(html));
  assert.equal(tag(html), tag(read('site/sign-preview/index.html').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"')));
  assert.match(html, /data-wrap="kondor"/);
  // Scripts: its own files, then the preview, then the app. Nothing else from other sites.
  const srcs = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['lib/long.js', 'lib/koinos.min.js', 'lib/kondor.min.js', 'https://koinos-tools.pages.dev/sign-preview/v2/preview.js', 'app.js']);
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src https:\/\/api\.koinos\.io;/);
  // Only the preview's own folder on that site, not the whole koinos-tools.pages.dev site.
  assert.match(csp, /script-src 'self' 'unsafe-eval' https:\/\/koinos-tools\.pages\.dev\/sign-preview\/v2\/;/);
  assert.match(csp, /frame-src https:\/\/koinos-tools\.pages\.dev\/sign-preview\/v2\/;/);
});

test('the template shows chain and typed text as text, never asks for a key, and signs only in the wallet', () => {
  const code = (p) => readFileSync(join(TEMPLATE_DIR, p), 'utf8').replace(/\/\/.*$/gm, '');
  for (const f of APP_FILES.filter((x) => x.endsWith('.js'))) {
    assert.doesNotMatch(code(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|localStorage|privateKey|fromWif|fromSeed/, f);
  }
  const html = readFileSync(join(TEMPLATE_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /type="password"|seed|private key|<iframe|<form/i);
  assert.match(code('app.js'), /await sendOperations\(\{/, 'app.js sends only through send.js');
  assert.doesNotMatch(code('app.js'), /getSigner|sendTransaction/);
  assert.match(code('send.js'), /win\.kondor\.getSigner\(from\)/);
  assert.match(code('send.js'), /if \(!previewReady\(win\)\) throw/, 'no send without the preview box');
  assert.match(code('send.js'), /signedAsPrepared\(tx, signed\)/, 'the wallet must sign exactly what was prepared');
  assert.match(code('send.js'), /if \(receipt\.reverted\) throw/, 'a reverted send is never shown as sent');
  for (const m of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) assert.match(m[0], /rel="noopener noreferrer"/);
});

test('the example contract: the same plumbing as our own templates, the same pinned tools, and the build settings the chain needs', () => {
  const dir = join(TEMPLATE_DIR, 'contract');
  const body = (s) => s.slice(s.indexOf('import { Reader'));
  assert.equal(body(readFileSync(join(dir, 'assembly', 'proto.ts'), 'utf8')), body(codegen.assemblyScript(messages)));
  assert.deepEqual(ABI, codegen.abi(messages));
  const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const kit = join(ROOT, 'tools', 'game-kit', 'contract');
  assert.deepEqual(json(join(dir, 'package.json')).devDependencies, json(join(kit, 'package.json')).devDependencies);
  assert.deepEqual(json(join(dir, 'asconfig.json')).options, json(join(kit, 'asconfig.json')).options);
  assert.match(readFileSync(join(dir, '.npmrc'), 'utf8'), /^ignore-scripts=true$/m);
  assert.match(readFileSync(join(TEMPLATE_DIR, '.gitignore'), 'utf8'), /^contract\/practice\.json$/m);
  // Uploads go to the kit on this computer only, with a key made on the spot.
  const code = readFileSync(join(dir, 'deploy.js'), 'utf8');
  assert.match(code, /testChain\(kit\)[\s\S]*isMainnet\(chainId\)[\s\S]*contract\.deploy\(/);
  assert.match(code, /randomBytes\(32\)/);
  assert.doesNotMatch(code, /process\.env|process\.argv\[[2-9]|https:/);
});

test('build makes a folder with the app and its libraries', (t) => {
  if (!Object.values(LIBS).every((p) => existsSync(join(ROOT, p)))) return t.skip('run npm ci first');
  const out = mkdtempSync(join(tmpdir(), 'starter-site-'));
  try {
    build(out, TEMPLATE_DIR, ROOT);
    assert.deepEqual(readdirSync(out).sort(), [...APP_FILES, 'lib'].sort());
    assert.equal(readFileSync(join(out, 'lib', 'koinos.min.js')).length, readFileSync(join(ROOT, LIBS['lib/koinos.min.js'])).length);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
