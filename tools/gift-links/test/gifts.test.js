// The gift link, the gift key and the claim signature, plus the plain-words helpers. No chain needed.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Signer, utils } from 'koilib';
import {
  CREATE_DOMAIN, DOMAIN, MAINNET_CHAIN_ID, SITE_URL, claimDigest, createDigest, signCreate, describeGift, giftKeyAddress, giftLink, newGiftKey, readCreateForm, readGiftLink, signClaim, MAX_RC, MIN_MANA_KOIN, freeClaimRcLimit } from '../src/gifts.js';

const CONTRACT = '1JZqj7dDrK5LzvdJgufYBJNUFo88xBoWC8';
const TO = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const TOKEN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const E8 = 100000000n;

test('a gift key is 32 random bytes in the secp256k1 range; its address comes from it', () => {
  const k = newGiftKey();
  assert.equal(k.key.length, 32);
  assert.equal(k.address, giftKeyAddress(k.key));
  assert.notDeepEqual(newGiftKey().key, k.key);
  // 0 and n or more are not keys: tried again
  let calls = 0;
  const again = newGiftKey((n) => (calls++ === 0 ? new Uint8Array(n) : new Uint8Array(n).fill(1)));
  assert.equal(calls, 2);
  assert.equal(again.key[0], 1);
  assert.throws(() => newGiftKey((n) => new Uint8Array(n).fill(0xff)), /Could not make a gift key/);
});

test('the link holds the contract and key only after the #, and reads back; damaged links are refused', () => {
  const k = newGiftKey();
  const link = giftLink({ contract: CONTRACT, key: k.key });
  const url = new URL(link);
  assert.equal(`${url.origin}${url.pathname}`, SITE_URL);
  assert.equal(url.search, '', 'nothing a server would see');
  const back = readGiftLink(url.hash);
  assert.equal(back.contract, CONTRACT);
  assert.deepEqual(back.key, k.key);
  assert.equal(back.address, k.address);
  assert.equal(back.network, 'mainnet');
  assert.equal(readGiftLink(new URL(giftLink({ contract: CONTRACT, key: k.key, network: 'local' })).hash).network, 'local');
  assert.equal(readGiftLink(''), null);
  assert.equal(readGiftLink('#other=1'), null);
  const key58 = utils.encodeBase58(k.key);
  for (const bad of [`#gift=${CONTRACT}`, `#gift=${CONTRACT}.0OIl`, `#gift=nope.${key58}`, `#gift=${CONTRACT}.${key58}.x`,
    `#gift=${CONTRACT}.${utils.encodeBase58(new Uint8Array(31).fill(1))}`, `#gift=${CONTRACT}.${'z'.repeat(60)}`,
    `#gift=${CONTRACT}.${utils.encodeBase58(new Uint8Array(32).fill(0xff))}`]) {
    assert.throws(() => readGiftLink(bad), /damaged/, bad);
  }
  assert.throws(() => readGiftLink(`#gift=${CONTRACT}.${key58}&gift=${CONTRACT}.${key58}`), /two gifts/);
  assert.throws(() => giftLink({ contract: 'x', key: k.key }), /not a gift contract/);
  assert.throws(() => giftLink({ contract: CONTRACT, key: new Uint8Array(3) }), /not a gift key/);
});

test('the claim digest is sha256(domain, chain id, contract, id as 8 bytes big endian, wallet), as the contract builds it', async () => {
  const digest = await claimDigest({ chainId: MAINNET_CHAIN_ID, contract: CONTRACT, id: 258n, to: TO });
  const want = createHash('sha256').update(Buffer.concat([
    Buffer.from(DOMAIN), Buffer.from(utils.decodeBase64url(MAINNET_CHAIN_ID)), Buffer.from(utils.decodeBase58(CONTRACT)),
    Buffer.from([0, 0, 0, 0, 0, 0, 1, 2]), Buffer.from(utils.decodeBase58(TO)),
  ])).digest();
  assert.deepEqual(Buffer.from(digest), want);
  // every part changes it
  for (const change of [{ id: 259n }, { to: CONTRACT }, { contract: TO }, { chainId: utils.encodeBase64url(new Uint8Array(34)) }]) {
    assert.notDeepEqual(await claimDigest({ chainId: MAINNET_CHAIN_ID, contract: CONTRACT, id: 258n, to: TO, ...change }), digest);
  }
});

