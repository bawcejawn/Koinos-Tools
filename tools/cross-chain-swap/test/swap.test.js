// The swap steps as pure functions: offer links (untrusted), deadlines, and the checks before each step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  CLAIM_SAFETY_MIN, MARGIN_HOURS, MIN_TAKER_HOURS, checkAddressFor, checkMakerLock, checkOffer, checkTakerLock, checkTokenFor,
  decodeOffer, encodeOffer, hashOf, makerDeadlineFrom, newSecret, secretFromTakerLock, secretMatches, takerDeadline, timeLeft,
} from '../src/swap.js';
import { NATIVE } from '../src/evm.js';

const HOUR = 3600_000;
const NOW = 1_800_000_000_000;
const KOIN_HTLC = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const KOIN_TOKEN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const TAKER_KOINOS = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const EVM_HTLC = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB';
const MAKER_EVM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SECRET = '01'.repeat(32);
const HASH = createHash('sha256').update(Buffer.from(SECRET, 'hex')).digest('hex');

const offer = () => ({
  v: 1,
  give: { chain: 'koinos-local', contract: KOIN_HTLC, token: KOIN_TOKEN, amount: '500000000' },
  want: { chain: 'evm-31337', contract: EVM_HTLC, token: 'native', amount: '1000000000000000' },
  makerReceive: MAKER_EVM.toLowerCase(),
  takerReceive: TAKER_KOINOS,
  hashlock: HASH.toUpperCase(),
  makerLock: '7',
  makerDeadline: NOW + 48 * HOUR,
});

test('secrets: 32 random bytes, SHA-256 hashlock, any other text refused', async () => {
  const s = newSecret();
  assert.match(s, /^[0-9a-f]{64}$/);
  assert.notEqual(s, newSecret());
  assert.equal(await hashOf(SECRET), HASH);
  assert.equal(await hashOf(`0x${SECRET.toUpperCase()}`), HASH);
  await assert.rejects(hashOf('abc'), /64 characters/);
  assert.equal(await secretMatches(SECRET, HASH), true);
  assert.equal(await secretMatches('02'.repeat(32), HASH), false);
  assert.equal(await secretMatches('not hex', HASH), false);
});

test('addresses and tokens are checked for the right chain', () => {
  assert.equal(checkAddressFor('koinos-local', ` ${TAKER_KOINOS} `), TAKER_KOINOS);
  assert.throws(() => checkAddressFor('koinos-local', MAKER_EVM), /Koinos address/);
  assert.throws(() => checkAddressFor('evm-31337', TAKER_KOINOS), /0x/);
  assert.throws(() => checkAddressFor('evm-999', MAKER_EVM), /Unknown chain/);
  assert.equal(checkAddressFor('evm-1', MAKER_EVM.toLowerCase()), MAKER_EVM); // mainnets are listed (behind the switch)
  assert.equal(checkTokenFor('evm-31337', ''), NATIVE);
  assert.equal(checkTokenFor('evm-31337', 'native'), NATIVE);
  assert.throws(() => checkTokenFor('koinos-local', ''), /Koinos address/);
});

test('an offer is normalized, and survives the link round trip', () => {
  const o = checkOffer(offer());
  assert.equal(o.hashlock, HASH);
  assert.equal(o.want.token, NATIVE);
  assert.equal(o.makerReceive, MAKER_EVM);
  const link = encodeOffer(offer());
  assert.match(link, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeOffer(link), o);
});

test('an offer link never carries a node or anything else extra', () => {
  const o = decodeOffer(encodeOffer({ ...offer(), rpc: 'http://evil', koinosRpc: 'http://evil' }));
  assert.deepEqual(Object.keys(o).sort(), ['give', 'hashlock', 'makerDeadline', 'makerLock', 'makerReceive', 'takerReceive', 'v', 'want']);
  assert.deepEqual(Object.keys(o.give).sort(), ['amount', 'chain', 'contract', 'token']);
});

