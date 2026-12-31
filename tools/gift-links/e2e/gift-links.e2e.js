// Gift links on a real local chain in Docker: the gift contract deployed and used through the same code the web
// page uses (make, claim, take back), every refusal the contract promises, attacks (a claim copied from the
// network and pointed at another wallet, a relay contract, a fee token, the deploy key), expiry, and a seeded
// random run checked against a model. Then the page in a browser. Never touches mainnet.
//   npm run test:gift-links   (needs Docker; builds the contract first)
//
// Keys: every account and gift key is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { FREEZE_TOKEN_ABI } from '../../escrow/e2e/contracts/freeze-token/abi.js';
import { IGNORE_FAIL_ABI } from '../../escrow/e2e/contracts/ignore-fail/abi.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  GIFTS_ABI, MAX_RC, MIN_MANA_KOIN, MIN_RC, TEMPLATE_SHA256, buildDeployOperations, claimGift, claimGiftFree, createGift, deployGifts, findGiftByKey, giftsUploadKoin,
  freeClaimReady, freeClaimRcLimit, giftLink, listGiverGifts, newGiftKey, readGift, readGiftContract, readGiftLink, signClaim, signCreate, takeBackGift,
} from '../src/gifts.js';
import { Signer } from 'koilib';
import { pageTests } from './page.js';
import { giftsReceived, sendGift } from '../src/direct.js';

const PROJECT = 'koinos-tools-gift-links-test';
const RPC_PORT = 8580;
const WASM = new URL('../contract/build/gifts.wasm', import.meta.url);
const E8 = 10n ** 8n;