test('the claim is signed by the gift key, over exactly that gift and wallet', async () => {
  const k = newGiftKey();
  const what = { chainId: MAINNET_CHAIN_ID, contract: CONTRACT, id: 7n, to: TO };
  const sig = utils.decodeBase64url(await signClaim(k.key, what));
  assert.equal(sig.length, 65);
  assert.equal(Signer.recoverAddress(await claimDigest(what), sig), k.address);
  assert.notEqual(Signer.recoverAddress(await claimDigest({ ...what, to: CONTRACT }), sig), k.address);
});

test('the giver\'s form: plain problems, amounts in base units, expiry from chain time', () => {
  const meta = { symbol: 'KOIN', decimals: 8 };
  const now = 1_700_000_000_000;
  const k = newGiftKey();
  const { args, problems } = readCreateForm({ giver: TO, token: TOKEN, amount: '2.5', days: '30', note: 'Happy birthday' }, meta, k.address, now);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, { giver: TO, token: TOKEN, amount: String(250_000_000n), claim_key: k.address, expires: String(now + 30 * 86_400_000), note: 'Happy birthday', key_proof: '', mana_koin: '20000000' });
  // free to claim is the default (the giver adds 0.2 KOIN for the claim's Mana); off: 0
  assert.equal(readCreateForm({ giver: TO, token: TOKEN, amount: '1', days: '1', payMana: false }, meta, k.address, now).args.mana_koin, '0');
  assert.equal(freeClaimRcLimit(0n), 0n);
  assert.equal(freeClaimRcLimit(MIN_MANA_KOIN - 1n), 0n);
  assert.equal(freeClaimRcLimit(MIN_MANA_KOIN), MIN_MANA_KOIN);
  assert.equal(freeClaimRcLimit(10n ** 9n), MAX_RC);
  const bad = readCreateForm({ giver: '', token: TOKEN, amount: '0', days: '400', note: 'café' }, meta, '', now).problems.join(' ');
  for (const want of [/connect Kondor/, /must be more than 0/, /1 to 365/, /plain characters/, /gift key is missing/]) assert.match(bad, want);
  assert.match(readCreateForm({ giver: TO, token: TOKEN, amount: '1', days: '1' }, undefined, k.address, now).problems.join(' '), /could not be read/);
});

test('a gift in plain words: who can claim or take it back, and when', () => {
  const meta = { symbol: 'KOIN', decimals: 8 };
  const g = { id: 3n, giver: TO, token: TOKEN, amount: 25n * E8, claimKey: CONTRACT, expires: 2_000_000, note: 'hi ‮', state: 'open', claimedBy: '' };
  let w = describeGift(g, meta, 1_000_000, '');
  assert.equal(w.what, '25 KOIN');
  assert.deepEqual([w.canClaim, w.canTakeBack], [true, true]);
  assert.match(w.lines[1], /^Note: "hi \?"$/, 'odd characters shown as ?');
  w = describeGift(g, meta, 1_000_000, CONTRACT);
  assert.deepEqual([w.canClaim, w.canTakeBack], [true, false], 'a stranger can\'t take it back before it expires');
  w = describeGift(g, meta, 2_000_000, CONTRACT);
  assert.deepEqual([w.canClaim, w.canTakeBack], [false, true]);
  assert.match(w.status, /Expired/);
  assert.match(describeGift({ ...g, state: 'claimed', claimedBy: TO }, meta).status, /^Claimed: 25 KOIN went to /);
  assert.equal(describeGift(g, null).what, `${25n * E8} base units of ${TOKEN}`);
});