test('broken or tampered offers are refused in plain words', () => {
  const bad = (change, msg) => assert.throws(() => checkOffer({ ...offer(), ...change(offer()) }), msg);
  bad(() => ({ v: 2 }), /not a swap offer/);
  bad((o) => ({ want: { ...o.give } }), /same chain/);
  bad((o) => ({ want: { ...o.want, chain: 'evm-999' } }), /not one this page knows/);
  bad((o) => ({ want: { ...o.want, chain: 'evm-1' } }), /test network and the other on a mainnet/);
  bad((o) => ({ give: { ...o.give, amount: '0' } }), /above 0/);
  bad((o) => ({ give: { ...o.give, amount: '-5' } }), /whole number/);
  bad((o) => ({ give: { ...o.give, amount: '1.5' } }), /whole number/);
  bad((o) => ({ give: { ...o.give, contract: MAKER_EVM } }), /Koinos address/);
  bad(() => ({ hashlock: 'zz'.repeat(32) }), /hashlock/);
  bad(() => ({ makerLock: '0' }), /lock number/);
  bad(() => ({ makerDeadline: 'soon' }), /deadline/);
  bad(() => ({ makerReceive: TAKER_KOINOS }), /0x/);
  bad(() => ({ takerReceive: MAKER_EVM }), /Koinos address/);
  for (const link of ['', 'a'.repeat(4001), 'abc$', 'bm90IGpzb24', '<script>']) assert.throws(() => decodeOffer(link), /broken/);
});

test('deadlines: the taker\'s ends at least 12 hours before the maker\'s, and never too soon', () => {
  assert.equal(makerDeadlineFrom(NOW), NOW + 48 * HOUR);
  assert.equal(takerDeadline(NOW + 48 * HOUR, NOW), NOW + 24 * HOUR);
  assert.equal(takerDeadline(NOW + 30 * HOUR, NOW), NOW + 18 * HOUR);
  // the taker never locks for less than 8 hours, so the maker always has 5 hours before the 3-hour safety line
  assert.equal(MIN_TAKER_HOURS, 8);
  assert.equal(takerDeadline(NOW + 20 * HOUR, NOW), NOW + 8 * HOUR);
  assert.throws(() => takerDeadline(NOW + 20 * HOUR - 1, NOW), /too soon/);
  assert.throws(() => takerDeadline(NOW + 14 * HOUR, NOW), /too soon/);
  for (const m of [20, 30, 48, 100]) assert.ok(takerDeadline(NOW + m * HOUR, NOW) <= NOW + (m - MARGIN_HOURS) * HOUR);
});

const makerLock = (o, change = {}) => ({
  id: 7n, state: 1, receiver: o.takerReceive, token: o.give.token, amount: BigInt(o.give.amount), hashlock: o.hashlock, deadline: o.makerDeadline, ...change,
});

