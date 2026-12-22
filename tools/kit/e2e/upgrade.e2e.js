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
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { sealedAtSetupTests, upgradeRuleTests } from './upgrade-rule.js';
import * as gifts from '../../gift-links/src/gifts.js';
import * as claims from '../../airdrop-claims/src/claims.js';
import { deployClaims } from '../../airdrop-claims/src/deploy.js';
import { CLAIMS_ABI } from '../../airdrop-claims/src/abi.js';
import { rawSend } from './upgrade-rule.js';
import { NOTICE_MS, UPGRADERS, describeUpgrade, readUpgrade, sendUpgradeAction } from '../src/upgrade.js';
import { createReader } from '../src/chain-read.js';
import * as eggs from '../../egg-hunt/src/egg-hunt.js';
import { buildAddEggOperations, deployBasket } from '../../egg-hunt/src/send.js';
import { EGG_HUNT_ABI } from '../../egg-hunt/src/abi.js';
import * as station from '../../mana-sponsor/src/sponsor.js';
import { MANA_SPONSOR_ABI } from '../../mana-sponsor/src/abi.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fileURLToPath } from 'node:url';

const GET_ALLOWANCES = 0x8fa16456; // KCS-4 get_allowances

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
  await chain.installNameService(); // the Mana Station (/4) checks its KOIN against the name service
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;
  const account = async (koin = '500', token = '0') => {
    const s = await chain.newAccount({ koin, token });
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
    const k2 = gifts.newGiftKey();
    const second = await gifts.createGift({ ...base, signer: giver, contract: G, key: k2.key, form: { token: KOIN, amount: '2', days: '60', note: 'taken back during the notice' } });
    await upgradeRuleTests(tt, {
      chain, provider, contract: G, abi: gifts.GIFTS_ABI, bytecode, codes: gifts.TEMPLATE_CODE, contractKey, upgrader, other, stranger,
      whileUnknownAnnounced: async () => {
        // audit 2026-12-19: gifts can still be taken out (take back, claim); a new gift is refused
        const during = await gifts.readGiftContract({ nodeUrl, provider, address: G });
        assert.equal(during.ok, false);
        assert.equal(during.exitOk, true);
        await assert.rejects(gifts.createGift({ ...base, signer: giver, contract: G, key: gifts.newGiftKey().key, form: { token: KOIN, amount: '1', days: '60' } }), /did not publish/);
        await gifts.takeBackGift({ ...base, signer: giver, contract: G, id: second.gift.id });
        assert.equal((await gifts.readGift({ provider, contract: G, id: second.gift.id })).state, 'returned');
      },
      still: async () => {
        const g = await gifts.readGift({ provider, contract: G, id: made.gift.id });
        assert.equal(g.state, 'open');
        assert.equal(g.note, 'before the upgrade');
        const link = gifts.readGiftLink(new URL(gifts.giftLink({ contract: G, key: k.key, network: 'local' })).hash);
        // the page refuses code it does not know (the test build) until this repo lists it
        await assert.rejects(gifts.claimGift({ ...base, signer: friend, link, to: friend.getAddress() }), /not a gift contract published/);
        const claim = await gifts.buildClaimOperations(G, { id: g.id, to: friend.getAddress(), signature: await gifts.signClaim(k.key, { chainId: info.chainId, contract: G, id: g.id, to: friend.getAddress() }) });
        assert.equal(await rawSend(provider, friend, claim), 'ok');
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

  await t.test('airdrop claims', async (tt) => {
    const bytecode = wasm('../../airdrop-claims/contract/build/airdrop-claims.wasm');
    const [contractKey, upgrader, other, stranger, creator, friend] = await Promise.all([account(), account(), account(), account(), account('500', '1000'), account('100')]);
    const C = contractKey.getAddress();
    await assert.rejects(deployClaims({ ...base, signer: contractKey, bytecode, upgrader: C }), /separate account/);
    await deployClaims({ ...base, signer: contractKey, bytecode, upgrader: upgrader.getAddress() });
    const c = await claims.checkClaimsContract(nodeUrl, C, provider, { tokens: [TKN] });
    assert.equal(c.upgradeLevel, 'upgradeable');
    // an airdrop made before the upgrade, claimed after it
    const plan = await claims.planClaimTransactions({ approve: await claims.tokenHasApprove(provider, TKN), contract: C, token: TKN, creator: creator.getAddress(), rows: [{ address: friend.getAddress(), amount: 5n }], nextId: c.nextId, title: 'before the upgrade' });
    assert.equal(await rawSend(provider, creator, plan.transactions[0]), 'ok');
    await upgradeRuleTests(tt, {
      chain, provider, contract: C, abi: CLAIMS_ABI, bytecode, codes: claims.UPGRADE_CODES, contractKey, upgrader, other, stranger,
      whileUnknownAnnounced: async () => {
        // starting an airdrop is refused; claiming, cancelling and burning (exitOnly) still pass the check (audit 2026-12-19)
        await assert.rejects(claims.checkClaimsContract(nodeUrl, C, provider, { tokens: [TKN] }), /did not publish/);
        const out = await claims.checkClaimsContract(nodeUrl, C, provider, { tokens: [TKN], exitOnly: true });
        assert.equal(out.exitOnly, true);
        assert.equal(out.upgradeLevel, 'danger');
        // and the way out closes an hour before it can land (review 2026-12-19)
        const u = await readUpgrade({ provider, contract: C, abi: CLAIMS_ABI });
        assert.equal(describeUpgrade(u, { now: Number(u.readyAt), codes: claims.UPGRADE_CODES }).exit, undefined);
      },
      still: async () => {
        // the page refuses code it does not know (the test build) until this repo lists it
        await assert.rejects(claims.checkClaimsContract(nodeUrl, C, provider, { tokens: [TKN] }), /does not run the claims contract this site publishes/);
        const camp = await claims.readCampaign(provider, C, plan.id);
        assert.equal(camp.title, 'before the upgrade');
        const op = (await claims.claimsContract(C).functions.claim({ id: String(plan.id), address: friend.getAddress() }, { onlyOperation: true })).operation;
        assert.equal(await rawSend(provider, friend, [op]), 'ok');
        assert.equal((await claims.readClaim(provider, C, plan.id, friend.getAddress())).claimed, true);
      },
    });
    const sealedKey = await account();
    await deployClaims({ ...base, signer: sealedKey, bytecode });
    assert.equal((await claims.checkClaimsContract(nodeUrl, sealedKey.getAddress(), provider)).upgradeLevel, 'sealed');
    await sealedAtSetupTests(tt, { provider, contract: sealedKey.getAddress(), abi: CLAIMS_ABI, bytecode, contractKey: sealedKey, stranger });
  });

  await t.test('egg hunt basket (only the site\'s own basket gets an upgrade wallet)', async (tt) => {
    const bytecode = wasm('../../egg-hunt/contract/build/egg-hunt.wasm');
    const reader = createReader({ network: 'local', nodes: [nodeUrl] });
    const [contractKey, upgrader, other, stranger, owner] = await Promise.all([account(), account(), account(), account(), account()]);
    const K = contractKey.getAddress();
    const form = { name: 'Koinos Tools eggs', owner: owner.getAddress() };
    await assert.rejects(deployBasket({ provider, reader, signer: contractKey, bytecode, network: 'test', form: { ...form, upgrader: K } }), /separate account/);
    await deployBasket({ provider, reader, signer: contractKey, bytecode, network: 'test', form: { ...form, upgrader: upgrader.getAddress() } });
    const b = await eggs.readBasket(reader, K);
    assert.equal(b.ok, true, b.reason);
    assert.equal(b.upgradeLevel, 'upgradeable');
    await upgradeRuleTests(tt, {
      chain, provider, contract: K, abi: EGG_HUNT_ABI, bytecode, codes: eggs.TEMPLATE_CODE, contractKey, upgrader, other, stranger,
      still: async () => {
        assert.match((await eggs.readBasket(reader, K)).reason, /not an egg hunt build published/, 'the page refuses code it does not know');
        const ops = await buildAddEggOperations(K, { token: TKN, title: 'after the upgrade', mode: 0, amount: '1' }, '');
        assert.equal(await rawSend(provider, owner, ops), 'ok', 'the owner still runs the basket');
        assert.equal((await eggs.readEgg(reader, K, 1n)).title, 'after the upgrade');
      },
    });
    const sealedKey = await account();
    await deployBasket({ provider, reader, signer: sealedKey, bytecode, network: 'test', form });
    assert.equal((await eggs.readBasket(reader, sealedKey.getAddress())).upgradeLevel, 'sealed');
    await sealedAtSetupTests(tt, { provider, contract: sealedKey.getAddress(), abi: EGG_HUNT_ABI, bytecode, contractKey: sealedKey, stranger });
  });

  await t.test('Mana Station (only Carl\'s own station gets an upgrade wallet)', async (tt) => {
    const bytecode = wasm('../../mana-sponsor/contract/build/mana-sponsor.wasm');
    const MANA = station.MANA;
    const rules = { max_rc: 2n * MANA, free_day_cap: 10n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA, min_plan_mana: MANA, gift_day_cap: 10n * MANA };
    const [contractKey, upgrader, other, stranger, owner] = await Promise.all([account('500'), account(), account(), account(), account()]);
    const S = contractKey.getAddress();
    const settings = { koin: KOIN, owner: owner.getAddress(), rules };
    await assert.rejects(station.setupStation({ ...base, signer: contractKey, bytecode, settings: { ...settings, upgrader: S } }), /separate wallet/);
    await station.setupStation({ ...base, signer: contractKey, bytecode, settings: { ...settings, upgrader: upgrader.getAddress() } });
    const r = await station.readStation({ provider, nodeUrl }, S);
    assert.equal(r.proven, true, r.reason);
    assert.equal(r.upgradeLevel, 'upgradeable');
    await upgradeRuleTests(tt, {
      chain, provider, contract: S, abi: MANA_SPONSOR_ABI, bytecode, codes: station.UPGRADE_CODES, contractKey, upgrader, other, stranger,
      still: async () => {
        assert.equal((await station.readStation({ provider, nodeUrl }, S)).isStation, false, 'the page refuses code it does not know');
        const op = await station.buildOwnerOperation(S, 'set_rules', { rules: { ...rules, free_day_cap: 3n * MANA } });
        assert.equal(await rawSend(provider, owner, [op]), 'ok', 'the owner still runs the station');
        const { result } = await new (await import('koilib')).Contract({ id: S, abi: MANA_SPONSOR_ABI, provider }).functions.get_station_info({});
        assert.equal(station.normalizeInfo(result).owner, owner.getAddress());
        assert.equal(String(result.rules.free_day_cap), String(3n * MANA));
      },
    });
    const sealedKey = await account('500');
    await station.setupStation({ ...base, signer: sealedKey, bytecode, settings });
    assert.equal((await station.readStation({ provider, nodeUrl }, sealedKey.getAddress())).upgradeLevel, 'sealed');
    await sealedAtSetupTests(tt, { provider, contract: sealedKey.getAddress(), abi: MANA_SPONSOR_ABI, bytecode, contractKey: sealedKey, stranger });
  });

  // Go-live rehearsal (2026-12-22): claims, gift links and the egg basket set up exactly as Carl will on mainnet,
  // with Koinos Tools' own upgrade wallet (UPGRADERS.mainnet, whose key this test never has), then used the way
  // people will. The checks also run through a view of this chain that says it is mainnet, so the mainnet rule
  // (an upgradeable contract is trusted there only with that upgrade wallet) is the one judged.
  await t.test('go-live rehearsal: the three contracts as they will run on mainnet', async () => {
    const OURS = UPGRADERS.mainnet;
    assert.ok(OURS, 'the upgrade wallet is set');
    const asMainnet = Object.create(provider);
    asMainnet.getChainId = async () => MAINNET_CHAIN_ID;
    const reader = createReader({ network: 'local', nodes: [nodeUrl] });
    const readerAsMainnet = { ...reader, chainId: async () => MAINNET_CHAIN_ID };
    const [claimsKey, giftKey, eggKey, otherKey, stranger, creator, friend, giver, owner] = await Promise.all([
      account(), account(), account(), account(), account(), account('500', '1000'), account('100'), account('1000'), account('100', '1000'),
    ]);

    // airdrop claims
    const C = claimsKey.getAddress();
    await deployClaims({ ...base, signer: claimsKey, bytecode: wasm('../../airdrop-claims/contract/build/airdrop-claims.wasm'), upgrader: OURS });
    const c = await claims.checkClaimsContract(nodeUrl, C, asMainnet, { tokens: [TKN] });
    assert.equal(c.upgradeLevel, 'upgradeable', c.upgradeText);
    assert.equal(c.exitOnly, false);
    const plan = await claims.planClaimTransactions({ approve: await claims.tokenHasApprove(provider, TKN), contract: C, token: TKN, creator: creator.getAddress(), rows: [{ address: friend.getAddress(), amount: 5n }], nextId: c.nextId, title: 'go-live rehearsal' });
    assert.equal(await rawSend(provider, creator, plan.transactions[0]), 'ok', 'an airdrop is made');
    const op = (await claims.claimsContract(C).functions.claim({ id: String(plan.id), address: friend.getAddress() }, { onlyOperation: true })).operation;
    assert.equal(await rawSend(provider, friend, [op]), 'ok', 'and claimed');
    assert.equal((await claims.readClaim(provider, C, plan.id, friend.getAddress())).claimed, true);
    await assert.rejects(sendUpgradeAction({ provider, contract: C, abi: CLAIMS_ABI, network: 'test', codes: claims.UPGRADE_CODES, signer: stranger, action: 'announce', hash: 'ab'.repeat(32) }));
    // control: the same code with anyone else's upgrade wallet is refused on mainnet
    await deployClaims({ ...base, signer: otherKey, bytecode: wasm('../../airdrop-claims/contract/build/airdrop-claims.wasm'), upgrader: stranger.getAddress() });
    await assert.rejects(claims.checkClaimsContract(nodeUrl, otherKey.getAddress(), asMainnet, { tokens: [TKN] }));
    assert.equal((await claims.checkClaimsContract(nodeUrl, otherKey.getAddress(), provider, { tokens: [TKN] })).upgradeLevel, 'upgradeable', 'fine on a test chain');

    // gift links
    const G = giftKey.getAddress();
    await gifts.deployGifts({ ...base, signer: giftKey, bytecode: wasm('../../gift-links/contract/build/gifts.wasm'), koin: KOIN, upgrader: OURS });
    const g = await gifts.readGiftContract({ nodeUrl, provider, address: G });
    assert.equal(g.ok, true, g.reason);
    const gu = await readUpgrade({ provider, contract: G, abi: gifts.GIFTS_ABI });
    assert.equal(gu.upgrader, OURS);
    assert.equal(describeUpgrade(gu, { now: Date.now(), codes: gifts.TEMPLATE_CODE, mainnet: true }).level, 'upgradeable');
    // on mainnet the page also insists on mainnet KOIN (this chain's KOIN is another address)
    assert.match((await gifts.readGiftContract({ nodeUrl, provider: asMainnet, address: G })).reason, /wrong KOIN/);
    const k = gifts.newGiftKey();
    const made = await gifts.createGift({ ...base, signer: giver, contract: G, key: k.key, form: { token: KOIN, amount: '3', days: '30', note: 'go-live rehearsal' } });
    const link = gifts.readGiftLink(new URL(gifts.giftLink({ contract: G, key: k.key, network: 'local' })).hash);
    await gifts.claimGift({ ...base, signer: friend, link, to: friend.getAddress() });
    assert.equal((await gifts.readGift({ provider, contract: G, id: made.gift.id })).state, 'claimed');
    const back = await gifts.createGift({ ...base, signer: giver, contract: G, key: gifts.newGiftKey().key, form: { token: KOIN, amount: '1', days: '30' } });
    await gifts.takeBackGift({ ...base, signer: giver, contract: G, id: back.gift.id });
    assert.equal((await gifts.readGift({ provider, contract: G, id: back.gift.id })).state, 'returned');
    await assert.rejects(sendUpgradeAction({ provider, contract: G, abi: gifts.GIFTS_ABI, network: 'test', codes: gifts.TEMPLATE_CODE, signer: stranger, action: 'announce', hash: 'ab'.repeat(32) }));

    // the site's egg basket
    const K = eggKey.getAddress();
    await deployBasket({ provider, reader, signer: eggKey, bytecode: wasm('../../egg-hunt/contract/build/egg-hunt.wasm'), network: 'test', form: { name: 'Koinos Tools eggs', owner: owner.getAddress(), upgrader: OURS } });
    const b = await eggs.readBasket(readerAsMainnet, K);
    assert.equal(b.ok, true, b.reason);
    assert.equal(b.upgradeLevel, 'upgradeable');
    assert.equal(b.settings.owner, owner.getAddress());
    const ops = await buildAddEggOperations(K, { token: TKN, title: 'go-live rehearsal', mode: 0, amount: '1' }, '');
    assert.equal(await rawSend(provider, owner, ops), 'ok', 'the owner hides an egg');
    assert.equal((await eggs.readEgg(reader, K, 1n)).title, 'go-live rehearsal');
    await assert.rejects(sendUpgradeAction({ provider, contract: K, abi: EGG_HUNT_ABI, network: 'test', codes: eggs.TEMPLATE_CODE, signer: stranger, action: 'announce', hash: 'ab'.repeat(32) }));
  });

  // The exact mainnet step (Carl, 2026-12-20): his live station runs /3 (d4533ced, rebuilt from its commit and kept
  // as a test file); it upgrades to the newest code with everything on it kept, and paired approvals start off.
  await t.test('Mana Station: a /3 station (Carl\'s live code) upgrades to the newest code, records kept', async () => {
    const v3 = readFileSync(new URL('../../mana-sponsor/e2e/fixtures/mana-sponsor-v3.wasm', import.meta.url));
    assert.equal(station.TEMPLATE_CODE[createHash('sha256').update(v3).digest('hex')], station.TEMPLATE_V3, 'the file is the /3 build on mainnet');
    const next = wasm('../../mana-sponsor/contract/build/mana-sponsor.wasm');
    const MANA = station.MANA;
    const rules = { max_rc: 2n * MANA, free_day_cap: 10n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA, min_plan_mana: MANA, gift_day_cap: 10n * MANA };
    const [contractKey, upgrader, owner] = await Promise.all([account('500'), account(), account()]);
    const S = contractKey.getAddress();
    const friend = (await account('0')).getAddress();
    const ops = await station.buildSetupOperations({ wallet: S, bytecode: v3, settings: { koin: KOIN, owner: owner.getAddress(), rules, upgrader: upgrader.getAddress() } });
    assert.equal(await rawSend(provider, contractKey, ops), 'ok');
    const legacy = [S];
    let r = await station.readStation({ provider, nodeUrl, legacy }, S);
    assert.equal(r.proven, true, r.reason);
    assert.equal(r.knownTemplate, station.TEMPLATE_V3);
    assert.equal((await station.readStation({ provider, nodeUrl }, S)).isStation, false, '/3 anywhere else is refused');
    // Records like Carl's: a free sender and open mode.
    const ownerDoes = async (kind, args) => assert.equal(await rawSend(provider, owner, [await station.buildOwnerOperation(S, kind, args)]), 'ok', kind);
    await ownerDoes('set_sender', { sender: friend, manaPerDay: MANA, contracts: [TKN] });
    await ownerDoes('set_open', { on: true, walletDay: MANA, walletWeek: 0n, poolDay: 100n * MANA, hourPct: 10, targets: [{ contract: TKN, entryPoint: 0x5c721497 }] });
    // Announce the newest code, wait out the notice, upload it.
    const codes = station.UPGRADE_CODES;
    const up = { provider, contract: S, abi: MANA_SPONSOR_ABI, network: 'test', codes };
    await sendUpgradeAction({ ...up, signer: upgrader, action: 'announce', hash: station.TEMPLATE_SHA256 });
    await chain.skipTime(Number(NOTICE_MS) + 60_000);
    const done = await sendUpgradeAction({ ...up, signer: upgrader, action: 'upload', bytecode: next });
    assert.equal(done.upgrade.currentHash, station.TEMPLATE_SHA256);
    r = await station.readStation({ provider, nodeUrl, legacy }, S);
    assert.equal(r.proven, true, r.reason);
    assert.equal(r.knownTemplate, station.TEMPLATE);
    assert.equal(r.info.owner, owner.getAddress());
    assert.equal(String(r.info.rules.freeDayCap), String(10n * MANA));
    // A /3 set-up upgraded later is still refused at any address but Carl's (it skipped the set-up fee).
    assert.equal((await station.readStation({ provider, nodeUrl }, S)).proven, false);
    assert.equal((await station.readSender(provider, S, friend)).manaPerDay, MANA, 'the free sender is kept');
    const open = await station.readOpen(provider, S);
    assert.equal(open.on, true);
    assert.deepEqual(open.targets, [{ contract: TKN, entryPoint: 0x5c721497 }]);
    assert.deepEqual(await station.readPairs(provider, S), [], 'paired approvals start off');
    await ownerDoes('set_pairs', { pairs: [{ token: TKN, spender: KOIN, entryPoint: 0x12345678, amountField: 3, wires: [2, 2, 0, 2] }] });
    assert.equal((await station.readPairs(provider, S)).length, 1);
  });

  // Wednesday's real step, rehearsed through the page itself (Carl, 2026-12-21): a /3 station with settings like his
  // (Knode's open mode, prices like his UP ones, max 6 Mana a transaction), his two Kondor accounts (owner, upgrade
  // wallet), then exactly his steps: announce on the page, wait the notice, upload on the page, then free stakes.
  await t.test('Mana Station: Carl\'s Wednesday upgrade, rehearsed on the page (stand-in Kondor)', async () => {
    const v3 = readFileSync(new URL('../../mana-sponsor/e2e/fixtures/mana-sponsor-v3.wasm', import.meta.url));
    const MANA = station.MANA;
    const E8 = 100_000_000n;
    const [contractKey, upgrader, owner] = await Promise.all([account('600'), account('200'), account('200')]);
    const S = contractKey.getAddress();
    const O = owner.getAddress();
    const rules = { max_rc: 6n * MANA, free_day_cap: 100n * MANA, keep_mana: 1000n * MANA, sell_cap: 5000n * MANA, big_cap: 50000n * MANA, min_plan_mana: 10n * MANA, gift_day_cap: 100n * MANA };
    const setup = await station.buildSetupOperations({ wallet: S, bytecode: v3, settings: { koin: KOIN, owner: O, rules, upgrader: upgrader.getAddress() } });
    assert.equal(await rawSend(provider, contractKey, setup), 'ok');
    const ownerDoes = async (kind, args) => assert.equal(await rawSend(provider, owner, [await station.buildOwnerOperation(S, kind, args)]), 'ok', kind);
    // Knode's open mode (Dec 19-20): 60 a day, 420 a week, 20,000 for everyone, 10% an hour, its five covered lines.
    const KNODE = [
      { contract: '1LmgqBGctL9F2YkyjTXgieTXwnYHh8Y6Pm', entryPoint: 0 }, { contract: '1EN7xU8R9tQXjHvrX79qZvvvGkkKWVnB5K', entryPoint: 0 },
      { contract: '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr', entryPoint: 0 }, { contract: '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv', entryPoint: 0x53192be1 },
      { contract: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', entryPoint: 0xdc6f17bb },
    ];
    await ownerDoes('set_open', { on: true, walletDay: 60n * MANA, walletWeek: 420n * MANA, poolDay: 20000n * MANA, hourPct: 10, targets: KNODE });
    // Prices like Carl's UP ones (the test token stands in for UP): 1,100 / 7,400 / 10,000 per 1,000 Mana a day, big 1,850.
    await ownerDoes('set_price', { token: TKN, price_1d: 1100n * E8, price_7d: 7400n * E8, price_30d: 10000n * E8, big_per_1000: 1850n * E8, big_min_mana: 5000n * MANA, max_per_purchase: 555000n * E8 });

    buildSite();
    const server = createSiteServer(fileURLToPath(new URL('../../../site/', import.meta.url)));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const keys = { [O]: owner, [upgrader.getAddress()]: upgrader };
      await page.exposeFunction('__testSign', async (address, txJson) => JSON.parse(JSON.stringify(await keys[address].signTransaction(JSON.parse(txJson)))));
      const accounts = JSON.stringify([{ name: 'KT owner', address: O }, { name: 'KT upgrades', address: upgrader.getAddress() }]);
      const relayKondor = () => page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = { getAccounts: async () => ${accounts}, getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }) };`,
      }));
      await relayKondor();
      const textIs = async (sel, re, timeout = 120_000) => {
        try {
          await page.waitForFunction(([q, r]) => new RegExp(r).test(document.querySelector(q)?.textContent ?? ''), [sel, re.source], { timeout });
        } catch (e) {
          throw new Error(`${sel} never matched ${re}: it says "${await page.textContent(sel).catch(() => '?')}" (${e.message})`);
        }
      };
      const url = `http://127.0.0.1:${server.address().port}/mana-sponsor/?rpc=${encodeURIComponent(nodeUrl)}&koin=${KOIN}&station=${S}&legacy=${S}`;
      await page.goto(url);
      await textIs('#look-status', /Station read/);
      await page.click('#connect');
      await page.selectOption('#wallet', O);
      await page.waitForFunction(() => !document.getElementById('owner-tools').hidden);
      // Step 1: the Upgrades box under the station's details; the upgrade wallet is connected too, so its buttons show.
      await page.click('summary:has-text("Upgrades")');
      await textIs('#upgrade-panel', /upgrade/i);
      const panelButton = (action) => page.locator(`#upgrade-panel button[data-upgrade-action="${action}"]`);
      await panelButton('announce').waitFor({ state: 'visible' });
      // A block that reverted the step, then one that can't be read: the page never says Done. (The browser gets a changed
      // receipt; on the chain the steps do land, so each is undone below.)
      const receipts = (change) => page.route(nodeUrl.replace(/\/?$/, '/**'), async (route) => {
        if (!route.request().postData()?.includes('block_store.get_blocks_by_height')) return route.fallback();
        return change(route);
      });
      await receipts(async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        for (const b of json.result?.block_items ?? []) for (const r of b.receipt?.transaction_receipts ?? []) Object.assign(r, { reverted: true, logs: ['transaction reverted: insufficient rc'] });
        return route.fulfill({ response, json });
      });
      await panelButton('announce').click();
      await textIs('#upgrade-panel', /It failed on chain, so nothing changed .*insufficient rc/);
      assert.doesNotMatch(await page.textContent('#upgrade-panel'), /Done/);
      await page.unrouteAll();
      await relayKondor();
      await receipts((route) => route.abort());
      await panelButton('cancel').click();
      await textIs('#upgrade-panel', /It was sent \(transaction 0x[0-9a-f]+\), but the result is not confirmed/);
      assert.doesNotMatch(await page.textContent('#upgrade-panel'), /Done|Check your internet/);
      await page.unrouteAll();
      await relayKondor();
      await panelButton('announce').click();
      await textIs('#upgrade-panel', /Done for 1\w+ \(block \d+\)/);
      assert.equal((await readUpgrade({ provider, contract: S, abi: MANA_SPONSOR_ABI })).pendingHash, station.TEMPLATE_SHA256);
      // Anyone who opens the station now sees the announcement and its date, with nothing to unfold.
      const visitor = await browser.newPage();
      await visitor.goto(url);
      await visitor.waitForFunction(() => /Station read/.test(document.getElementById('look-status').textContent), null, { timeout: 60_000 });
      const { readyAt } = await readUpgrade({ provider, contract: S, abi: MANA_SPONSOR_ABI });
      const day = new Date(Number(readyAt)).toISOString().replace('T', ' ').slice(0, 16);
      assert.ok(await visitor.isVisible('#station-notices p'));
      assert.match(await visitor.textContent('#station-notices'), new RegExp(`New code is announced .*It can go in from ${day} UTC`));
      // A node that can't check the station's permissions: its warning is in sight too, and nothing is sold.
      await visitor.route(nodeUrl.replace(/\/?$/, '/**'), (route) => (route.request().postData()?.includes(`"entry_point":${GET_ALLOWANCES}`) ? route.abort() : route.fallback()));
      await visitor.goto(url);
      await visitor.waitForFunction(() => /Station read/.test(document.getElementById('look-status').textContent), null, { timeout: 60_000 });
      assert.equal(await visitor.locator('#station-notices p:visible').count(), 2);
      assert.match(await visitor.textContent('#station-notices'), /could not check whether .*Don't buy a plan or send it KOIN/);
      await visitor.close();
      // Too early: the page says so, nothing changes.
      await panelButton('upload').click();
      await textIs('#upgrade-panel', /notice/i);
      // Step 2: two days pass. Step 3: upload on the page.
      await chain.skipTime(Number(NOTICE_MS) + 60_000);
      await page.goto(url);
      await textIs('#look-status', /Station read/);
      await textIs('#station-notices', /New code is announced .*at any moment now/);
      await page.click('#connect');
      await page.selectOption('#wallet', O);
      await page.click('summary:has-text("Upgrades")');
      await panelButton('upload').waitFor({ state: 'visible' });
      await panelButton('upload').click();
      await textIs('#upgrade-panel', /Done for 1\w+ \(block \d+\)/);
      const after = await station.readStation({ provider, nodeUrl, legacy: [S] }, S);
      assert.equal(after.proven, true, after.reason);
      assert.equal(after.knownTemplate, station.TEMPLATE);
      // Everything Carl set is still there.
      const open = await station.readOpen(provider, S);
      assert.equal(open.walletDay, 60n * MANA);
      assert.equal(open.targets.length, 5);
      assert.equal(after.prices[0].price1d, 1100n * E8);
      assert.equal(after.info.rules.maxRc, 6n * MANA);
      // Step 4: free stakes, from the owner wallet, on the page (Knode's vault, layout like deposit_to).
      await page.goto(url);
      await textIs('#look-status', /Station read/);
      await textIs('#station-facts', /Free stakes: off/);
      assert.ok(await page.isHidden('#station-notices'), 'the new code is in: no news left');
      await page.click('#connect');
      await page.selectOption('#wallet', O);
      await page.waitForFunction(() => !document.getElementById('owner-tools').hidden);
      await page.click('summary:has-text("Free stakes")');
      assert.equal(await page.isDisabled('#pr-save'), false);
      await page.fill('#pr-list', `${TKN} 1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr 0x7bb5c436 3 bytes,bytes,uint64,string`);
      await page.click('#pr-save');
      await page.waitForFunction(() => !document.getElementById('review-box').hidden);
      await page.click('#sign');
      await textIs('#status', /Done/);
      assert.deepEqual(await station.readPairs(provider, S), [{ token: TKN, spender: '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr', entryPoint: 0x7bb5c436, amountField: 3, wires: [2, 2, 0, 2] }]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  });
});
