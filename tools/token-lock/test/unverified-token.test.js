// Audit AB-122: anyone can make a lock (or pool) in any token for any wallet, and the page lists it under that wallet.
// Claiming runs the token's own code inside a transaction the wallet signed, so on mainnet a token that is not on the
// verified list needs an explicit "I understand the risk", in the library (sendAction) and on the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signer } from 'koilib';
import { UNVERIFIED_RISK, actionTokens, buildAction, sendAction, unverifiedActionTokens } from '../src/lock.js';

const addr = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const LOCKER = addr();
const WALLET = addr();
const FAKE = addr();
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VERIFIED = [KOIN];
const NOW = Date.parse('2026-12-11T12:00:00Z');
const lock = { id: 1n, token: FAKE, beneficiary: WALLET, amount: 10n, claimed: 0n, claimable: 1n };
const pool = { id: 2n, stakeToken: KOIN, rewardToken: FAKE, bonusToken: '' };
const ctx = (extra = {}) => ({ locker: LOCKER, wallet: WALLET, nowMs: NOW, token: { symbol: 'X', decimals: 0 }, depositStyle: 'approve', ...extra });

// A node that must never be reached: the refusal comes before any read or signature.
const NEVER = new Proxy({}, { get: () => () => { throw new Error('REACHED THE NODE'); } });
const signer = { getAddress: () => WALLET, signTransaction: () => { throw new Error('SIGNED'); } };

test('actionTokens: every action names the token whose code it runs', () => {
  assert.deepEqual(actionTokens('claim_lock', {}, { lock }), [FAKE]);
  assert.deepEqual(actionTokens('create_lock', { token: FAKE }), [FAKE]);
  assert.deepEqual(actionTokens('stake', {}, { pool }), [KOIN]);
  assert.deepEqual(actionTokens('unstake', {}, { pool }), [KOIN]);
  assert.deepEqual(actionTokens('claim_rewards', {}, { pool }), [FAKE]);
  assert.deepEqual(actionTokens('fund_pool', {}, { pool }), [FAKE]);
  assert.deepEqual(actionTokens('claim_bonus', {}, { pool: { bonusToken: FAKE } }), [FAKE]);
  assert.deepEqual(actionTokens('fund_bonus', {}, { pool: { bonusToken: FAKE } }), [FAKE]);
  for (const k of ['set_beneficiary', 'extend_lock', 'create_pool', 'loosen_pool_limits', 'set_pool_admin']) assert.deepEqual(actionTokens(k, {}, { lock, pool }), [], k);
});

test('unverifiedActionTokens: mainnet only; a missing list counts every token as unverified', () => {
  assert.deepEqual(unverifiedActionTokens([FAKE, KOIN], 'mainnet', VERIFIED), [FAKE]);
  assert.deepEqual(unverifiedActionTokens([FAKE, FAKE], 'mainnet', new Set(VERIFIED)), [FAKE]);
  assert.deepEqual(unverifiedActionTokens([KOIN], 'mainnet', undefined), [KOIN]);
  assert.deepEqual(unverifiedActionTokens([FAKE], 'test', []), []);
});

test('buildAction: a claim names its token', async () => {
  const b = await buildAction('claim_lock', {}, ctx({ lock }));
  assert.deepEqual(b.tokens, [FAKE]);
});

test('sendAction: a mainnet claim in an unverified token is refused before the node or the wallet, unless the risk is accepted', async () => {
  const built = await buildAction('claim_lock', {}, ctx({ lock }));
  await assert.rejects(
    sendAction({ provider: NEVER, nodeUrl: 'https://node.invalid', signer, locker: LOCKER, built, network: 'mainnet', verified: VERIFIED }),
    (e) => e.message.startsWith(UNVERIFIED_RISK) && e.message.includes(FAKE) && e.message.endsWith('Nothing was sent.'),
  );
  // no list given on mainnet: refused too (fail closed)
  await assert.rejects(sendAction({ provider: NEVER, nodeUrl: 'x', signer, locker: LOCKER, built, network: 'mainnet' }), /Not verified/);
  // accepted: passes the gate and goes on to the node (the stub node proves it got that far)
  await assert.rejects(sendAction({ provider: NEVER, nodeUrl: 'x', signer, locker: LOCKER, built, network: 'mainnet', verified: VERIFIED, allowUnverified: true }), /REACHED THE NODE/);
  // verified token: no tick needed
  const ok = await buildAction('claim_lock', {}, ctx({ lock: { ...lock, token: KOIN } }));
  await assert.rejects(sendAction({ provider: NEVER, nodeUrl: 'x', signer, locker: LOCKER, built: ok, network: 'mainnet', verified: VERIFIED }), /REACHED THE NODE/);
  // a test chain is not real: no tick needed
  await assert.rejects(sendAction({ provider: NEVER, nodeUrl: 'x', signer, locker: LOCKER, built, network: 'test' }), /REACHED THE NODE/);
});

test('sendAction: an action that does not name its tokens is refused', async () => {
  const built = await buildAction('claim_lock', {}, ctx({ lock }));
  delete built.tokens;
  await assert.rejects(sendAction({ provider: NEVER, nodeUrl: 'x', signer, locker: LOCKER, built, network: 'test' }), /does not say which tokens/);
});

test('page: unverified locks and pools are flagged, never a plain Claim, can be hidden, and Send needs the risk tick', () => {
  const app = readFileSync(new URL('../../../site/token-lock/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../../site/token-lock/index.html', import.meta.url), 'utf8');
  const item = app.slice(app.indexOf('async function lockItem('), app.indexOf('async function showLocks('));
  assert.match(item, /const risky = await riskyTokens\(\[lock\.token\]\);/);
  assert.match(item, /button\(risky\.length \? 'Claim \(unverified token\)' : 'Claim'/);
  assert.match(item, /if \(risky\.length\) button\('Hide'/);
  const poolCode = app.slice(app.indexOf('async function poolItem('), app.indexOf('async function showPools('));
  assert.match(poolCode, /riskyTokens\(\[pool\.stakeToken, pool\.rewardToken, pool\.bonusToken\]/);
  assert.match(app, /if \(state\.built\.risky\?\.length && !\$\('risk-ok'\)\.checked\) \{/);
  assert.match(app, /allowUnverified: \$\('risk-ok'\)\.checked/);
  assert.match(html, /<label id="risk-row" hidden><input id="risk-ok" type="checkbox">/);
});
