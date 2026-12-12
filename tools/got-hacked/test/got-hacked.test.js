// I think I got hacked: the plan's order and its links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PLAN, planLinks, readAddress } from '../src/got-hacked.js';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const root = new URL('../../../', import.meta.url);

test('the order: stop, cancel spending rights, new wallet, move, then check, history and warn', () => {
  assert.deepEqual(PLAN.map((s) => s.id), ['stop', 'approvals', 'new-wallet', 'move', 'control', 'history', 'warn']);
  for (const s of PLAN) assert.ok(s.title && s.do && s.why && s.do.length <= 220 && s.why.length <= 160, s.id);
});

test('every linked page is a live page of this site; address pages get ?address=', () => {
  const tools = JSON.parse(readFileSync(new URL('site/tools.json', root), 'utf8')).tools;
  for (const s of planLinks(ME)) {
    if (!s.page) { assert.equal(s.href, null); continue; }
    assert.ok(existsSync(new URL(`site/${s.page}/index.html`, root)), s.page);
    assert.ok(tools.some((t) => t.page === s.page && t.status === 'live'), `${s.page} is live`);
    assert.equal(s.href, s.withAddress ? `../${s.page}/?address=${ME}` : `../${s.page}/`);
  }
  assert.ok(planLinks(ME, { network: 'local' }).find((s) => s.id === 'approvals').href.endsWith('&network=local'));
  assert.equal(planLinks(null).find((s) => s.id === 'approvals').href, '../allowances/');
});

test('the address is checked without the network; empty is fine, a typo is not', async () => {
  assert.equal(await readAddress(` ${ME} `), ME);
  assert.equal(await readAddress(''), null);
  await assert.rejects(readAddress('1abc'), /not a Koinos address/);
});

test('the plan never asks for a key and warns about recovery scams', () => {
  const words = PLAN.map((s) => `${s.do} ${s.why}`).join(' ');
  assert.match(words, /Never type your seed phrase or key/);
  assert.match(words, /"recover" your coins are almost always a second scam/);
});