test('the taker locks only if the maker\'s lock is exactly the offer', () => {
  const o = checkOffer(offer());
  assert.deepEqual(checkMakerLock(o, makerLock(o), NOW), []);
  const one = (change, msg) => assert.match(checkMakerLock(o, makerLock(o, change), NOW).join(' '), msg);
  assert.deepEqual(checkMakerLock(o, null, NOW), ['The maker\'s lock was not found on the chain.']);
  one({ id: 0n }, /not found/);
  one({ state: 2 }, /already claimed/);
  one({ state: 3 }, /refunded/);
  one({ receiver: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ' }, /pays someone else/);
  one({ token: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ' }, /another token/);
  one({ amount: 499999999n }, /another amount/);
  one({ hashlock: '00'.repeat(32) }, /another hashlock/);
  one({ deadline: o.makerDeadline + 1 }, /another deadline/);
  assert.match(checkMakerLock(o, makerLock(o), o.makerDeadline - 13 * HOUR).join(' '), /too soon/);
});

const takerLock = (o, change = {}) => ({
  id: 3n, state: 1, receiver: o.makerReceive.toLowerCase(), token: o.want.token, amount: BigInt(o.want.amount), hashlock: o.hashlock, deadline: NOW + 24 * HOUR, ...change,
});

test('the maker claims (showing the secret) only if the taker\'s lock pays what was asked', () => {
  const o = checkOffer(offer());
  assert.deepEqual(checkTakerLock(o, takerLock(o), NOW), []); // EVM addresses compare without case
  const one = (change, msg) => assert.match(checkTakerLock(o, takerLock(o, change), NOW).join(' '), msg);
  assert.match(checkTakerLock(o, undefined, NOW).join(' '), /not found/);
  one({ state: 2 }, /already claimed/);
  one({ receiver: EVM_HTLC }, /pays someone else/);
  one({ token: EVM_HTLC }, /another token/);
  one({ amount: 1n }, /another amount/);
  one({ hashlock: 'ff'.repeat(32) }, /can't open it/);
  one({ deadline: NOW + CLAIM_SAFETY_MIN * 60_000 - 1 }, /too soon/);
  assert.equal(CLAIM_SAFETY_MIN, 180); // 3 hours: a late claim shows the secret, so the maker never cuts it close
  assert.deepEqual(checkTakerLock(o, takerLock(o, { deadline: NOW + 3 * HOUR }), NOW), []);
});

test('the taker gets the secret only from a claimed lock, and only if it opens the hashlock', async () => {
  const o = checkOffer(offer());
  assert.equal(await secretFromTakerLock(o, takerLock(o, { state: 2, secret: SECRET })), SECRET);
  assert.equal(await secretFromTakerLock(o, takerLock(o, { state: 1, secret: SECRET })), null);
  assert.equal(await secretFromTakerLock(o, takerLock(o, { state: 2, secret: '02'.repeat(32) })), null);
  assert.equal(await secretFromTakerLock(o, null), null);
});

test('time left in plain words', () => {
  assert.equal(timeLeft(0), 'ended');
  assert.equal(timeLeft(5 * 60_000), '5 min');
  assert.equal(timeLeft(25 * HOUR + 3 * 60_000), '25 h 3 min');
});

test('the maker compares a reply link with the offer it made, field by field', async () => {
  const { sameTerms } = await import('../src/swap.js');
  const made = checkOffer(offer());
  const { makerLock: _l, makerDeadline: _d, ...before } = made;
  assert.equal(sameTerms(made, offer()), true);
  assert.equal(sameTerms(before, offer()), true); // saved before the lock was read back
  const o = offer();
  for (const tampered of [
    { want: { ...o.want, amount: '1' } },
    { want: { ...o.want, token: MAKER_EVM } },
    { want: { ...o.want, contract: MAKER_EVM } },
    { give: { ...o.give, amount: '1' } },
    { makerReceive: EVM_HTLC },
    { takerReceive: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ' },
    { makerLock: '8' },
    { makerDeadline: o.makerDeadline + 1 },
  ]) assert.equal(sameTerms(made, { ...o, ...tampered }), false, JSON.stringify(tampered));
});

test('known tokens: the chain\'s own coin and listed test USDC; anything else gets a warning', async () => {
  const { knownToken } = await import('../src/swap.js');
  assert.equal(knownToken('evm-11155111', NATIVE), true);
  assert.equal(knownToken('evm-11155111', '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238'), true);
  assert.equal(knownToken('evm-11155111', MAKER_EVM), false);
  assert.equal(knownToken('koinos-local', KOIN_TOKEN), false);
  assert.equal(knownToken('evm-1', NATIVE), true);
  assert.equal(knownToken('evm-1', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'), true); // Circle's USDC on Ethereum
  assert.equal(knownToken('koinos-mainnet', '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'), true); // KOIN (the live contract)
  assert.equal(knownToken('koinos-mainnet', '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL'), false); // the old system KOIN: refuses user calls
  assert.equal(knownToken('evm-999', NATIVE), false);
});

test('after a claim was tried (the secret may be public), the maker may claim again until the very deadline', () => {
  const o = checkOffer(offer());
  const late = takerLock(o, { deadline: NOW + 5 * 60_000 });
  assert.match(checkTakerLock(o, late, NOW).join(' '), /too soon/);
  assert.deepEqual(checkTakerLock(o, late, NOW, { retry: true }), []);
  assert.match(checkTakerLock(o, late, NOW + 5 * 60_000, { retry: true }).join(' '), /too soon/);
});

test('two EVM chains: an offer whose two receiving addresses are the same is refused (it would pay the taker twice)', async () => {
  const { checkOffer: check } = await import('../src/swap.js');
  const evmOffer = {
    v: 1, give: { chain: 'evm-31337', contract: EVM_HTLC, token: 'native', amount: '1' }, want: { chain: 'evm-31338', contract: EVM_HTLC, token: 'native', amount: '2' },
    makerReceive: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', takerReceive: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', hashlock: 'ab'.repeat(32), makerLock: '1', makerDeadline: 1,
  };
  assert.equal(check(evmOffer).want.chain, 'evm-31338', 'two EVM chains are fine');
  assert.throws(() => check({ ...evmOffer, takerReceive: evmOffer.makerReceive.toLowerCase() }), /receiving addresses are the same/);
});

test('AB-133: a Koinos address with a one-letter typo is refused by its checksum', () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  assert.throws(() => checkAddressFor('koinos-local', typo(TAKER_KOINOS)), /typo|checksum/);
});
