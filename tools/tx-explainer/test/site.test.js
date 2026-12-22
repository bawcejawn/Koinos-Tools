// The explainer's web page: read only, text only, no wallet, scripts only from this site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/tx-explainer/index.html');
const app = read('site/tx-explainer/app.js');
const lib = read('tools/tx-explainer/src/explain.js');

test('text only, no key or seed fields, no wallet, nothing sent', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|sendTransaction|submit_transaction|localStorage|sessionStorage|kondor/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form|kondor\.min/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 4);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a key or seed phrase/);
});

test('scripts come from this site, and the CSP allows only the import map by its hash', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' 'unsafe-eval' 'sha256-[^']+';/); // unsafe-eval: koilib's protobufjs decoders
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
  const inline = [...page.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline[0]).digest('base64')}'`));
  assert.deepEqual(JSON.parse(inline[0]), { imports: { koilib: '../assets/koilib-global.js' } });
});

test('links only to this project; nodes are the official one or this computer', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.equal(host, 'github.com');
  assert.match(app, /mainnet: 'https:\/\/api\.koinos\.io'/);
  assert.match(app, /local: 'http:\/\/127\.0\.0\.1:8280'/);
});

test('the site build copies the explainer and everything it imports', () => {
  for (const dir of ['tools/tx-explainer/src', 'tools/abi-registry/src', 'tools/wallet-scanner/src', 'tools/token-list/src', 'tools/upgrade-transparency/src']) {
    assert.ok(TOOL_SOURCES.includes(dir), dir);
  }
  const imports = [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  for (const i of imports) assert.match(i, /^(koilib|\.\.\/\.\.\/(abi-registry|token-list|wallet-scanner|upgrade-transparency|report-scam|kit)\/src\/[a-z-]+\.js)$/);
});

test('example buttons explain offline once and put the network setting back (UX fix 9)', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../../../site/tx-explainer/app.js', import.meta.url), 'utf8');
  const click = app.slice(app.indexOf("b.addEventListener('click'"), app.indexOf("ui.examples.append(b"));
  assert.match(click, /const before = ui\.network\.value;/);
  assert.match(click, /finally \{\s*ui\.network\.value = before;/);
  assert.doesNotMatch(click.slice(click.indexOf('finally')), /ui\.network\.value = 'offline'/);
});

test('a transaction that was already sent is never answered with "do not sign"', () => {
  const src = readFileSync(new URL('../../../site/tx-explainer/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function alreadySent'), src.indexOf('function finding('));
  const alreadySent = new Function(`${body.replace('export ', '')}; return alreadySent;`)();
  const report = (...levels) => ({ verdict: { level: levels[0], text: 'x' }, findings: levels.map((level) => ({ level, text: 'It lets an app spend it all. Do not sign unless you know it.', where: 'operation 1' })) });
  const bad = alreadySent(report('danger', 'warning'));
  assert.match(bad.verdict.text, /Already sent, with 1 serious warning\. It cannot be undone/);
  assert.equal(bad.verdict.level, 'danger');
  for (const f of bad.findings) assert.equal(f.text, 'It lets an app spend it all.');
  // Every "do not sign" the explainer can write is covered, in whatever form.
  for (const [, text] of lib.matchAll(/text: ['`]([^'`]*do not sign[^'`]*)['`]/gi)) {
    const [f] = alreadySent({ verdict: {}, findings: [{ level: 'danger', text }] }).findings;
    assert.doesNotMatch(f?.text ?? '', /do not sign/i, text);
  }
  const reverted = report('warning');
  reverted.findings[0].where = 'result';
  assert.match(alreadySent(reverted).verdict.text, /it failed: nothing changed/);
  assert.match(alreadySent(report('warning')).verdict.text, /1 thing to check/);
  assert.match(alreadySent({ verdict: { level: 'ok' }, findings: [] }).verdict.text, /Nothing worrying/);
});

test('the examples sit beside the box, not in the folded About panel (phones)', () => {
  assert.ok(page.indexOf('id="examples"') > page.indexOf('id="input"'));
});

test('share link: only for a sent transaction id on mainnet or the local kit', () => {
  const src = readFileSync(new URL('../../../site/tx-explainer/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function shareLinkFor'), src.indexOf('function render('));
  const shareLinkFor = new Function(`${body.replace('export ', '')}; return shareLinkFor;`)();
  const id = `0x1220${'ab'.repeat(32)}`;
  assert.equal(shareLinkFor(id, 'mainnet', 'https://x.example/tx-explainer/?id=old#a'), `https://x.example/tx-explainer/?id=${id}`);
  assert.equal(shareLinkFor(` ${id} `, 'local', 'https://x.example/tx-explainer/'), `https://x.example/tx-explainer/?id=${id}&network=local`);
  assert.equal(shareLinkFor(id, 'custom', 'https://x.example/'), null);
  assert.equal(shareLinkFor('{"header":{}}', 'mainnet', 'https://x.example/'), null);
});
