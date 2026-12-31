// Dollar values rest on vUSDT and vUSDC being worth $1. While the bridge that made them is paused, no page may show one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BRIDGE_STORY, DOLLARS_OK, NO_DOLLARS_WHY, inDollars } from '../src/dollars.js';
import { describeSources, fairPrice, formatStable } from '../src/price.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const row = (id, koin, stable) => ({ id, label: id, venue: 'afp', koin: BigInt(koin) * 10n ** 8n, stable: BigInt(stable) * 10n ** 8n });
const rows = [row('deep', 1_000_000, 15_000), row('mid', 200_000, 3_200)];

test('dollars are off until a person has checked the bridge again', () => {
  // Turning this on is a decision, not a clean-up: the bridge's contract must be open AND koinos.io must say it is safe.
  assert.equal(DOLLARS_OK, false);
  assert.match(NO_DOLLARS_WHY, /can't be turned back into USDT or USDC.*hacked on December 10, 2026.*paused since December 12\.$/);
  assert.doesNotMatch(NO_DOLLARS_WHY, /worthless|danger|panic|!/i, 'it explains, calmly');
});

test('the pools still give a price, but it is not called dollars', () => {
  const off = fairPrice(rows);
  assert.equal(off.price, 0.015);
  assert.equal(off.dollars, null);
  for (const line of describeSources(off)) assert.doesNotMatch(line.text, /\$/);
  assert.match(describeSources(off)[0].text, /^0\.015 per KOIN, about 30,000 in the pool\. Counted\.$/);
  const on = fairPrice(rows, { dollarsOk: true });
  assert.equal(on.dollars, 0.015);
  assert.match(describeSources(on)[0].text, /^\$0\.015 per KOIN, \$30,000 in the pool\. Counted\.$/);
  for (const bad of [null, undefined, 0, NaN, -1]) assert.equal(inDollars(bad, true), null);
  assert.equal(formatStable(null), '–');
});

test('every page and tool that reads the KOIN price knows the dollar switch', () => {
  const files = execFileSync('git', ['ls-files', 'site', 'tools'], { cwd: fileURLToPath(root), encoding: 'utf8' }).split('\n')
    .filter((f) => /\.js$/.test(f) && !/\/(test|e2e|lib)\//.test(f) && !f.startsWith('tools/koin-usd-price/'));
  const users = files.filter((f) => /import[^;]*\b(readKoinUsd|fairPrice)\b/.test(read(f)));
  assert.ok(users.length >= 4, users.join(', '));
  for (const f of users) assert.match(read(f), /koin-usd-price\/src\/dollars\.js/, `${f} shows a KOIN price: it must follow dollars.js`);
});

test('no page says the bridged coins are worth a dollar, and the ones that priced in dollars say why they stopped', () => {
  for (const id of ['koin-usd-price', 'portfolio', 'top-tokens', 'split-bill', 'this-week']) {
    const page = read(`site/${id}/index.html`);
    assert.doesNotMatch(page + read(`site/${id}/app.js`), /bridged\s+(1:1|one\s+to\s+one)/, id);
  }
  for (const id of ['koin-usd-price', 'portfolio', 'top-tokens', 'twap-price']) assert.ok(read(`site/${id}/index.html`).includes(`href="${BRIDGE_STORY}"`), id);
});

test('no page links to the paused bridge, and every page says it is paused for now', () => {
  const list = readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8');
  assert.doesNotMatch(list, /https?:\/\/(www\.)?vortexbridge\.io/, 'the token list draws its sources as links');
  const notes = [...list.matchAll(/"note": "([^"]*hacked on December 10, 2026[^"]*)"/g)].map((m) => m[1]);
  assert.equal(notes.length, 5);
  for (const note of notes) assert.match(note, /paused for now/);
  assert.match(NO_DOLLARS_WHY, /for now, so no page counts one as a dollar until the bridge reopens/);
  const site = new URL('../../../site/', import.meta.url);
  for (const id of readdirSync(site, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    for (const file of ['index.html', 'app.js']) {
      const at = new URL(`${id}/${file}`, site);
      if (existsSync(at)) assert.doesNotMatch(readFileSync(at, 'utf8'), /href[^\n]{0,20}vortexbridge\.io/, `${id}/${file}`);
    }
  }
});