test('gift links on a local chain', { timeout: 40 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:gift-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'gift-links-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;
  const chainId = info.chainId;

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const G = deployer.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '1000' }); // gives
  const bob = await chain.newAccount({ koin: '100', token: '0' }); // gets the link
  const carol = await chain.newAccount({ koin: '100', token: '0' }); // watches the network
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const gifts = () => new Contract({ id: G, abi: GIFTS_ABI, provider });
  const op = async (fn, args) => (await gifts().functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for the refusals the page itself would never build). Resolves with the revert text.
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      const r = await tx.send();
      if (r?.reverted) return `reverted: ${(r.logs ?? []).join('; ')}`;
      await tx.wait('byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const now = async () => Number((await provider.getHeadInfo()).head_block_time);
  const base = { provider, nodeUrl, network: 'test' };
  const linkOf = (key) => readGiftLink(new URL(giftLink({ contract: G, key: key.key, network: 'local' })).hash);
  // create arguments with the gift key's proof (signer: the key that signs; normally the gift's own key)
  const proven = async (args, signerKey) => ({ ...args, key_proof: await signCreate(signerKey.key, { chainId, contract: G, ...args }) });
  const approve = async (owner, token, value) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender: G, value: String(value) }, { onlyOperation: true })).operation;

  await t.test('deploy: refused for mainnet and changed code, then done from a new account', async () => {
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode, network: 'mainnet', koin: KOIN }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode: changed, koin: KOIN }), /not a build published/);
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode }), /KOIN contract address/);
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode, koin: A }), /no contract at that KOIN address/);
    const d = await deployGifts({ ...base, signer: deployer, bytecode, koin: KOIN });
    assert.equal(d.contract, G);
    // the KOIN the page asks the new account for covers what the upload really used, without much to spare
    const need = await giftsUploadKoin(nodeUrl, bytecode);
    assert.ok(need >= BigInt(d.rcUsed), `asks ${need}, the upload used ${d.rcUsed}`);
    assert.ok(need <= (BigInt(d.rcUsed) * 110n) / 100n + 10_000_000n, `asks ${need}, far above ${d.rcUsed}`);
    const c = await readGiftContract({ nodeUrl, provider, address: G });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.info.template, 'koinos-tools-gifts/2');
    assert.equal(c.info.koin, KOIN);
    assert.deepEqual([c.info.minRc, c.info.maxRc, c.info.minManaKoin], [MIN_RC, MAX_RC, MIN_MANA_KOIN]);
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode, koin: KOIN }), /already has a contract/);
    // set up once: initialize again is refused, even signed by the contract's own key
    assert.notEqual(await raw(deployer, [await op('initialize', { koin: KOIN })]), 'ok');
  });

  await t.test('a gift contract uploaded the unsafe way is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload, init] = await buildDeployOperations(other.getAddress(), bytecode, KOIN);
    upload.upload_contract.authorizes_upload_contract = false;
    // initialize itself refuses a contract its key could still change
    assert.match(await raw(other, [upload, init]), /all three 'authorizes' options/);
    assert.equal(await raw(other, [upload]), 'ok');
    assert.match((await readGiftContract({ nodeUrl, provider, address: other.getAddress() })).reason, /not set up the safe way/);
    // uploaded the safe way but never set up: refused too, and it takes no gifts
    const third = await chain.newAccount({ koin: '500', token: '0' });
    third.provider = provider;
    const [upload3] = await buildDeployOperations(third.getAddress(), bytecode, KOIN);
    assert.equal(await raw(third, [upload3]), 'ok');
    assert.match((await readGiftContract({ nodeUrl, provider, address: third.getAddress() })).reason, /never set up/);
  });

  await t.test('AB-125: an address that held planted records is refused at set-up; AB-017: a token that is not KOIN is refused', async () => {
    const { RAW_PLANTER_ABI } = await import('../../escrow/e2e/contracts/raw-planter/abi.js');
    const planter = buildTestContract('raw-planter');
    const plantAt = async (space) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      const P = key.getAddress();
      assert.equal(await raw(key, [{ upload_contract: { contract_id: P, bytecode: utils.encodeBase64url(planter), abi: '', authorizes_upload_contract: true } }]), 'ok');
      const { operation } = await new Contract({ id: P, abi: RAW_PLANTER_ABI }).functions.plant({ space, key: utils.encodeBase64url(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1])), value: utils.encodeBase64url(new Uint8Array([8, 1])) }, { onlyOperation: true });
      assert.equal(await raw(key, [operation]), 'ok');
      return key;
    };
    // a fake gift (space 0), a fake index entry (2) or a fake gift key (4) planted first: initialize refuses
    for (const space of [0, 2, 4]) {
      const key = await plantAt(space);
      assert.match(await raw(key, await buildDeployOperations(key.getAddress(), bytecode, KOIN)), /already holds data from other code/, `space ${space}`);
    }
    // the code uploaded over planted records WITHOUT initialize: nothing runs, and the page code refuses it
    const key = await plantAt(0);
    const P = key.getAddress();
    const [upload, init] = await buildDeployOperations(P, bytecode, KOIN);
    assert.equal(await raw(key, [upload]), 'ok');
    const r = await readGiftContract({ nodeUrl, provider, address: P });
    assert.equal(r.ok, false);
    assert.match(r.reason, /never set up/);
    const take = (await new Contract({ id: P, abi: GIFTS_ABI }).functions.take_back({ id: '1' }, { onlyOperation: true })).operation;
    assert.match(await raw(alice, [take]), /never set up/);
    // initialize in a later transaction is refused too (and it would not be the set-up proof the page checks)
    assert.match(await raw(key, [init]), /already holds data from other code/);
    // AB-017: off mainnet too, the "KOIN" must call itself KOIN with 8 decimals: the test token is refused
    const fake = await chain.newAccount({ koin: '500', token: '0' });
    fake.provider = provider;
    assert.match(await raw(fake, await buildDeployOperations(fake.getAddress(), bytecode, TKN)), /symbol is not KOIN/);
  });

  let k1;
  await t.test('Alice gives 25 KOIN: the link is made first, the gift is found from the link alone', async () => {
    k1 = newGiftKey();
    const before = await balance(KOIN, A);
    const heldBefore = await balance(KOIN, G); // the KOIN the contract's address had for Mana when it was set up
    const r = await createGift({ ...base, signer: alice, contract: G, key: k1.key, form: { token: KOIN, amount: '25', days: '7', note: 'Happy birthday Bob' } });
    assert.equal(r.gift.id, 1n);
    assert.equal(r.gift.amount, 25n * E8);
    assert.equal(r.gift.claimKey, k1.address);
    assert.equal(r.gift.state, 'open');
    assert.equal(r.gift.manaKoin, MIN_MANA_KOIN, 'by default the giver adds KOIN for the claim\'s Mana');
    assert.ok(before - await balance(KOIN, A) >= 25n * E8 + MIN_MANA_KOIN);
    assert.equal(await balance(KOIN, G) - heldBefore, 25n * E8 + MIN_MANA_KOIN);
    const found = await findGiftByKey({ provider, contract: G, address: linkOf(k1).address });
    assert.equal(found.id, 1n);
    await assert.rejects(createGift({ ...base, signer: alice, contract: G, key: k1.key, form: { token: KOIN, amount: '1', days: '1' } }), /already used/);
  });

  await t.test('attack: a claim seen on the network can\'t be pointed at another wallet', async () => {
    const sigForBob = await signClaim(k1.key, { chainId, contract: G, id: 1n, to: B });
    assert.match(await raw(carol, [await op('claim', { id: '1', to: C, signature: sigForBob })]), /not signed with the gift's key/);
    const other = newGiftKey();
    assert.match(await raw(carol, [await op('claim', { id: '1', to: C, signature: await signClaim(other.key, { chainId, contract: G, id: 1n, to: C }) })]), /not signed with the gift's key/);
    assert.match(await raw(carol, [await op('claim', { id: '1', to: C, signature: '' })]), /must carry the gift key's signature/);
    // signed for another chain or another gift number: refused too
    const wrongChain = await signClaim(k1.key, { chainId: utils.encodeBase64url(new Uint8Array(34).fill(7)), contract: G, id: 1n, to: B });
    assert.match(await raw(bob, [await op('claim', { id: '1', to: B, signature: wrongChain })]), /not signed with the gift's key/);
    assert.equal((await readGift({ provider, contract: G, id: 1n })).state, 'open');
  });

  await t.test('attack: nobody can put a decoy gift (say, a fake token) on someone else\'s gift key', async () => {
    const t0 = await now();
    const decoy = { giver: C, token: KOIN, amount: '1', claim_key: k1.address, expires: String(t0 + 3_600_000), note: 'decoy' };
    // Carol saw k1's address on the chain, but she can't sign with k1
    const carolsKey = newGiftKey();
    assert.match(await raw(carol, [await op('create', await proven(decoy, carolsKey))]), /already used/);
    const fresh = newGiftKey();
    assert.match(await raw(carol, [await op('create', await proven({ ...decoy, claim_key: fresh.address }, carolsKey))]), /did not sign this gift/);
    // a proof copied from another gift (another giver, token, amount or expiry) does not fit
    const alicesProof = (await proven({ ...decoy, giver: A, claim_key: fresh.address }, fresh)).key_proof;
    assert.match(await raw(carol, [await op('create', { ...decoy, claim_key: fresh.address, key_proof: alicesProof })]), /did not sign this gift/);
    assert.match(await raw(carol, [await op('create', { ...decoy, giver: C, amount: '2', claim_key: fresh.address, key_proof: (await proven({ ...decoy, claim_key: fresh.address }, fresh)).key_proof })]), /did not sign this gift/);
    assert.equal((await findGiftByKey({ provider, contract: G, address: k1.address })).id, 1n, 'the link still opens Alice\'s gift');
    // a claim for another gift than the one shown is refused before signing
    await assert.rejects(claimGift({ ...base, signer: bob, link: linkOf(k1), to: B, expect: { id: 9n, giver: A, token: KOIN, amount: 25n * E8, claimKey: k1.address } }), /not the gift you were shown/);
    // a malformed 65-byte signature claims nothing
    assert.notEqual(await raw(carol, [await op('claim', { id: '1', to: C, signature: utils.encodeBase64url(new Uint8Array(65)) })]), 'ok');
    assert.equal((await readGift({ provider, contract: G, id: 1n })).state, 'open');
  });

  await t.test('Bob claims to his own wallet; a second claim is refused', async () => {
    const before = await balance(KOIN, B);
    const heldBefore = await balance(KOIN, G);
    const aliceBefore = await balance(KOIN, A);
    const r = await claimGift({ ...base, signer: bob, link: linkOf(k1), to: B });
    assert.equal(r.gift.state, 'claimed');
    assert.equal(r.gift.claimedBy, B);
    assert.equal(r.gift.manaUsed, false);
    // Bob paid some Mana, never KOIN: his balance only grew
    assert.equal(await balance(KOIN, B) - before, 25n * E8);
    // Bob paid his own Mana, so the KOIN Alice added for it went back to her
    assert.equal(await balance(KOIN, A) - aliceBefore, MIN_MANA_KOIN);
    assert.equal(heldBefore - await balance(KOIN, G), 25n * E8 + MIN_MANA_KOIN);
    await assert.rejects(claimGift({ ...base, signer: carol, link: linkOf(k1), to: C }), /already claimed|Claimed/);
    assert.match(await raw(carol, [await op('claim', { id: '1', to: B, signature: await signClaim(k1.key, { chainId, contract: G, id: 1n, to: B }) })]), /already claimed/);
  });

  await t.test('anyone may send the claim (and pay its Mana), but the tokens go only to the wallet the key signed for', async () => {
    const k = newGiftKey();
    await createGift({ ...base, signer: alice, contract: G, key: k.key, form: { token: TKN, amount: '3', days: '1' } });
    const gift = await findGiftByKey({ provider, contract: G, address: k.address });
    const before = await balance(TKN, B);
    assert.equal(await raw(carol, [await op('claim', { id: String(gift.id), to: B, signature: await signClaim(k.key, { chainId, contract: G, id: gift.id, to: B }) })]), 'ok');
    assert.equal(await balance(TKN, B) - before, 3n * E8);
    assert.equal(await balance(TKN, C), 0n);
  });

  await t.test('take back: only the giver before it expires; then it can\'t be claimed', async () => {
    const k = newGiftKey();
    const r = await createGift({ ...base, signer: alice, contract: G, key: k.key, form: { token: TKN, amount: '10', days: '3' } });
    const id = r.gift.id;
    await assert.rejects(takeBackGift({ ...base, signer: carol, contract: G, id }), /Only the giver/);
    assert.match(await raw(carol, [await op('take_back', { id: String(id) })]), /not signed by the giver|authorized/);
    const before = await balance(TKN, A);
    const heldKoin = await balance(KOIN, G);
    const back = await takeBackGift({ ...base, signer: alice, contract: G, id });
    assert.equal(back.gift.state, 'returned');
    assert.equal(back.gift.manaUsed, false);
    assert.equal(await balance(TKN, A) - before, 10n * E8);
    assert.equal(heldKoin - await balance(KOIN, G), MIN_MANA_KOIN, 'the unused KOIN for Mana went back too');
    await assert.rejects(claimGift({ ...base, signer: bob, link: linkOf(k), to: B }), /Taken back/);
    assert.match(await raw(bob, [await op('claim', { id: String(id), to: B, signature: await signClaim(k.key, { chainId, contract: G, id, to: B }) })]), /already claimed or taken back/);
  });

  await t.test('after it expires: no claim, and anyone can send it back to the giver', async () => {
    const k = newGiftKey();
    // The expiry must still be ahead when the create lands in a block, even on a slow CI machine:
    // 30 seconds from the later of the chain's head time and the clock.
    const t0 = Math.max(await now(), Date.now());
    const args = await proven({ giver: A, token: TKN, amount: String(4n * E8), claim_key: k.address, expires: String(t0 + 30_000), note: '' }, k);
    assert.equal(await raw(alice, [await approve(A, TKN, args.amount), await op('create', args)]), 'ok');
    let gift = null;
    for (let i = 0; i < 10 && !gift; i += 1) {
      gift = await findGiftByKey({ provider, contract: G, address: k.address });
      if (!gift) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(gift, 'the gift is on the chain');
    while (await now() <= Number(gift.expires)) await new Promise((r) => setTimeout(r, 1000));
    assert.match(await raw(bob, [await op('claim', { id: String(gift.id), to: B, signature: await signClaim(k.key, { chainId, contract: G, id: gift.id, to: B }) })]), /has expired/);
    await assert.rejects(claimGift({ ...base, signer: bob, link: linkOf(k), to: B }), /Expired/);
    const before = await balance(TKN, A);
    const r = await takeBackGift({ ...base, signer: carol, contract: G, id: gift.id });
    assert.equal(r.gift.state, 'returned');
    assert.equal(await balance(TKN, A) - before, 4n * E8);
  });

  await t.test('the contract refuses bad gifts', async () => {
    const t0 = await now();
    const k = newGiftKey();
    const good = { giver: A, token: KOIN, amount: '100', claim_key: k.address, expires: String(t0 + 3_600_000), note: '' };
    for (const [change, why] of [
      [{ key_proof: '' }, /did not sign this gift/],
      [{ key_proof: utils.encodeBase64url(new Uint8Array(64)) }, /did not sign this gift/],
      [{ amount: '0' }, /more than 0/],
      [{ expires: String(t0 - 1) }, /in the future/],
      [{ expires: String(t0 + 367 * 24 * 3_600_000) }, /366 days/],
      [{ claim_key: A }, /new key/],
      [{ claim_key: G }, /new key/],
      [{ token: G }, /not a token/],
      [{ note: 'x'.repeat(101) }, /100 plain characters/],
      [{ note: 'café' }, /100 plain characters/],
      [{ giver: B }, /not signed by the giver|authorized/],
    ]) {
      // the proof is made for the gift as changed, so each line tests its own rule
      const args = { ...good, ...change };
      if (!('key_proof' in change)) Object.assign(args, await proven({ ...good, ...change, key_proof: undefined }, k));
      assert.match(await raw(alice, [await op('create', args)]), why, JSON.stringify(change));
    }
    assert.match(await raw(bob, [await op('claim', { id: '999', to: B, signature: '' })]), /no gift with that number/);
  });

  const deployTest = async (name, abi, flags = {}) => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildTestContract(name)), abi: JSON.stringify(abi), ...flags } };
    assert.equal(await raw(key, [upload]), 'ok');
    return key.getAddress();
  };

  await t.test('attack: a token that keeps a fee on transfers is refused', async () => {
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    const fee = new Contract({ id: FEE, abi: FEE_TOKEN_ABI, provider });
    assert.equal(await raw(alice, [(await fee.functions.mint({ to: A, value: String(100n * E8) }, { onlyOperation: true })).operation]), 'ok');
    const k = newGiftKey();
    const args = await proven({ giver: A, token: FEE, amount: String(10n * E8), claim_key: k.address, expires: String(await now() + 3_600_000), note: '' }, k);
    assert.match(await raw(alice, [await op('create', args)]), /did not deliver the full amount/);
  });

  await t.test('attack (AB-014): a contract that ignores a failed claim can\'t leave the gifts busy', async () => {
    const X = await deployTest('ignore-fail', IGNORE_FAIL_ABI);
    const k = newGiftKey();
    const made = await createGift({ ...base, signer: alice, contract: G, key: k.key, form: { token: KOIN, amount: '1', days: '1' } });
    const id = made.gift.id;
    // claims that can't be right: a bad recovery byte, random bytes, a signature for another wallet
    const bad = [new Uint8Array(65).fill(0xff), new Uint8Array(65).map((_, i) => (i * 37 + 11) & 0xff)];
    const forBob = await signClaim(k.key, { chainId, contract: G, id, to: B });
    for (const sig of [...bad.map((b) => utils.encodeBase64url(b)), forBob]) {
      const inner = (await op('claim', { id: String(id), to: C, signature: sig })).call_contract;
      const ignoring = (await new Contract({ id: X, abi: IGNORE_FAIL_ABI }).functions.call_ignore({ target: G, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
      const r = await raw(carol, [ignoring]);
      assert.ok(r === 'ok' || /revert|not signed|signature/i.test(r), r);
    }
    // the next transactions work: nothing was left busy
    assert.equal((await readGift({ provider, contract: G, id })).state, 'open');
    const got = await claimGift({ ...base, signer: bob, link: linkOf(k), to: B });
    assert.equal(got.gift.state, 'claimed');
  });

  await t.test('attack (AB-015): junk gifts claimed to a gift key\'s address or to the giver can\'t hide a gift', async () => {
    const k = newGiftKey();
    const made = await createGift({ ...base, signer: alice, contract: G, key: k.key, form: { token: KOIN, amount: '1', days: '1' } });
    // Carol makes 6 tiny gifts and claims them to the real gift key's address, and 60 more to Alice.
    const junkTo = async (to, count) => {
      for (let j = 0; j < count; j += 1) {
        const jk = newGiftKey();
        const g = await createGift({ ...base, signer: carol, contract: G, key: jk.key, form: { token: KOIN, amount: '0.00000001', days: '1' } });
        await claimGift({ ...base, signer: carol, link: linkOf(jk), to });
        assert.equal((await readGift({ provider, contract: G, id: g.gift.id })).claimedBy, to);
      }
    };
    await junkTo(k.address, 6);
    const found = await findGiftByKey({ provider, contract: G, address: k.address });
    assert.equal(found?.id, made.gift.id, 'the link still finds its gift');
    assert.equal(await findGiftByKey({ provider, contract: G, address: newGiftKey().address }), null, 'a key with no gift finds nothing');
    await junkTo(A, 55);
    const mine = await listGiverGifts({ provider, contract: G, giver: A });
    assert.ok(mine.gifts.some((g) => g.id === made.gift.id), 'the giver still sees the gift');
    assert.ok(mine.gifts.every((g) => g.giver === A));
    const got = await claimGift({ ...base, signer: bob, link: linkOf(k), to: B });
    assert.equal(got.gift.state, 'claimed');
  });

  await t.test('attack: a contract the giver called for something else can\'t make or take back gifts for them', async () => {
    const R = await deployTest('relay', RELAY_ABI);
    const relayed = async (fn, args) => {
      const inner = (await gifts().functions[fn](args, { onlyOperation: true })).operation.call_contract;
      return (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: G, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
    };
    const k = newGiftKey();
    const args = await proven({ giver: A, token: KOIN, amount: String(E8), claim_key: k.address, expires: String(await now() + 3_600_000), note: '' }, k);
    assert.match(await raw(alice, [await relayed('create', args)]), /must call this directly/);
    const r = await createGift({ ...base, signer: alice, contract: G, key: newGiftKey().key, form: { token: KOIN, amount: '1', days: '1' } });
    assert.match(await raw(alice, [await relayed('take_back', { id: String(r.gift.id) })]), /must call this directly/);
    assert.equal((await readGift({ provider, contract: G, id: r.gift.id })).state, 'open');
  });

  await t.test('the deploy key can\'t move the gifts\' tokens or change the code', async () => {
    const held = await balance(KOIN, G);
    assert.ok(held > 0n);
    const k = new Contract({ id: KOIN, abi: utils.tokenAbi, provider, signer: deployer });
    const move = (await k.functions.transfer({ from: G, to: deployer.getAddress(), value: String(held) }, { onlyOperation: true })).operation;
    assert.notEqual(await raw(deployer, [move]), 'ok');
    const [upload] = await buildDeployOperations(G, bytecode, KOIN);
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.equal(await balance(KOIN, G), held);
  });

  // A transaction the gift contract would pay for, built by hand (so every rule can be broken one at a time).
  const paidClaim = async ({ key, id, to, signature, payee = key.address, signers = [key], nonce = 1, rcLimit = MAX_RC, extraOps = [], ops = null, pad = false }) => {
    const sig = signature ?? await signClaim(key.key, { chainId, contract: G, id, to });
    const claimOp = await op('claim', { id: String(id), to, signature: sig });
    // pad: an unknown field (15, varint 1) appended to the claim's arguments
    if (pad) claimOp.call_contract.args = utils.encodeBase64url(new Uint8Array([...utils.decodeBase64url(claimOp.call_contract.args), 0x78, 0x01]));
    // a koinos value_type with uint64_value (field 5), as koilib writes it
    const nonceBytes = utils.encodeBase64url(new Uint8Array([40, nonce]));
    const hex = (k) => Buffer.from(k.key).toString('hex');
    const tx = new Transaction({ signer: new Signer({ privateKey: hex(signers[0]), provider, chainId }), provider, options: { chainId, payer: G, payee, nonce: nonceBytes, rcLimit: String(rcLimit) } });
    for (const o of ops ?? [claimOp, ...extraOps]) await tx.pushOperation(o);
    await tx.prepare();
    for (const s of signers) await new Signer({ privateKey: hex(s), provider, chainId }).signTransaction(tx.transaction);
    try {
      const r = await provider.sendTransaction(tx.transaction, true);
      if (r?.receipt?.reverted) return `reverted: ${(r.receipt.logs ?? []).join('; ')}`;
      await provider.wait(tx.transaction.id, 'byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const giftWith = async (form, signer = alice) => {
    const k = newGiftKey();
    const r = await createGift({ ...base, signer, contract: G, key: k.key, form: { days: '1', ...form } });
    return { k, gift: r.gift };
  };

  await t.test('a brand-new wallet with NO KOIN claims a gift with just the link: the gift pays the Mana', async () => {
    const newbie = newGiftKey().address; // an address that has never had anything
    assert.equal(await balance(KOIN, newbie), 0n);
    for (const [token, amount] of [[TKN, '5'], [KOIN, '7']]) {
      const { k, gift } = await giftWith({ token, amount });
      const heldKoin = await balance(KOIN, G);
      const aliceKoin = await balance(KOIN, A);
      const before = await balance(token, newbie);
      const r = await claimGiftFree({ ...base, link: linkOf(k), to: newbie });
      t.diagnostic(`free claim of ${token === KOIN ? 'KOIN' : 'TKN'} used ${r.rcUsed} Mana (limit ${freeClaimRcLimit(gift.manaKoin)}, floor ${MIN_RC})`);
      assert.ok(r.rcUsed > 0n && r.rcUsed < MIN_RC, `a claim needs well under the floor: ${r.rcUsed}`);
      assert.equal(r.gift.state, 'claimed');
      assert.equal(r.gift.claimedBy, newbie);
      assert.equal(r.gift.manaUsed, true);
      assert.equal(await balance(token, newbie) - before, BigInt(amount) * E8);
      // the KOIN Alice added stays in the contract, as Mana; only the gift left
      assert.equal(heldKoin - await balance(KOIN, G), token === KOIN ? 7n * E8 : 0n);
      assert.equal(await balance(KOIN, A), aliceKoin);
      // one paid try per gift
      await assert.rejects(claimGiftFree({ ...base, link: linkOf(k), to: newbie }), /Claimed/);
    }
    assert.equal(await balance(KOIN, newbie), 7n * E8, 'the newbie got only the KOIN gift, and signed and paid nothing');
  });

  await t.test('the gift contract pays for nothing but one good claim of a gift with KOIN for Mana', async () => {
    const someone = newGiftKey().address;
    const held = async () => [await balance(KOIN, G), (await provider.getAccountRc(G))];
    const { k, gift } = await giftWith({ token: TKN, amount: '2' });
    const id = gift.id;
    const before = await held();
    const refused = async (what, opts) => {
      const res = await paidClaim({ key: k, id, to: someone, ...opts });
      assert.notEqual(res, 'ok', what);
      assert.equal((await readGift({ provider, contract: G, id })).state, 'open', what);
    };
    const stranger = newGiftKey();
    await refused('signed by another key as payee', { payee: stranger.address, signers: [stranger] });
    await refused('two signatures', { signers: [k, stranger] });
    await refused('Mana limit under the floor', { rcLimit: MIN_RC - 1n });
    await refused('Mana limit over the cap', { rcLimit: MAX_RC + 1n });
    await refused('a nonce other than the key\'s first', { nonce: 2 });
    await refused('a claim signed for another wallet (it would fail at the contract\'s cost)', { signature: await signClaim(k.key, { chainId, contract: G, id, to: B }) });
    await refused('padded claim arguments', { pad: true });
    const steal = (await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: G, to: someone, value: '1' }, { onlyOperation: true })).operation;
    await refused('an extra operation (a KOIN transfer out of the contract)', { extraOps: [steal] });
    await refused('a take-back paid by the contract', { ops: [await op('take_back', { id: String(id) })] });
    await refused('a KOIN transfer alone, paid by the contract', { ops: [steal] });
    // a gift the giver added no KOIN for: the contract pays nothing
    const { k: k0, gift: g0 } = await giftWith({ token: TKN, amount: '1', payMana: false });
    assert.equal(g0.manaKoin, 0n);
    assert.notEqual(await paidClaim({ key: k0, id: g0.id, to: someone }), 'ok');
    await assert.rejects(claimGiftFree({ ...base, link: linkOf(k0), to: someone }), /no KOIN for its Mana/);
    // a Mana limit above the KOIN the giver added is refused (0.2 KOIN added, limit 0.2 KOIN + 1)
    assert.notEqual(await paidClaim({ key: k, id, to: someone, rcLimit: MIN_MANA_KOIN + 1n }), 'ok');
    const after = await held();
    assert.equal(after[0], before[0], 'no KOIN moved');
    // finally the good claim still works
    assert.equal(await paidClaim({ key: k, id, to: someone, rcLimit: MIN_MANA_KOIN }), 'ok');
    assert.equal((await readGift({ provider, contract: G, id })).manaUsed, true);
    // and the same key can't get a second paid transaction, for any gift
    assert.notEqual(await paidClaim({ key: k, id, to: someone, nonce: 2 }), 'ok');
  });

  await t.test('audit 2026-12-19: a stranger can\'t use up the free claim by naming the gift key as payee without its signature', async () => {
    const { k, gift } = await giftWith({ token: TKN, amount: '1' });
    const payer = newGiftKey();
    await chain.fund(payer.address, { koin: '10', token: '0' });
    const payerSigner = new Signer({ privateKey: Buffer.from(payer.key).toString('hex'), provider, chainId });
    const move = (await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: payer.address, to: A, value: '1' }, { onlyOperation: true })).operation;
    const tx = new Transaction({ signer: payerSigner, provider, options: { chainId, payer: payer.address, payee: k.address, nonce: utils.encodeBase64url(new Uint8Array([40, 1])), rcLimit: '100000000' } });
    await tx.pushOperation(move);
    await tx.prepare();
    await payerSigner.signTransaction(tx.transaction);
    let res = 'ok';
    try {
      const r = await provider.sendTransaction(tx.transaction, true);
      if (r?.receipt?.reverted) res = 'reverted';
      else await provider.wait(tx.transaction.id, 'byBlock', 60_000);
    } catch (e) {
      res = String(e.message);
    }
    assert.notEqual(res, 'ok', 'the chain must ask the payee (the gift key) to sign');
    assert.equal(Number(await provider.getNonce(k.address)), 0, 'the gift key\'s nonce is untouched');
    assert.equal((await freeClaimReady({ provider, contract: G, gift })).ok, true, 'the free claim is still there');
  });

  await t.test('a paid try that fails keeps the KOIN for Mana; the gift can still be claimed or taken back the normal way', async () => {
    const { k, gift } = await giftWith({ token: TKN, amount: '1' });
    // the gift key spends its first nonce on something else the contract won't pay for... it has no KOIN, so fund it
    // a little and let it send a plain transfer itself: the paid try is then gone for good
    await chain.fund(k.address, { koin: '10', token: '0' });
    const keySigner = new Signer({ privateKey: Buffer.from(k.key).toString('hex'), provider, chainId });
    const move = (await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: k.address, to: A, value: '1' }, { onlyOperation: true })).operation;
    assert.equal(await raw(keySigner, [move]), 'ok');
    await assert.rejects(claimGiftFree({ ...base, link: linkOf(k), to: B }), /already tried/);
    assert.notEqual(await paidClaim({ key: k, id: gift.id, to: B, nonce: 2 }), 'ok');
    // take back: the KOIN for Mana stays in the contract (its key has sent a transaction)
    const heldKoin = await balance(KOIN, G);
    const r = await takeBackGift({ ...base, signer: alice, contract: G, id: gift.id });
    assert.equal(r.gift.manaUsed, true);
    assert.equal(await balance(KOIN, G), heldKoin);
  });

  await t.test('a free claim the token refuses is never sent: nothing is spent and the free try stays for later', async () => {
    const FRZ = await deployTest('freeze-token', FREEZE_TOKEN_ABI);
    const frz = new Contract({ id: FRZ, abi: FREEZE_TOKEN_ABI, provider });
    const frzOp = async (fn, args) => (await frz.functions[fn](args, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [await frzOp('mint', { to: A, value: String(10n * E8) })]), 'ok');
    const k = newGiftKey();
    const args = await proven({ giver: A, token: FRZ, amount: String(3n * E8), claim_key: k.address, expires: String(await now() + 3_600_000), note: '' }, k);
    args.mana_koin = String(MIN_MANA_KOIN);
    assert.equal(await raw(alice, [await op('create', args)]), 'ok'); // the test token has no approve: the giver's signature is enough
    const gift = await findGiftByKey({ provider, contract: G, address: k.address });
    assert.equal(gift.manaKoin, MIN_MANA_KOIN);
    assert.equal(await raw(alice, [await frzOp('set_frozen', { value: true })]), 'ok');
    const to = newGiftKey().address;
    const heldKoin = await balance(KOIN, G);
    const rc = BigInt(await provider.getAccountRc(G));
    await assert.rejects(claimGiftFree({ ...base, link: linkOf(k), to }), /refused \(transfers are frozen\).*Nothing was sent/);
    await new Promise((r) => setTimeout(r, 6000)); // a few blocks
    assert.equal(BigInt(await provider.getNonce(k.address).catch(() => 0)), 0n, 'the node never took the claim');
    assert.equal((await readGift({ provider, contract: G, id: gift.id })).state, 'open');
    assert.equal(await balance(KOIN, G), heldKoin);
    assert.ok(BigInt(await provider.getAccountRc(G)) >= rc, 'the contract paid no Mana');
    // once the token works again, the same link claims for free
    assert.equal(await raw(alice, [await frzOp('set_frozen', { value: false })]), 'ok');
    const r = await claimGiftFree({ ...base, link: linkOf(k), to });
    assert.equal(r.gift.state, 'claimed');
    assert.equal(r.gift.manaUsed, true);
    assert.equal(await balance(FRZ, to), 3n * E8);
  });

  await t.test('a node that loses its answer: pressing claim again pays the gift out once and costs nobody anything', async () => {
    // the node takes every send, but the page only sees a timeout
    const deaf = Object.create(provider);
    deaf.sendTransaction = async (tx, broadcast = true) => { const r = await provider.sendTransaction(tx, broadcast); if (broadcast) throw new Error('request timed out'); return r; };
    const notConfirmed = (e) => e.unconfirmed === true && /^It was sent \(transaction 0x/.test(e.message);
    for (const wait of [0, 8000]) { // pressed again at once, and after the first claim's block
      const { k, gift } = await giftWith({ token: TKN, amount: '3' });
      const [to, other] = [newGiftKey().address, newGiftKey().address];
      const held = await balance(KOIN, G);
      const heldTkn = await balance(TKN, G);
      const [aliceKoin, aliceTkn] = [await balance(KOIN, A), await balance(TKN, A)];
      await assert.rejects(claimGiftFree({ ...base, provider: deaf, link: linkOf(k), to }), notConfirmed);
      await new Promise((r) => setTimeout(r, wait));
      for (const again of [to, other]) {
        const second = await claimGiftFree({ ...base, link: linkOf(k), to: again }).then(() => 'ok', (e) => String(e.message));
        t.diagnostic(`second press after ${wait} ms, ${again === to ? 'same' : 'another'} wallet: ${second}`);
        assert.notEqual(second, 'ok');
      }
      await new Promise((r) => setTimeout(r, 8000));
      const g = await readGift({ provider, contract: G, id: gift.id });
      assert.equal(g.state, 'claimed');
      assert.equal(g.claimedBy, to, 'the wallet of the first press');
      assert.equal(await balance(TKN, to), 3n * E8);
      assert.equal(await balance(TKN, other), 0n);
      assert.equal(heldTkn - await balance(TKN, G), 3n * E8, 'only this gift left the contract');
      assert.equal(await balance(KOIN, G), held, 'only the KOIN the giver added for Mana stays, as always');
      assert.deepEqual([await balance(KOIN, A), await balance(TKN, A)], [aliceKoin, aliceTkn], 'the giver lost nothing');
    }
    // the same with the claimer's own wallet
    const { k, gift } = await giftWith({ token: TKN, amount: '2' });
    const before = await balance(TKN, B);
    await assert.rejects(claimGift({ ...base, provider: deaf, signer: bob, link: linkOf(k), to: B }), notConfirmed);
    const second = await claimGift({ ...base, signer: bob, link: linkOf(k), to: B }).then(() => 'ok', (e) => String(e.message));
    t.diagnostic(`second press with a wallet: ${second}`);
    assert.notEqual(second, 'ok');
    await new Promise((r) => setTimeout(r, 8000));
    assert.equal((await readGift({ provider, contract: G, id: gift.id })).state, 'claimed');
    assert.equal(await balance(TKN, B) - before, 2n * E8);
  });

  await t.test('a claim to an address with a typo, and more KOIN for Mana than one claim can use, are refused', async () => {
    const { k, gift } = await giftWith({ token: TKN, amount: '1' });
    // change one byte of a real address: still 25 bytes, but the checksum no longer matches
    const bytes = utils.decodeBase58(B);
    bytes[5] ^= 1;
    const typo = utils.encodeBase58(bytes);
    await assert.rejects(claimGiftFree({ ...base, link: linkOf(k), to: typo }), /typo/);
    await assert.rejects(claimGift({ ...base, signer: bob, link: linkOf(k), to: typo }), /typo/);
    // koilib refuses to encode such an address, so the claim is encoded by hand (the contract checks the address
    // before the signature, so any 65 bytes do)
    const varint = (n) => { const out = []; let v = BigInt(n); do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v); return out; };
    const claimArgs = Uint8Array.from([0x08, ...varint(gift.id), 0x12, 25, ...bytes, 0x1a, 65, ...new Array(65).fill(1)]);
    const rawClaim = { call_contract: { contract_id: G, entry_point: 0xdd1b3c31, args: utils.encodeBase64url(claimArgs) } };
    assert.match(await raw(bob, [rawClaim]), /check it for typos/);
    assert.equal((await readGift({ provider, contract: G, id: gift.id })).state, 'open');
    const k2 = newGiftKey();
    const args = await proven({ giver: A, token: KOIN, amount: String(E8), claim_key: k2.address, expires: String(await now() + 3_600_000), note: '' }, k2);
    args.mana_koin = String(MAX_RC + 1n);
    assert.match(await raw(alice, [await op('create', args)]), /0\.2 to 0\.5 KOIN/);
    args.mana_koin = String(MIN_MANA_KOIN - 1n);
    assert.match(await raw(alice, [await op('create', args)]), /0\.2 to 0\.5 KOIN/);
  });

  await t.test('a gift sent straight to a wallet arrives with its note: nothing to claim, the friend needs nothing', async () => {
    const friend = newGiftKey().address; // a brand-new address with no KOIN
    const steps = [];
    const r = await sendGift({ provider, signer: alice, from: A, to: friend, token: TKN, raw: 4n * E8, note: 'Happy\nbirthday', network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(r.arrived, 4n * E8);
    assert.equal(r.memo, 'gift:Happy birthday');
    assert.equal(await balance(TKN, friend), 4n * E8);
    assert.equal(await balance(KOIN, friend), 0n, 'the friend paid nothing');
    // refused before anything is signed
    await assert.rejects(sendGift({ provider, signer: alice, from: A, to: A, token: TKN, raw: 1n, network: 'test' }), /own wallet/);
    await assert.rejects(sendGift({ provider, signer: bob, from: A, to: friend, token: TKN, raw: 1n, network: 'test' }), /not the wallet that gives/);
    await assert.rejects(sendGift({ provider, signer: alice, from: A, to: friend, token: TKN, raw: 1n, network: 'mainnet' }), /not Koinos mainnet/);
    // a wallet that changes the transaction while signing is caught, and nothing is sent
    // the wallet behaves for the free test run and changes the real one
    const tamper = (change) => {
      let calls = 0;
      return { getAddress: () => A, async signTransaction(tx) { calls += 1; const signed = await alice.signTransaction(tx); if (calls === 2) change(signed); return signed; } };
    };
    for (const [why, change, re] of [
      ['Mana limit', (tx) => { tx.header.rc_limit = String(BigInt(tx.header.rc_limit) + 1n); }, /rc_limit|changed/],
      ['receiver', async (tx) => { tx.operations[0].call_contract.args = utils.encodeBase64url(new Uint8Array(3)); }, /not the payment|cannot be read|changed/],
    ]) {
      const before = await balance(TKN, friend);
      await assert.rejects(sendGift({ provider, signer: tamper(change), from: A, to: friend, token: TKN, raw: 1n, note: 'x', network: 'test' }), re, why);
      assert.equal(await balance(TKN, friend), before, why);
    }
    // the friend's side: the gift and its note, read from their history (which can lag a block or two)
    let got;
    for (let i = 0; i < 90; i += 1) {
      got = await giftsReceived(nodeUrl, friend);
      if (got.gifts.length) break;
      await new Promise((res) => setTimeout(res, 1000));
    }
    assert.deepEqual(got.gifts.map((g) => [g.from, g.token, g.arrived, g.note, g.txId]), [[A, TKN, 4n * E8, 'Happy birthday', r.transactionId]]);
    assert.equal(got.complete, true);
  });

  await t.test('stress: seeded random gifts, claims and take-backs; the contract always holds every open gift', async () => {
    const seed = stressSeed();
    t.diagnostic(`stress seed ${seed} (replay: STRESS_SEED=${seed} npm run test:gift-links)`);
    const rng = makeRng(seed);
    const steps = Number(process.env.STRESS_STEPS ?? 30);
    const people = [alice, bob, carol];
    for (const p of [B, C]) await chain.fund(p, { koin: '0', token: '100' });
    const open = new Map(); // id -> { token, amount, giver, key }
    const held = async () => ({ [KOIN]: await balance(KOIN, G), [TKN]: await balance(TKN, G) });
    const start = await held();
    const model = { ...start };
    for (const g of (await gifts().functions.get_gifts({ start: '0', limit: 50, descending: true })).result?.gifts ?? []) {
      if (g.state !== 1 || ![KOIN, TKN].includes(g.token)) continue;
      // a gift whose key already sent a transaction keeps its KOIN for Mana when taken back
      const tried = BigInt(await provider.getNonce(g.claim_key).catch(() => 0)) > 0n;
      open.set(BigInt(g.id), { token: g.token, amount: BigInt(g.amount), mana: tried ? 0n : BigInt(g.mana_koin ?? 0), giver: g.giver, key: null });
    }
    for (let step = 0; step < steps; step += 1) {
      const who = rng.pick(people);
      const me = who.getAddress();
      const action = open.size === 0 ? 'give' : rng.pick(['give', 'give', 'claim', 'claim', 'take_back', 'stranger']);
      const ctx = `seed ${seed} step ${step} ${action}`;
      if (action === 'give') {
        const token = rng.pick([KOIN, TKN]);
        const have = await balance(token, me);
        const amount = rng.edgeAmount(have / 4n);
        const k = newGiftKey();
        // half the gifts are free to claim: the giver adds KOIN for the claim's Mana
        const mana = rng.int(0, 1) === 0 ? MIN_MANA_KOIN : 0n;
        const args = await proven({ giver: me, token, amount: String(amount), claim_key: k.address, expires: String(await now() + 3_600_000), note: `s${step}` }, k);
        args.mana_koin = String(mana);
        const ops = token === TKN ? [await approve(me, token, amount), await op('create', args)] : [await op('create', args)];
        const res = await raw(who, ops);
        // KOIN also pays the Mana, so the whole balance can't be given
        const ok = amount > 0n && amount <= (token === KOIN ? have - E8 - mana : have) && await balance(KOIN, me) > mana + E8;
        if (res === 'ok') {
          assert.ok(amount > 0n && amount <= have, `${ctx}: accepted ${amount} of ${have}`);
          const g = await findGiftByKey({ provider, contract: G, address: k.address });
          assert.equal(g.manaKoin, mana, ctx);
          open.set(g.id, { token, amount, mana, giver: me, key: k });
          model[token] += amount;
          model[KOIN] += mana;
        } else {
          assert.ok(!ok || token === KOIN, `${ctx}: refused ${amount} of ${have}: ${res}`);
        }
      } else if (action === 'claim' || action === 'take_back' || action === 'stranger') {
        const [id, g] = rng.pick([...open.entries()]);
        if (action === 'claim' && g.key && g.mana > 0n && rng.int(0, 1) === 0) {
          // a free claim to a brand-new address: the gift pays the Mana and its KOIN for Mana stays in the contract
          const to = newGiftKey().address;
          const r = await claimGiftFree({ ...base, link: linkOf(g.key), to });
          assert.equal(r.gift.manaUsed, true, ctx);
          assert.equal(await balance(g.token, to), g.amount, ctx);
          open.delete(id);
          model[g.token] -= g.amount;
        } else if (action === 'claim' && g.key) {
          const to = rng.pick([A, B, C]);
          const before = await balance(g.token, to);
          assert.equal(await raw(who, [await op('claim', { id: String(id), to, signature: await signClaim(g.key.key, { chainId, contract: G, id, to }) })]), 'ok', ctx);
          // a giver claiming their own KOIN gift also gets the KOIN for Mana back in the same transaction
          assert.equal(await balance(g.token, to) - before, g.amount + (g.token === KOIN && to === g.giver ? g.mana : 0n), ctx);
          open.delete(id);
          model[g.token] -= g.amount;
          model[KOIN] -= g.mana; // claimed with the claimer's own Mana: the KOIN for Mana goes back to the giver
        } else if (action === 'take_back' && me === g.giver) {
          assert.equal(await raw(who, [await op('take_back', { id: String(id) })]), 'ok', ctx);
          open.delete(id);
          model[g.token] -= g.amount;
          model[KOIN] -= g.mana;
        } else if (me !== g.giver) {
          // a stranger: neither take back nor a claim with a made-up key works
          assert.notEqual(await raw(who, [await op('take_back', { id: String(id) })]), 'ok', ctx);
          const fake = newGiftKey();
          assert.notEqual(await raw(who, [await op('claim', { id: String(id), to: me, signature: await signClaim(fake.key, { chainId, contract: G, id, to: me }) })]), 'ok', ctx);
        }
      }
      const now2 = await held();
      assert.deepEqual(now2, model, ctx);
    }
  });

  await t.test('the web page, in a real browser', async (tt) => {
    await chain.advanceBlocks(61); // frees Mana the mempool held for earlier transactions
    await pageTests(tt, { chain, nodeUrl, G, KOIN, alice, bob });
  });
});