test('the create proof: the gift key signs sha256(domain, chain, contract, giver, token, amount, expires)', async () => {
  const k = newGiftKey();
  const what = { chainId: MAINNET_CHAIN_ID, contract: CONTRACT, giver: TO, token: TOKEN, amount: '258', expires: '1' };
  const want = createHash('sha256').update(Buffer.concat([
    Buffer.from(CREATE_DOMAIN), Buffer.from(utils.decodeBase64url(MAINNET_CHAIN_ID)), Buffer.from(utils.decodeBase58(CONTRACT)),
    Buffer.from(utils.decodeBase58(TO)), Buffer.from(utils.decodeBase58(TOKEN)), Buffer.from([0, 0, 0, 0, 0, 0, 1, 2]), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]),
  ])).digest();
  assert.deepEqual(Buffer.from(await createDigest(what)), want);
  const sig = utils.decodeBase64url(await signCreate(k.key, what));
  assert.equal(Signer.recoverAddress(await createDigest(what), sig), k.address);
  assert.notEqual(Signer.recoverAddress(await createDigest({ ...what, amount: '259' }), sig), k.address);
  assert.notDeepEqual(await createDigest(what), await claimDigest({ chainId: MAINNET_CHAIN_ID, contract: CONTRACT, id: 1n, to: TO }));
});

test('AB-146: a claim to the gift link\'s own one-time address is refused before anything is read', async () => {
  const { claimGift, claimGiftFree } = await import('../src/gifts.js');
  const { Signer } = await import('koilib');
  const { randomBytes } = await import('node:crypto');
  const keyAddress = new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress();
  const link = { contract: '1JdWbdJbVwUdaRgdBu2rZXK7rKHXRXaMTD', address: keyAddress, key: new Uint8Array(32), network: 'mainnet' };
  const provider = new Proxy({}, { get: () => async () => { throw new Error('NETWORK was asked'); } });
  await assert.rejects(claimGiftFree({ provider, nodeUrl: 'http://n.invalid', link, to: keyAddress, network: 'mainnet' }), /one-time address/);
  await assert.rejects(claimGift({ provider, nodeUrl: 'http://n.invalid', signer: { getAddress: () => keyAddress }, link, to: keyAddress, network: 'mainnet' }), /one-time address/);
});

test('AB-139: 1000 junk entries on top of a giver\'s own gift can\'t hide it: the list hands back a cursor to read on', async () => {
  const { listGiverGifts } = await import('../src/gifts.js');
  const { GIFTS_ABI } = await import('../src/abi.js');
  const { Serializer, Signer } = await import('koilib');
  const { randomBytes } = await import('node:crypto');
  const addr = () => new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress();
  const ser = new Serializer(GIFTS_ABI.koilib_types);
  const [GIVER, OTHER, TOKEN, CONTRACT] = [addr(), addr(), addr(), addr()];
  const key = addr();
  const gift = (id) => (id === 1
    ? { id: '1', giver: GIVER, token: TOKEN, amount: '500', claim_key: key, expires: '9999999999999', note: 'for mum', state: 1, created_at: '1' }
    : { id: String(id), giver: OTHER, token: TOKEN, amount: '1', claim_key: key, expires: '9999999999999', note: '', state: 2, created_at: '2', claimed_by: GIVER });
  const ids = Array.from({ length: 1001 }, (_, i) => 1001 - i);
  const provider = {
    async readContract(op) {
      const a = await ser.deserialize(op.args, 'gifts.account_list_args');
      const start = BigInt(a.start ?? '0');
      const from = start === 0n ? ids : ids.filter((x) => BigInt(x) <= start);
      return { result: Buffer.from(await ser.serialize({ gifts: from.slice(0, a.limit || 50).map(gift) }, 'gifts.gifts')).toString('base64url') };
    },
  };
  const first = await listGiverGifts({ provider, contract: CONTRACT, giver: GIVER });
  assert.deepEqual(first.gifts, []);
  assert.equal(first.more, true);
  assert.equal(first.next, '1');
  const second = await listGiverGifts({ provider, contract: CONTRACT, giver: GIVER, start: first.next });
  assert.deepEqual(second.gifts.map((g) => g.id), [1n]);
  assert.equal(second.more, false);
  // the page has the button and uses the cursor
  const app = readFileSync(new URL('../../../site/gift-links/app.js', import.meta.url), 'utf8');
  assert.match(app, /listGiverGifts\(\{[^}]*start: older \? state\.mineNext/);
  assert.match(readFileSync(new URL('../../../site/gift-links/index.html', import.meta.url), 'utf8'), /id="older-gifts"/);
});
