// The shared upgrade rule (scripts/contract-upgrade/Upgrade.ts.tmpl, tools/kit/src/upgrade.js) on a real local
// chain, for one upgradeable contract: every refusal it promises, then a real upgrade 2 days after its notice,
// the 7-day window, cancel, handing the role over, and sealing for good. Used by tools/kit/e2e/upgrade.e2e.js.
// The chain must have started at least 15 days in the past (LocalChain timeOffsetMs) so time can be skipped.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Transaction } from 'koilib';
import {
  NOTICE_MS, WINDOW_MS, buildUpgradeOperations, buildUpgradeUploadOperations, describeUpgrade, readUpgrade, sendUpgradeAction,
} from '../src/upgrade.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');

// A refused upload fails in authorize (the chain's "not authorized" error), not for some other reason (Mana, size).
const REFUSED = /authoriz/i;
const refused = (got, msg) => { assert.notEqual(got, 'ok', msg); assert.match(got, REFUSED, msg); };
// Signed by the contract's own key it is also the payer, so the contract's "who pays" check runs first: that check
// cannot read a transaction as big as an upload and refuses it ("return buffer is not large enough"). Still a no.
const KEY_REFUSED = /authoriz|return buffer is not large enough/i;
const refusedKey = (got, msg) => { assert.notEqual(got, 'ok', msg); assert.match(got, KEY_REFUSED, msg); };

/** The same contract code with one extra wasm custom section: a valid, different build to upgrade to. */
export function variantOf(bytecode, label) {
  const name = Buffer.from('koinos-tools-upgrade-test');
  const payload = Buffer.from(String(label));
  const body = Buffer.concat([Buffer.from([name.length]), name, payload]);
  if (body.length > 127) throw new Error('label too long');
  return Buffer.concat([Buffer.from(bytecode), Buffer.from([0, body.length]), body]);
}

/** Sends raw operations, for the refusals the page itself never builds. Resolves 'ok' or the error text. */
export async function rawSend(provider, signer, ops, payer) {
  const tx = new Transaction({ signer, provider, options: { rcLimit: '3000000000', ...(payer ? { payer } : {}) } });
  for (const o of ops) await tx.pushOperation(o);
  try {
    const r = await tx.send();
    if (r?.reverted) return `reverted: ${(r.logs ?? []).join('; ')}`;
    await tx.wait('byBlock', 60_000);
    return 'ok';
  } catch (e) {
    return String(e.message);
  }
}

/**
 * ctx: { chain, provider, contract, abi, bytecode (the code it runs now), codes (sha -> template), contractKey
 * (its own key's signer), upgrader, other (a second funded wallet), stranger, still (async () => checks the
 * contract's records survived the upgrade and it still works), whileUnknownAnnounced (async () => checks the pages
 * still let people take out what is theirs while a build they don't know is announced) }.
 */
