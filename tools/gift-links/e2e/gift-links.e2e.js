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
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  GIFTS_ABI, TEMPLATE_SHA256, buildDeployOperations, claimGift, createGift, deployGifts, findGiftByKey,
  giftLink, newGiftKey, readGift, readGiftContract, readGiftLink, signClaim, signCreate, takeBackGift,
} from '../src/gifts.js';
import { pageTests } from './page.js';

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
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode: changed }), /not a build published/);
    const d = await deployGifts({ ...base, signer: deployer, bytecode });
    assert.equal(d.contract, G);
    const c = await readGiftContract({ nodeUrl, provider, address: G });
    assert.equal(c.ok, true, c.reason);
    assert.equal(c.info.template, 'koinos-tools-gifts/1');
    await assert.rejects(deployGifts({ ...base, signer: deployer, bytecode }), /already has a contract/);
  });

  await t.test('a gift contract uploaded the unsafe way is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload] = buildDeployOperations(other.getAddress(), bytecode);
    upload.upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(other, [upload]), 'ok');
    assert.match((await readGiftContract({ nodeUrl, provider, address: other.getAddress() })).reason, /not set up the safe way/);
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
    assert.ok(before - await balance(KOIN, A) >= 25n * E8);
    assert.equal(await balance(KOIN, G) - heldBefore, 25n * E8);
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
    const r = await claimGift({ ...base, signer: bob, link: linkOf(k1), to: B });
    assert.equal(r.gift.state, 'claimed');
    assert.equal(r.gift.claimedBy, B);
    // Bob paid some Mana, never KOIN: his balance only grew
    assert.equal(await balance(KOIN, B) - before, 25n * E8);
    assert.equal(heldBefore - await balance(KOIN, G), 25n * E8);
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
    const back = await takeBackGift({ ...base, signer: alice, contract: G, id });
    assert.equal(back.gift.state, 'returned');
    assert.equal(await balance(TKN, A) - before, 10n * E8);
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
    const [upload] = buildDeployOperations(G, bytecode);
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.equal(await balance(KOIN, G), held);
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
      if (g.state === 1) open.set(BigInt(g.id), { token: g.token, amount: BigInt(g.amount), giver: g.giver, key: null });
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
        const args = await proven({ giver: me, token, amount: String(amount), claim_key: k.address, expires: String(await now() + 3_600_000), note: `s${step}` }, k);
        const ops = token === TKN ? [await approve(me, token, amount), await op('create', args)] : [await op('create', args)];
        const res = await raw(who, ops);
        // KOIN also pays the Mana, so the whole balance can't be given
        const ok = amount > 0n && amount <= (token === KOIN ? have - E8 : have);
        if (res === 'ok') {
          assert.ok(amount > 0n && amount <= have, `${ctx}: accepted ${amount} of ${have}`);
          const g = await findGiftByKey({ provider, contract: G, address: k.address });
          open.set(g.id, { token, amount, giver: me, key: k });
          model[token] += amount;
        } else {
          assert.ok(!ok || token === KOIN, `${ctx}: refused ${amount} of ${have}: ${res}`);
        }
      } else if (action === 'claim' || action === 'take_back' || action === 'stranger') {
        const [id, g] = rng.pick([...open.entries()]);
        if (action === 'claim' && g.key) {
          const to = rng.pick([A, B, C]);
          const before = await balance(g.token, to);
          assert.equal(await raw(who, [await op('claim', { id: String(id), to, signature: await signClaim(g.key.key, { chainId, contract: G, id, to }) })]), 'ok', ctx);
          assert.equal(await balance(g.token, to) - before, g.amount, ctx);
          open.delete(id);
          model[g.token] -= g.amount;
        } else if (action === 'take_back' && me === g.giver) {
          assert.equal(await raw(who, [await op('take_back', { id: String(id) })]), 'ok', ctx);
          open.delete(id);
          model[g.token] -= g.amount;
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
