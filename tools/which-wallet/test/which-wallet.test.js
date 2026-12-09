// Which wallet should I use?: the wallets, the picker and the rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKED, QUESTIONS, RULES, WALLETS, recommend } from '../src/which-wallet.js';

const links = JSON.parse(readFileSync(new URL('../../../site/official-links/links.json', import.meta.url), 'utf8'));

test('every wallet has plain facts, a catch and an https page', () => {
  assert.deepEqual(WALLETS.map((w) => w.id), ['kondor', 'koin-vault', 'pocket-signer', 'cli']);
  for (const w of WALLETS) {
    assert.ok(w.icon && w.name && w.kind && w.good && w.how && w.catch, w.id);
    assert.ok(w.where.length && w.where.every((d) => ['computer', 'phone'].includes(d)), w.id);
    assert.ok(['seed', 'passkey'].includes(w.backup), w.id);
    assert.match(w.site, /^https:\/\/[a-z0-9.-]+\//, w.id);
  }
  // Kondor's link is the one on our Official links list
  const kondor = links.projects.find((p) => p.id === 'kondor');
  assert.ok(kondor.sites.includes(WALLETS[0].site));
  assert.match(CHECKED, /^\d{4}-\d{2}-\d{2}$/);
});

test('the picker: every set of answers gives a pick and a different second wallet', () => {
  const ids = QUESTIONS.map((q) => q.answers.map((a) => a.id));
  let n = 0;
  for (const device of ids[0]) for (const backup of ids[1]) for (const use of ids[2]) {
    const r = recommend({ device, backup, use });
    assert.ok(r && r.pick && r.also && r.why, `${device} ${backup} ${use}`);
    assert.notEqual(r.pick.id, r.also.id);
    n += 1;
  }
  assert.equal(n, 12);
});

test('the picker: the main cases', () => {
  assert.equal(recommend({ device: 'computer', backup: 'seed', use: 'apps' }).pick.id, 'kondor');
  assert.equal(recommend({ device: 'computer', backup: 'seed', use: 'send' }).pick.id, 'kondor');
  assert.equal(recommend({ device: 'phone', backup: 'seed', use: 'send' }).pick.id, 'pocket-signer');
  const phonePasskey = recommend({ device: 'phone', backup: 'passkey', use: 'apps' });
  assert.equal(phonePasskey.pick.id, 'koin-vault');
  assert.match(phonePasskey.why, /passkey backup/);
  assert.equal(recommend({ device: 'computer', backup: 'passkey', use: 'send' }).also.id, 'kondor');
  assert.equal(recommend({ device: 'phone', backup: 'passkey', use: 'build' }).pick.id, 'cli');
});

test('the picker: missing or unknown answers give nothing', () => {
  assert.equal(recommend(), null);
  assert.equal(recommend(null), null);
  assert.equal(recommend({ device: 'computer', backup: 'seed' }), null);
  assert.equal(recommend({ device: 'tablet', backup: 'seed', use: 'apps' }), null);
  assert.equal(recommend({ device: 'computer', backup: 'seed', use: '__proto__' }), null);
});

test('the rules say never share a seed phrase, and nothing sounds like money hype', () => {
  assert.equal(RULES.length, 5);
  assert.match(RULES.join(' '), /Never type it into a website/);
  assert.doesNotMatch(JSON.stringify([WALLETS, RULES]), /\b(earn|profit|moon|guaranteed|best returns)\b/i);
});