export async function upgradeRuleTests(t, ctx) {
  const { chain, provider, contract, abi, bytecode, contractKey, upgrader, other, stranger } = ctx;
  const U = upgrader.getAddress();
  const O = other.getAddress();
  const next = variantOf(bytecode, 'next');
  const unknown = variantOf(bytecode, 'unknown');
  const codes = { ...ctx.codes, [sha(next)]: 'the next test build' };
  const base = { provider, contract, abi, network: 'test', codes };
  const read = () => readUpgrade({ provider, contract, abi });
  const raw = (signer, ops) => rawSend(provider, signer, ops);
  const ops = (action, extra) => buildUpgradeOperations(contract, abi, action, extra);
  const chainNow = async () => Number((await provider.getHeadInfo()).head_block_time);

  await t.test('set up with the upgrade wallet: nothing announced, the rule is the shared one', async () => {
    const u = await read();
    assert.equal(u.upgrader, U);
    assert.equal(u.sealed, false);
    assert.equal(u.pendingHash, '');
    assert.equal(u.noticeMs, BigInt(NOTICE_MS));
    assert.equal(u.windowMs, BigInt(WINDOW_MS));
    assert.equal(u.currentHash, sha(bytecode), 'get_upgrade shows the sha256 of the code it runs');
    assert.equal(describeUpgrade(u, { codes }).level, 'upgradeable');
  });

  await t.test('nobody can upload code that was not announced, not even the contract key or the upgrade wallet', async () => {
    refusedKey(await raw(contractKey, buildUpgradeUploadOperations(contract, abi, next)));
    refused(await raw(upgrader, buildUpgradeUploadOperations(contract, abi, next)));
    assert.equal((await read()).currentHash, sha(bytecode));
  });

  await t.test('only the upgrade wallet can announce, and the page announces only our builds', async () => {
    assert.match(await raw(stranger, await ops('announce', { hash: sha(next) })), /not signed by the upgrade wallet/);
    // (the contract's own key is refused before it runs: its account no longer authorizes any transaction)
    assert.match(await raw(contractKey, await ops('announce', { hash: sha(next) })), /not signed by the upgrade wallet|has not authorized transaction/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: stranger, action: 'announce', hash: sha(next) }), /Only the upgrade wallet/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'announce', hash: sha(unknown) }), /not a build published by Koinos Tools/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'announce', hash: sha(bytecode) }), /already the contract's code/);
    assert.match(await raw(upgrader, await ops('announce', { hash: 'ab'.repeat(31) })), /32 bytes/);
    assert.equal((await read()).pendingHash, '');
  });

  let announcedAt = 0n;
  await t.test('announce: the new fingerprint is on chain and can land 2 days later', async () => {
    const r = await sendUpgradeAction({ ...base, signer: upgrader, action: 'announce', hash: sha(next) });
    assert.equal(r.upgrade.pendingHash, sha(next));
    announcedAt = r.upgrade.announcedAt;
    assert.equal(r.upgrade.readyAt, announcedAt + BigInt(NOTICE_MS));
    assert.equal(r.upgrade.expiresAt, r.upgrade.readyAt + BigInt(WINDOW_MS));
    const said = describeUpgrade(r.upgrade, { codes, now: await chainNow() });
    assert.equal(said.level, 'announced');
    assert.match(said.text, /the next test build/);
    // a page that does not know the announced code calls it a danger
    assert.equal(describeUpgrade(r.upgrade, { codes: ctx.codes, now: await chainNow() }).level, 'danger');
  });

  // (the announced test build is unknown to the tool's own list, like code Koinos Tools never published)
  if (ctx.whileUnknownAnnounced) await t.test('while code the site does not know is announced: take out only', ctx.whileUnknownAnnounced);

  await t.test('before the 2 days are over the announced code is refused', async () => {
    refused(await raw(upgrader, buildUpgradeUploadOperations(contract, abi, next)));
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'upload', bytecode: next }), /notice is not over/);
    assert.equal((await read()).currentHash, sha(bytecode));
  });

  await t.test('after the notice: only the exact announced code, with every switch on, signed by the upgrade wallet', async () => {
    await chain.skipTime(NOTICE_MS + 60_000);
    // other code
    refused(await raw(upgrader, buildUpgradeUploadOperations(contract, abi, unknown)));
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'upload', bytecode: unknown }), /not a build published/);
    // a safety switch off
    for (const sw of ['authorizes_call_contract', 'authorizes_transaction_application', 'authorizes_upload_contract']) {
      const [up] = buildUpgradeUploadOperations(contract, abi, next);
      up.upload_contract[sw] = false;
      refused(await raw(upgrader, [up]), sw);
    }
    // the contract key or a stranger, even with the right code
    refusedKey(await raw(contractKey, buildUpgradeUploadOperations(contract, abi, next)));
    refused(await raw(stranger, buildUpgradeUploadOperations(contract, abi, next)));
    // the right code twice in one transaction
    const [twice] = buildUpgradeUploadOperations(contract, abi, next);
    refused(await raw(upgrader, [twice, structuredClone(twice)]));
    // the right code next to an upload for another account (the upgrade wallet's own, which it may sign)
    const [mine] = buildUpgradeUploadOperations(U, abi, next);
    refused(await raw(upgrader, [twice, mine]));
    assert.equal((await read()).currentHash, sha(bytecode));
    // the upgrade itself
    const r = await sendUpgradeAction({ ...base, signer: upgrader, action: 'upload', bytecode: next });
    assert.equal(r.upgrade.currentHash, sha(next));
    assert.equal(describeUpgrade(r.upgrade, { codes, now: await chainNow() }).level, 'upgradeable', 'a landed upgrade is no longer shown as coming');
    assert.equal(r.upgrade.upgrader, U, 'the rule and its storage survive the upgrade');
  });

  if (ctx.still) await t.test('the records made before the upgrade are all there, and it still works', ctx.still);

  await t.test('the 7-day window: an announced upgrade not uploaded in time must be announced again', async () => {
    await sendUpgradeAction({ ...base, signer: upgrader, action: 'announce', hash: sha(bytecode) });
    await chain.skipTime(NOTICE_MS + WINDOW_MS + 60_000);
    refused(await raw(upgrader, buildUpgradeUploadOperations(contract, abi, bytecode)));
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'upload', bytecode }), /7 days/);
    assert.equal((await read()).currentHash, sha(next));
    assert.equal(describeUpgrade(await read(), { codes, now: await chainNow() }).level, 'upgradeable');
  });

  await t.test('cancel: only the upgrade wallet, and the code can no longer land', async () => {
    await sendUpgradeAction({ ...base, signer: upgrader, action: 'announce', hash: sha(bytecode) });
    assert.match(await raw(stranger, await ops('cancel')), /not signed by the upgrade wallet/);
    const r = await sendUpgradeAction({ ...base, signer: upgrader, action: 'cancel' });
    assert.equal(r.upgrade.pendingHash, '');
    await chain.skipTime(NOTICE_MS + 60_000);
    refused(await raw(upgrader, buildUpgradeUploadOperations(contract, abi, bytecode)));
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'cancel' }), /No upgrade is announced/);
  });

  await t.test('handing the role over: offered, then taken by the new wallet itself; the old one can do nothing', async () => {
    assert.match(await raw(stranger, await ops('offer', { upgrader: stranger.getAddress() })), /not signed by the upgrade wallet/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: upgrader, action: 'offer', upgrader: contract }), /separate wallet/);
    assert.match(await raw(upgrader, await ops('offer', { upgrader: contract })), /can't upgrade itself/);
    await sendUpgradeAction({ ...base, signer: upgrader, action: 'offer', upgrader: O });
    assert.equal((await read()).offeredUpgrader, O);
    assert.match(await raw(stranger, await ops('accept')), /not signed by the offered upgrade wallet/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: stranger, action: 'accept' }), /Connect the offered upgrade wallet/);
    const r = await sendUpgradeAction({ ...base, signer: other, action: 'accept' });
    assert.equal(r.upgrade.upgrader, O);
    assert.equal(r.upgrade.offeredUpgrader, '');
    assert.match(await raw(upgrader, await ops('announce', { hash: sha(bytecode) })), /not signed by the upgrade wallet/);
  });

  await t.test('sealing for good: no upgrade can ever land again', async () => {
    await sendUpgradeAction({ ...base, signer: other, action: 'announce', hash: sha(bytecode) });
    const r = await sendUpgradeAction({ ...base, signer: other, action: 'seal' });
    assert.equal(r.upgrade.sealed, true);
    assert.equal(r.upgrade.upgrader, '');
    assert.equal(r.upgrade.pendingHash, '', 'sealing drops the announced upgrade');
    assert.equal(describeUpgrade(r.upgrade, { codes }).level, 'sealed');
    await chain.skipTime(NOTICE_MS + 60_000);
    for (const s of [other, upgrader, contractKey]) (s === contractKey ? refusedKey : refused)(await raw(s, buildUpgradeUploadOperations(contract, abi, bytecode)));
    assert.match(await raw(other, await ops('announce', { hash: sha(bytecode) })), /sealed/);
    assert.match(await raw(other, await ops('offer', { upgrader: U })), /sealed/);
    assert.match(await raw(other, await ops('accept')), /sealed|offered/);
    await assert.rejects(sendUpgradeAction({ ...base, signer: other, action: 'announce', hash: sha(bytecode) }), /sealed for good/);
    assert.equal((await read()).currentHash, sha(next));
  });
}

/** A contract set up with no upgrade wallet is sealed for good from its first block. */
export async function sealedAtSetupTests(t, { provider, contract, abi, bytecode, contractKey, stranger }) {
  await t.test('set up with no upgrade wallet: sealed for good from the start', async () => {
    const u = await readUpgrade({ provider, contract, abi });
    assert.equal(u.sealed, true);
    assert.equal(u.upgrader, '');
    assert.equal(describeUpgrade(u).level, 'sealed');
    for (const s of [contractKey, stranger]) {
      (s === contractKey ? refusedKey : refused)(await rawSend(provider, s, buildUpgradeUploadOperations(contract, abi, variantOf(bytecode, 'x'))));
      assert.match(await rawSend(provider, s, await buildUpgradeOperations(contract, abi, 'announce', { hash: sha(bytecode) })), /sealed|has not authorized transaction/);
    }
  });
}
