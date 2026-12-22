// The Boss raid page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/boss-raid/index.html');
const app = read('site/boss-raid/app.js');
const lib = read('tools/boss-raid/src/boss-raid.js');
const send = read('tools/boss-raid/src/send.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib, send]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('transactions are signed in the person\'s own wallet only, after a check box', () => {
  assert.doesNotMatch(code(app), /privateKey|fromWif|fromSeed|localStorage|signHash/);
  assert.match(page, /Check before you sign/);
  assert.match(app, /kondorAccounts\(\)/);
  assert.doesNotMatch(app, /kondor\.getAccounts\(/);
  // the hit is built only from the ABI in this repo, and the page sends through the checked pipeline
  assert.match(app, /import \{ BOSS_RAID_ABI, checkHit, checkTurnMana, describeHitError, manaForTurn, sendHit \} from '\.\.\/lib\/tools\/boss-raid\/src\/send\.js';/);
  // a send that stops says where it stopped: the last step goes with the error
  assert.match(app, /last = s;[\s\S]*describeHitError\(e, last\)/);
  assert.doesNotMatch(code(app), /new Contract\(|Serializer|deployRaid\(/);
  assert.match(send, /signAndSend\(/);
  assert.match(send, /network === 'mainnet'\) throw new Error\('The boss raid is not cleared for mainnet yet/);
  for (const dir of ['tools/escrow/src', 'tools/koilib-fixes/src', 'tools/fast-tx-research/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/boss-raid/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
