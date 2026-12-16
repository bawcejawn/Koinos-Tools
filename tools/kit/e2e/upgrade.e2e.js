// The shared upgrade rule on a real local chain in Docker, for every upgradeable Koinos Tools contract (Carl,
// 2026-12-16: the contracts we run for everyone can be upgraded, openly, after a 2-day notice; contracts other
// people deploy are sealed). For each contract: set up through the same code the page uses, with an upgrade
// wallet, then every refusal the rule promises, a real upgrade with its records kept, the 7-day window, cancel,
// handing the role over and sealing (tools/kit/e2e/upgrade-rule.js); and a copy set up with no upgrade wallet is
// sealed from the start. Never touches mainnet.
//   npm run test:upgrades-rule   (needs Docker; builds the contracts first)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { sealedAtSetupTests, upgradeRuleTests } from './upgrade-rule.js';
import * as gifts from '../../gift-links/src/gifts.js';

const PROJECT = 'koinos-tools-upgrade-rule-test';
const RPC_PORT = 8760;
const DAY = 24 * 3600 * 1000;

const wasm = (path) => {
  const url = new URL(path, import.meta.url);
  assert.ok(existsSync(url), `build the contract first (${path})`);
  return readFileSync(url);
};

test('the upgrade rule on a local chain', { timeout: 60 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'upgrade-rule-test-'));
  // every contract skips about 13 days; start far enough in the past for all of them
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -80 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const account = async (koin = '500') => {
    const s = await chain.newAccount({ koin, token: '0' });
    s.provider = provider;
    return s;
  };
  const base = { provider, nodeUrl, network: 'test' };

  await t.test('gift links', async (tt) => {
    const bytecode = wasm('../../gift-links/contract/build/gifts.wasm');
    const [contractKey, upgrader, other, stranger, giver, friend] = await Promise.all([account(), account(), account(), account(), account('1000'), account('100')]);
    const G = contractKey.getAddress();
    await assert.rejects(gifts.deployGifts({ ...base, signer: contractKey, bytecode, koin: KOIN, upgrader: G }), /separate account/);
    await assert.rejects(gifts.deployGifts({ ...base, signer: contractKey, bytecode, koin: KOIN, upgrader: '1abc' }), /Koinos address/);
    await gifts.deployGifts({ ...base, signer: contractKey, bytecode, koin: KOIN, upgrader: upgrader.getAddress() });
    const c = await gifts.readGiftContract({ nodeUrl, provider, address: G });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.upgradeLevel, 'upgradeable');
    assert.match(c.upgradeText, /2 days/);
    // a gift made before the upgrade, claimed after it
    const k = gifts.newGiftKey();
    const made = await gifts.createGift({ ...base, signer: giver, contract: G, key: k.key, form: { token: KOIN, amount: '3', days: '60', note: 'before the upgrade' } });
    await upgradeRuleTests(tt, {
      chain, provider, contract: G, abi: gifts.GIFTS_ABI, bytecode, codes: gifts.TEMPLATE_CODE, contractKey, upgrader, other, stranger,
      still: async () => {
        const g = await gifts.readGift({ provider, contract: G, id: made.gift.id });
        assert.equal(g.state, 'open');
        assert.equal(g.note, 'before the upgrade');
        const link = gifts.readGiftLink(new URL(gifts.giftLink({ contract: G, key: k.key, network: 'local' })).hash);
        // the page refuses code it does not know (the test build) until this repo lists it
        await assert.rejects(gifts.claimGift({ ...base, signer: friend, link, to: friend.getAddress() }), /not a gift contract published/);
        const raw = await import('./upgrade-rule.js');
        const claim = await gifts.buildClaimOperations(G, { id: g.id, to: friend.getAddress(), signature: await gifts.signClaim(k.key, { chainId: info.chainId, contract: G, id: g.id, to: friend.getAddress() }) });
        assert.equal(await raw.rawSend(provider, friend, claim), 'ok');
        assert.equal((await gifts.readGift({ provider, contract: G, id: g.id })).state, 'claimed');
      },
    });
    // a copy set up with no upgrade wallet
    const sealedKey = await account();
    await gifts.deployGifts({ ...base, signer: sealedKey, bytecode, koin: KOIN });
    const s = await gifts.readGiftContract({ nodeUrl, provider, address: sealedKey.getAddress() });
    assert.equal(s.ok, true, s.reason);
    assert.equal(s.upgradeLevel, 'sealed');
    await sealedAtSetupTests(tt, { provider, contract: sealedKey.getAddress(), abi: gifts.GIFTS_ABI, bytecode, contractKey: sealedKey, stranger });
  });
});
