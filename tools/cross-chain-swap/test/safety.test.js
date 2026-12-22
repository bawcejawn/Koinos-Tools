// The three must-fix-before-mainnet items and the mainnet switch, as pure functions:
//  1. the secret lives in a swap backup the maker saves, never in the browser's storage;
//  2. a late claim can't hand the other side both halves: safe deadlines, no claim too close to one, and a refund
//     path for every open lock once its deadline passed (also for a maker who lost the backup);
//  3. a frozen or paused token (USDC) can't trap the other side (the page's part; the contract's is in the e2e test);
//  and mainnet stays off unless switched on in a reviewed pull request.
import { TEST_ONLY } from '../testing/test-overrides.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CHAINS, DEPLOYMENTS, EVM_TEST_IDS, MAINNET, assertCanLock, assertListedContract, chainsFor, isEvmTestChainId } from '../src/chains.js';
import {
  BACKUP_PREFIX, CLAIM_SAFETY_HOURS, MARGIN_HOURS, MIN_TAKER_HOURS, TAKER_HOURS, backupFileName, checkOffer, decodeBackup, encodeBackup,
  planActions, sameTerms,
} from '../src/swap.js';
import { NATIVE } from '../src/evm.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';

const HOUR = 3600_000;
const NOW = 1_800_000_000_000;
const KOIN_HTLC = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const KOIN_TOKEN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const TAKER_KOINOS = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const EVM_HTLC = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB';
const MAKER_EVM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SECRET = '01'.repeat(32);
const HASH = createHash('sha256').update(Buffer.from(SECRET, 'hex')).digest('hex');
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // the live KOIN contract on mainnet
const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const terms = () => ({
  v: 1,
  give: { chain: 'koinos-local', contract: KOIN_HTLC, token: KOIN_TOKEN, amount: '500000000' },
  want: { chain: 'evm-31337', contract: EVM_HTLC, token: NATIVE, amount: '1000000000000000' },
  makerReceive: MAKER_EVM,
  takerReceive: TAKER_KOINOS,
  hashlock: HASH,
});
const offer = checkOffer({ ...terms(), makerLock: '7', makerDeadline: NOW + 48 * HOUR });

// ---------- 1. the swap backup ----------

test('fix 1: the swap backup round-trips, is one line of plain text, and is checked against its own hashlock', async () => {
  const text = await encodeBackup({ secret: SECRET, offer: terms() });
  assert.ok(text.startsWith(BACKUP_PREFIX));
  assert.match(text, /^[A-Za-z0-9:_-]+$/);
  assert.ok(text.length < 1200);
  const back = await decodeBackup(`  ${text}\n`);
  assert.equal(back.secret, SECRET);
  assert.equal(sameTerms(back.offer, offer), true, 'a backup made before the lock still matches the offer link');
  assert.equal(backupFileName(HASH), `koinos-swap-backup-${HASH.slice(0, 8)}.txt`);
  await assert.rejects(encodeBackup({ secret: '02'.repeat(32), offer: terms() }), /does not match/);
});

test('fix 1: broken, cut or tampered backups are refused in plain words', async () => {
  const text = await encodeBackup({ secret: SECRET, offer: terms() });
  for (const bad of ['', 'hello', text.slice(BACKUP_PREFIX.length), `${BACKUP_PREFIX}<script>`, `${BACKUP_PREFIX}${'A'.repeat(7000)}`]) {
    await assert.rejects(decodeBackup(bad), /not a swap backup|broken/, bad.slice(0, 30));
  }
  await assert.rejects(decodeBackup(text.slice(0, -8)), /broken/);
  // a backup whose secret was swapped no longer opens its hashlock
  const json = (o) => `${BACKUP_PREFIX}${Buffer.from(JSON.stringify(o)).toString('base64url')}`;
  await assert.rejects(decodeBackup(json({ v: 1, secret: '02'.repeat(32), offer: terms() })), /does not match/);
  await assert.rejects(decodeBackup(json({ v: 2, secret: SECRET, offer: terms() })), /broken/);
  await assert.rejects(decodeBackup(json({ v: 1, secret: SECRET, offer: { ...terms(), give: { ...terms().give, chain: 'nope' } } })), /not one this page knows/);
});

// ---------- 2. timing and the refund path ----------

test('fix 2: the deadlines leave room on both sides', () => {
  assert.equal(CLAIM_SAFETY_HOURS, 3);
  assert.equal(MIN_TAKER_HOURS, CLAIM_SAFETY_HOURS + 5, 'after the taker locks, the maker has 5 hours before the safety line');
  assert.ok(MARGIN_HOURS >= 12, 'after the latest safe claim, the taker has 12 hours or more to claim the maker\'s lock');
  assert.ok(TAKER_HOURS <= 24);
});

const lockOf = (change = {}) => ({ id: 1n, state: 1, receiver: TAKER_KOINOS, token: KOIN_TOKEN, amount: 500000000n, hashlock: HASH, deadline: NOW + 48 * HOUR, payout: 0, ...change });
const theirs = (change = {}) => ({ id: 3n, state: 1, receiver: MAKER_EVM, token: NATIVE, amount: 10n ** 15n, hashlock: HASH, deadline: NOW + 24 * HOUR, createdAt: NOW - 3_600_000, payout: 0, ...change });
const plan = (change) => planActions({ role: 'maker', offer, makerLock: lockOf(), takerLock: null, giveNow: NOW, wantNow: NOW, claimTried: false, takerProblems: [], ...change });
const ids = (p) => p.actions.map((a) => a.id);

test('fix 2: the maker claims with time to spare; too close to the deadline the page says wait and refund', () => {
  assert.deepEqual(ids(plan({ takerLock: theirs() })), ['claim-want']);
  const late = plan({ takerLock: theirs({ deadline: NOW + CLAIM_SAFETY_HOURS * HOUR - 1 }) });
  assert.deepEqual(ids(late), [], 'no Claim button');
  assert.match(late.warnings.join(' '), /Don't claim: .*less than 3 hours.*still shows your secret.*Wait instead/);
  assert.match(late.next, /Refunds open/);
  // after a tried claim the secret may already be public: claiming again right away is the best move
  assert.deepEqual(ids(plan({ takerLock: theirs({ deadline: NOW + 60_000 }), claimTried: true })), ['claim-want']);
  assert.deepEqual(ids(plan({ takerLock: theirs({ deadline: NOW }), claimTried: true })), []);
  // a lock that pays someone else is never claimed
  assert.match(plan({ takerLock: theirs({ receiver: EVM_HTLC }) }).warnings.join(' '), /pays someone else/);
});

test('fix 2: every open lock past its deadline can be refunded, by its sender or by anyone (it only goes back)', () => {
  const past = { makerLock: lockOf({ deadline: NOW }), takerLock: theirs({ deadline: NOW - 1 }) };
  assert.deepEqual(ids(plan({ ...past })), ['refund-give'], 'the maker refunds their own lock');
  assert.deepEqual(ids(plan({ ...past, role: 'taker' })), ['refund-want'], 'the taker refunds theirs');
  // a maker who lost the backup is a viewer: both refunds are still there, so nothing is ever stuck
  const lost = plan({ ...past, role: 'viewer' });
  assert.deepEqual(ids(lost), ['refund-want', 'refund-give']);
  assert.deepEqual(lost.actions.map((a) => a.label), ['Refund the taker\'s lock', 'Refund the maker\'s lock']);
  assert.ok(lost.actions.every((a) => a.secondary));
  // never before the deadline, never a closed lock
  assert.deepEqual(ids(plan({ makerLock: lockOf({ deadline: NOW + 1 }), role: 'viewer' })), []);
  assert.deepEqual(ids(plan({ makerLock: lockOf({ deadline: NOW, state: 3 }), role: 'viewer' })), []);
  assert.match(plan({ makerLock: lockOf(), takerLock: theirs(), role: 'viewer' }).next, /load your swap backup/);
});

test('review of AB-148: a node that only SAYS the maker\'s lock was claimed does not make the secret public', async () => {
  const { secretMayBePublic } = await import('../src/swap.js');
  const base = { offer: { hashlock: 'ab'.repeat(32) }, secret: 'cd'.repeat(32), claimTried: false };
  const claimed = { state: 2, hashlock: 'ab'.repeat(32) };
  assert.equal(secretMayBePublic({ ...base, makerLock: { ...claimed, secret: '' } }), false, 'no secret shown');
  assert.equal(secretMayBePublic({ ...base, makerLock: { ...claimed, secret: 'ee'.repeat(32) } }), false, 'another secret');
  assert.equal(secretMayBePublic({ ...base, makerLock: { ...claimed, secret: `0x${'CD'.repeat(32)}` } }), true, 'the maker\'s own secret');
  assert.equal(secretMayBePublic({ ...base, makerLock: { state: 1, hashlock: 'ab'.repeat(32) }, claimTried: true }), true);
});

test('AB-149: a taker who already sent a lock for this hashlock is never offered a second one', () => {
  for (const sent of [true, 'sent 12/12/2026, transaction 0xab', 'the swap contract says so']) {
    const p = plan({ role: 'taker', takerLockSent: sent });
    assert.deepEqual(ids(p), [], String(sent));
    assert.match(p.warnings.join(' '), /already sent your lock for this offer.*Don't lock again/);
  }
  // with the switch off or problems, the same: no lock
  assert.deepEqual(ids(plan({ role: 'taker', takerLockSent: true, canLock: true })), []);
  assert.deepEqual(ids(plan({ role: 'taker', takerLockSent: null })), ['take']);
});

test('fix 2: the taker locks only when the checks pass, and claims once the secret is public', () => {
  assert.deepEqual(ids(plan({ role: 'taker' })), ['take']);
  const refused = plan({ role: 'taker', takerProblems: ['The maker\'s lock ends too soon to swap safely.'] });
  assert.deepEqual(ids(refused), []);
  assert.match(refused.warnings[0], /^Don't lock: /);
  assert.deepEqual(ids(plan({ role: 'taker', takerLock: theirs({ state: 2, secret: SECRET, payout: 1 }) })), ['claim-give']);
  assert.match(plan({ role: 'taker', takerLock: theirs({ state: 2, payout: 1 }), giveNow: NOW + 47 * HOUR }).warnings.join(' '), /Claim now/);
  assert.deepEqual(ids(plan({ role: 'taker', takerLock: theirs({ state: 2, payout: 1 }), giveNow: NOW + 48 * HOUR })), [], 'too late for the taker too');
  assert.match(plan({ makerLock: lockOf({ state: 2 }), takerLock: theirs({ state: 2, payout: 1 }) }).next, /complete/);
});

// ---------- 3. a frozen or paused token ----------

test('fix 3: a claimed lock whose payment is waiting (frozen or paused token) gets "Retry", for anyone', () => {
  const waiting = plan({ role: 'viewer', makerLock: lockOf({ state: 2, payout: 2 }), takerLock: theirs({ state: 2, payout: 2 }) });
  assert.deepEqual(ids(waiting), ['payout-want', 'payout-give']);
  // a waiting payment still counts as claimed: the taker claims the maker's lock as usual
  assert.deepEqual(ids(plan({ role: 'taker', takerLock: theirs({ state: 2, payout: 2 }) })), ['claim-give', 'payout-want']);
});

// ---------- the mainnet switch ----------

test('mainnet switch: OFF by default, and no mainnet contract listed yet', () => {
  assert.equal(MAINNET.swaps, false);
  assert.ok(Object.isFrozen(MAINNET));
  assert.deepEqual(chainsFor('mainnet'), []);
  assert.ok(chainsFor('test').length >= 8);
  assert.ok(chainsFor('test').every((c) => c.network === 'test'));
  for (const c of Object.values(CHAINS)) {
    assert.ok(['test', 'mainnet'].includes(c.network), c.key);
    if (c.network === 'mainnet') assert.throws(() => assertCanLock(c), /switched off/);
    else assert.doesNotThrow(() => assertCanLock(c));
  }
  assert.throws(() => assertCanLock(undefined), /Unknown network/);
  assert.throws(() => assertCanLock({ network: 'mainnet ' }), /Unknown network/);
});

test('mainnet switch: on, a mainnet still needs its listed contract; turning it on needs every mainnet listed', () => {
  const eth = CHAINS['evm-1'];
  assert.throws(() => assertCanLock(eth, { testOnly: TEST_ONLY, swaps: true }), /No swap contract is listed/);
  assert.doesNotThrow(() => assertCanLock(eth, { testOnly: TEST_ONLY, swaps: true, deployments: { 'evm-1': EVM_HTLC } }));
  assert.deepEqual(chainsFor('mainnet', { testOnly: TEST_ONLY, swaps: true, deployments: { 'evm-1': EVM_HTLC } }).map((c) => c.key), ['evm-1']);
  if (MAINNET.swaps) {
    assert.ok(Object.keys(DEPLOYMENTS).some((k) => CHAINS[k]?.network === 'mainnet'), 'turn mainnet on only with Carl\'s contracts listed');
  }
});

test('AFP-O01: on a mainnet only the listed swap contract, never another address (page checks and every new lock)', async () => {
  const deployments = { 'koinos-mainnet': KOIN_HTLC, 'evm-1': EVM_HTLC };
  const eth = CHAINS['evm-1'];
  const koinos = CHAINS['koinos-mainnet'];
  assert.doesNotThrow(() => assertListedContract(eth, EVM_HTLC.toLowerCase(), { testOnly: TEST_ONLY, deployments }), 'EVM addresses in any letter case');
  assert.doesNotThrow(() => assertListedContract(koinos, KOIN_HTLC, { testOnly: TEST_ONLY, deployments }));
  assert.throws(() => assertListedContract(eth, MAKER_EVM, { testOnly: TEST_ONLY, deployments }), /only the swap contract 0xdbF0/);
  assert.throws(() => assertListedContract(koinos, TAKER_KOINOS, { testOnly: TEST_ONLY, deployments }), /only the swap contract 1NsQ/);
  assert.throws(() => assertListedContract(koinos, KOIN_HTLC.toLowerCase(), { testOnly: TEST_ONLY, deployments }), /only the swap contract/, 'Koinos addresses are exact');
  assert.throws(() => assertListedContract(eth, undefined, { testOnly: TEST_ONLY, deployments }), /only the swap contract/);
  // nothing is listed yet: this line changes in the reviewed PR that lists Carl's contracts
  assert.throws(() => assertListedContract(eth, EVM_HTLC), /No swap contract is listed/, 'nothing listed yet');
  for (const c of Object.values(CHAINS).filter((x) => x.network === 'test')) assert.doesNotThrow(() => assertListedContract(c, MAKER_EVM), 'test networks: the code check decides');
  // a new lock: switch on, the listed contract only
  assert.doesNotThrow(() => assertCanLock(eth, { testOnly: TEST_ONLY, swaps: true, deployments, contract: EVM_HTLC }));
  assert.throws(() => assertCanLock(eth, { testOnly: TEST_ONLY, swaps: true, deployments, contract: MAKER_EVM }), /only the swap contract/);
  assert.throws(() => assertCanLock(koinos, { testOnly: TEST_ONLY, swaps: true, deployments, contract: TAKER_KOINOS }), /only the swap contract/);
  const EVM_LIB = await import('../src/evm.js');
  const KOINOS_LIB = await import('../src/koinos.js');
  const [PIN_DEPLOYMENTS, PIN_EVM_CHAIN, PIN_KOINOS_CHAIN] = [deployments, eth, koinos];
  const [PIN_OTHER_EVM, PIN_TOKEN, PIN_EVM_HTLC, PIN_OTHER_KOINOS, PIN_KOIN, PIN_KOINOS_HTLC] = [MAKER_EVM, USDC_ETH, EVM_HTLC, TAKER_KOINOS, KOIN, KOIN_HTLC];
  // behaviour: the gates in the send functions (test-only lockRules turn the switch on with listed contracts)
  const { buildEvmApprove: approveTx, buildEvmLock, sendEvmTx, sendWalletTx } = EVM_LIB;
  const { sendKoinosAction } = KOINOS_LIB;
  const rules = { testOnly: TEST_ONLY, swaps: true, deployments: PIN_DEPLOYMENTS };
  const touched = [];
  const wallet = { request: async ({ method }) => { touched.push(method); throw new Error('reached the wallet'); } };
  const fetchStub = globalThis.fetch;
  globalThis.fetch = async () => { touched.push('node'); throw new Error('reached the node'); };
  try {
    const send = (fn, tx) => fn({ wallet, url: 'http://x', chain: PIN_EVM_CHAIN, from: PIN_OTHER_EVM, tx, sleep: async () => {}, lockRules: rules });
    const lock = (to) => buildEvmLock(to, { receiver: PIN_OTHER_EVM, token: PIN_TOKEN, amount: 5n, hashlock: '0x' + '11'.repeat(32), deadlineMs: Date.now() + 86400_000 });
    await assert.rejects(send(sendEvmTx, approveTx(PIN_TOKEN, PIN_OTHER_EVM, 5n)), /only the swap contract/, 'approve to another spender');
    await assert.rejects(send(sendWalletTx, lock(PIN_OTHER_EVM)), /only the swap contract/, 'lock into another contract');
    const dirty = approveTx(PIN_TOKEN, PIN_EVM_HTLC, 5n);
    await assert.rejects(send(sendEvmTx, { ...dirty, data: dirty.data.slice(0, 10) + 'ff' + dirty.data.slice(12) }), /only the swap contract/, 'a spender word with dirty upper bytes');
    assert.deepEqual(touched, [], 'refused before the node or the wallet is asked');
    await assert.rejects(send(sendEvmTx, approveTx(PIN_TOKEN, PIN_EVM_HTLC, 5n)), /reached|Could not reach the node/, 'the listed spender goes on');
    await assert.rejects(send(sendWalletTx, lock(PIN_EVM_HTLC)), /reached|Could not reach the node/, 'the listed contract goes on');
    touched.length = 0;
    const provider = { getChainId: async () => { touched.push('koinos node'); throw new Error('reached the node'); } };
    const signer = { getAddress: () => { touched.push('kondor'); return PIN_OTHER_KOINOS; } };
    const klock = (htlc) => sendKoinosAction({ provider, nodeUrl: 'http://x', signer, htlc, action: 'lock', chain: PIN_KOINOS_CHAIN, lockRules: rules, args: { sender: PIN_OTHER_KOINOS, receiver: PIN_OTHER_KOINOS, token: PIN_KOIN, amount: 1n, hashlock: '11'.repeat(32), deadline: Date.now() + 86400_000 } });
    await assert.rejects(klock(PIN_OTHER_KOINOS), /only the swap contract/);
    assert.deepEqual(touched, []);
    await assert.rejects(klock(PIN_KOINOS_HTLC), /reached|Could not reach the node/, 'the listed Koinos contract goes on');
  } finally {
    globalThis.fetch = fetchStub;
  }
  // the approval's spender is read from the right place in the data
  const { buildEvmApprove } = await import('../src/evm.js');
  const data = buildEvmApprove(USDC_ETH, EVM_HTLC, 5n).data;
  assert.equal(`0x${data.slice(34, 74)}`, EVM_HTLC.toLowerCase());
});

test('mainnet offers: same network on both sides, the listed contracts only, and known tokens only', () => {
  const deployments = { 'koinos-mainnet': KOIN_HTLC, 'evm-1': EVM_HTLC };
  const main = {
    ...offer, give: { chain: 'koinos-mainnet', contract: KOIN_HTLC, token: KOIN, amount: '500000000' },
    want: { chain: 'evm-1', contract: EVM_HTLC, token: USDC_ETH, amount: '1000000' },
  };
  assert.equal(checkOffer(main, { testOnly: TEST_ONLY, deployments }).want.token, USDC_ETH);
  assert.throws(() => checkOffer(main), /not the one listed/, 'nothing is listed yet');
  assert.throws(() => checkOffer({ ...main, want: { ...main.want, contract: MAKER_EVM } }, { testOnly: TEST_ONLY, deployments }), /not the one listed/);
  assert.throws(() => checkOffer({ ...main, give: { ...main.give, token: '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL' } }, { testOnly: TEST_ONLY, deployments }), /not one this page allows on mainnet/); // the old system KOIN is not allowed
  assert.throws(() => checkOffer({ ...main, want: { ...main.want, token: MAKER_EVM } }, { testOnly: TEST_ONLY, deployments }), /not one this page allows on mainnet/);
  assert.throws(() => checkOffer({ ...main, want: offer.want }, { testOnly: TEST_ONLY, deployments }), /test network and the other on a mainnet/);
});

test('mainnet switch, Koinos: a new lock is refused before the node or the wallet is touched; claim and refund go on', async () => {
  const { sendKoinosAction } = await import('../src/koinos.js');
  const touched = [];
  const provider = { getChainId: async () => { touched.push('node'); return 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA=='; } };
  const signer = { getAddress: () => { touched.push('wallet'); return TAKER_KOINOS; } };
  await assert.rejects(sendKoinosAction({
    provider, nodeUrl: 'http://x', signer, htlc: KOIN_HTLC, action: 'lock', chain: CHAINS['koinos-mainnet'],
    args: { sender: TAKER_KOINOS, receiver: KOIN_HTLC, token: KOIN, amount: 1n, hashlock: HASH, deadline: NOW },
  }), /switched off/);
  assert.deepEqual(touched, []);
  // a claim on mainnet is not stopped by the switch: it goes on to the node check (here: a test chain id, refused)
  const testNode = { getChainId: async () => 'test-chain-id' };
  await assert.rejects(sendKoinosAction({ provider: testNode, nodeUrl: 'http://x', signer, htlc: KOIN_HTLC, action: 'refund', id: 1n, chain: CHAINS['koinos-mainnet'] }), /not Koinos mainnet/);
  // a test chain picked never talks to a mainnet node
  await assert.rejects(sendKoinosAction({ provider, nodeUrl: 'http://x', signer, htlc: KOIN_HTLC, action: 'refund', id: 1n }), /MAINNET/);
});

// ---------- the claim step (one function, easy to wrap) ----------

test('claim step: the checks before a claim, in plain words', async () => {
  const { claimProblems } = await import('../src/claim.js');
  const lock = theirs();
  assert.deepEqual(await claimProblems({ lock, secret: SECRET, now: NOW, offer, finalNow: NOW }), []);
  assert.match((await claimProblems({ lock, secret: '02'.repeat(32), now: NOW, offer, finalNow: NOW })).join(' '), /does not open/);
  assert.match((await claimProblems({ lock: theirs({ state: 2 }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /already claimed/);
  assert.match((await claimProblems({ lock: theirs({ state: 3 }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /refunded/);
  assert.match((await claimProblems({ lock: null, secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /not found/);
  const soon = theirs({ deadline: NOW + 3 * HOUR - 1 });
  assert.match((await claimProblems({ lock: soon, secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /less than 3 hours/);
  // review finding 6: a first claim (secret private) must match the maker's own offer, field by field
  assert.match((await claimProblems({ lock, secret: SECRET, now: NOW })).join(' '), /needs the offer from your swap backup/);
  assert.match((await claimProblems({ lock: theirs({ receiver: EVM_HTLC }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /pays someone else/);
  assert.match((await claimProblems({ lock: theirs({ amount: 1n }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /another amount/);
  assert.match((await claimProblems({ lock: theirs({ token: MAKER_EVM }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /another token/);
  assert.deepEqual(await claimProblems({ lock: soon, secret: SECRET, now: NOW, secretPublic: true }), [], 'a public secret: claim right away');
  assert.match((await claimProblems({ lock: soon, secret: SECRET, now: soon.deadline, secretPublic: true })).join(' '), /deadline has passed/);
  // AB-110: a first claim only for a lock made before the newest final block (strictly before); a public secret needs none
  assert.match((await claimProblems({ lock, secret: SECRET, now: NOW, offer })).join(' '), /not in a final block yet/, 'no final time given');
  assert.match((await claimProblems({ lock, secret: SECRET, now: NOW, offer, finalNow: lock.createdAt })).join(' '), /not in a final block yet/, 'same second');
  assert.match((await claimProblems({ lock: theirs({ createdAt: 0 }), secret: SECRET, now: NOW, offer, finalNow: NOW })).join(' '), /not in a final block yet/);
  assert.deepEqual(await claimProblems({ lock, secret: SECRET, now: NOW, offer, finalNow: lock.createdAt + 1 }), []);
  assert.deepEqual(await claimProblems({ lock, secret: SECRET, now: NOW, secretPublic: true }), []);
});

test('claim step: a first claim to an address the token would not pay is refused before the wallet opens (fix 3)', async (t) => {
  const { claimSwap } = await import('../src/claim.js');
  // the claim step checks the contract's code first: this needs the EVM build (npm run build:htlc-evm; CI's e2e job)
  const { existsSync, readFileSync } = await import('node:fs');
  const build = new URL('../evm/build/HtlcSwap.json', import.meta.url);
  if (!existsSync(build)) { t.skip('build the EVM contract first (npm run build:htlc-evm)'); return; }
  const runtime = JSON.parse(readFileSync(build, 'utf8')).runtime;
  const evm = CHAINS['evm-31337'];
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const lockWords = `0x${[word(`0x${EVM_HTLC.slice(2)}`), word(`0x${MAKER_EVM.slice(2)}`), word(BigInt(USDC)), word(5), HASH, word(Math.floor((NOW + 24 * HOUR) / 1000)), word(1), word(0), word(1), '00'.repeat(32), word(0)].join('')}`;
  const saved = globalThis.fetch;
  globalThis.fetch = async (_u, init) => {
    const { method, params } = JSON.parse(init.body);
    const reply = (x) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, ...x }) });
    if (method === 'eth_getBlockByNumber') return reply({ result: { timestamp: `0x${(NOW / 1000).toString(16)}` } });
    if (method === 'eth_getCode') return reply({ result: runtime });
    if (method === 'eth_call' && params[0].from) return reply({ error: { message: 'execution reverted: Blacklistable: account is blacklisted' } });
    if (method === 'eth_call') return reply({ result: lockWords });
    throw new Error(`unexpected ${method}`);
  };
  const asked = [];
  const wallet = { request: async ({ method }) => { asked.push(method); throw new Error('the wallet must not open'); } };
  try {
    const usdcOffer = { ...offer, want: { ...offer.want, token: USDC, amount: '5' } };
    await assert.rejects(claimSwap({ chain: evm, contract: EVM_HTLC, id: 1n, secret: SECRET, offer: usdcOffer, url: 'http://x', wallet, from: MAKER_EVM }), /would not pay .*blacklisted.*Don't claim now.*Nothing was sent/);
    assert.deepEqual(asked, []);
    // with the secret already public, the claim goes on (version 2 records it; the payment waits)
    await assert.rejects(claimSwap({ chain: evm, contract: EVM_HTLC, id: 1n, secret: SECRET, secretPublic: true, url: 'http://x', wallet, from: MAKER_EVM }), /Could not reach/, 'it went past the payment check, on to the chain check');
  } finally {
    globalThis.fetch = saved;
  }
});

// ---------- findings of the independent review (2026-12-06) ----------

test('review 1: once the maker\'s own lock was claimed (the secret is public), the maker may claim at once, whatever time is left', () => {
  const p = plan({ makerLock: lockOf({ state: 2 }), takerLock: theirs({ deadline: NOW + HOUR }) });
  assert.deepEqual(ids(p), ['claim-want']);
  assert.match(p.warnings.join(' '), /already claimed, so your secret is public: claim now/);
  assert.doesNotMatch(p.warnings.join(' '), /Don't claim/);
});

test('review 5: with the mainnet switch off, a mainnet offer still opens: no new lock, but claims and refunds stay', () => {
  const off = plan({ role: 'taker', canLock: false });
  assert.deepEqual(ids(off), []);
  assert.match(off.warnings.join(' '), /switched off.*Claims and refunds still work/);
  assert.deepEqual(ids(plan({ role: 'taker', canLock: false, takerLock: theirs({ state: 2, payout: 1 }) })), ['claim-give']);
  assert.deepEqual(ids(plan({ role: 'viewer', canLock: false, makerLock: lockOf({ deadline: NOW }) })), ['refund-give']);
});

// ---------- second review round (2026-12-06) ----------

test('review 2.1: a reply link pointing at someone else\'s claimed lock does not lift the 3-hour rule', () => {
  const late = theirs({ deadline: NOW + HOUR });
  const other = plan({ makerLock: lockOf({ state: 2, hashlock: 'ee'.repeat(32) }), takerLock: late });
  assert.deepEqual(ids(other), [], 'another hashlock proves nothing');
  assert.match(other.warnings.join(' '), /Don't claim/);
  // the real thing: a claimed lock with THIS hashlock means the secret is public
  assert.deepEqual(ids(plan({ makerLock: lockOf({ state: 2, hashlock: HASH.toUpperCase() }), takerLock: late })), ['claim-want']);
});

test('review 2.5: a first claim must be on the chain and contract of the maker\'s offer', async () => {
  const { claimSwap } = await import('../src/claim.js');
  const wrong = { ...CHAINS['evm-11155111'] };
  await assert.rejects(claimSwap({ chain: wrong, contract: EVM_HTLC, id: 1n, secret: SECRET, offer, url: 'http://x' }), /not the chain and swap contract of your offer.*Nothing was sent/);
  await assert.rejects(claimSwap({ chain: CHAINS['evm-31337'], contract: MAKER_EVM, id: 1n, secret: SECRET, offer, url: 'http://x' }), /not the chain and swap contract/);
});

test('review 2.2: an EVM claim sends its own gas limit, much higher on Arbitrum', async () => {
  const { buildEvmClaim, CLAIM_GAS } = await import('../src/evm.js');
  assert.equal(buildEvmClaim(EVM_HTLC, 1, HASH, CHAINS['evm-1']).gas, CLAIM_GAS);
  assert.equal(BigInt(buildEvmClaim(EVM_HTLC, 1, HASH, CHAINS['evm-42161']).gas), 8_000_000n);
  assert.equal(BigInt(buildEvmClaim(EVM_HTLC, 1, HASH, CHAINS['evm-421614']).gas), 8_000_000n);
});

// ---------- stress-test review (2026-12-06) ----------

test('stress F1: on Koinos mainnet a claim or refund only touches a lock holding a listed token (KOIN)', async () => {
  const { assertListedLockToken } = await import('../src/koinos.js');
  const main = CHAINS['koinos-mainnet'];
  assert.doesNotThrow(() => assertListedLockToken(main, { token: KOIN }));
  assert.throws(() => assertListedLockToken(main, { token: TAKER_KOINOS }), /not allowed on Koinos mainnet.*KOIN only.*Nothing was sent/);
  assert.throws(() => assertListedLockToken(main, null), /not allowed/);
  assert.doesNotThrow(() => assertListedLockToken(CHAINS['koinos-local'] ?? { network: 'test' }, { token: TAKER_KOINOS }), 'test chains allow any token');
  // the check runs for claim, refund and refund_to, right after the lock is read and before anything is built
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/koinos.js', import.meta.url), 'utf8');
  assert.match(src, /action === 'claim' \|\| action === 'claim_to' \|\| action === 'refund' \|\| action === 'refund_to'\) \{\s*const l = await readKoinosLock\([^)]*\);\s*(\/\/[^\n]*\s*)?assertListedLockToken\(chain, l\);/);
});

test('stress F4: the payment check runs as a read with half the contract\'s payment gas, and never sends the secret', async () => {
  const { canReceive, PAY_CHECK_GAS, PAY_GAS } = await import('../src/evm.js');
  assert.equal(PAY_CHECK_GAS, PAY_GAS / 2n + 21_000n);
  const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const saved = globalThis.fetch;
  const seen = [];
  let answer = { result: `0x${'0'.repeat(63)}1` };
  globalThis.fetch = async (_u, init) => {
    const body = JSON.parse(init.body);
    seen.push(body);
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, ...answer }) };
  };
  try {
    assert.deepEqual(await canReceive('http://x', { contract: EVM_HTLC, token: USDC, to: MAKER_EVM, amount: 5n, gas: PAY_CHECK_GAS }), { ok: true });
    assert.equal(seen[0].method, 'eth_call');
    assert.deepEqual({ from: seen[0].params[0].from, to: seen[0].params[0].to, gas: seen[0].params[0].gas }, { from: EVM_HTLC, to: USDC, gas: `0x${PAY_CHECK_GAS.toString(16)}` });
    assert.match(seen[0].params[0].data, /^0xa9059cbb/);
    assert.ok(!JSON.stringify(seen[0]).includes(SECRET.replace(/^0x/, '')), 'no secret in the check');
    await canReceive('http://x', { contract: EVM_HTLC, token: USDC, to: MAKER_EVM, amount: 5n });
    assert.equal(seen[1].params[0].gas, undefined, 'without gas: the node\'s own limit');
    answer = { error: { message: 'out of gas' } };
    assert.equal((await canReceive('http://x', { contract: EVM_HTLC, token: USDC, to: MAKER_EVM, amount: 5n, gas: PAY_CHECK_GAS })).ok, false);
  } finally {
    globalThis.fetch = saved;
  }
});

test('stress F4: a first claim is refused before the wallet opens when the payment needs more than half the contract\'s payment gas', async (t) => {
  const { claimSwap } = await import('../src/claim.js');
  const { existsSync, readFileSync } = await import('node:fs');
  const build = new URL('../evm/build/HtlcSwap.json', import.meta.url);
  if (!existsSync(build)) { t.skip('build the EVM contract first (npm run build:htlc-evm)'); return; }
  const runtime = JSON.parse(readFileSync(build, 'utf8')).runtime;
  const evm = CHAINS['evm-31337'];
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const lockWords = `0x${[word(`0x${EVM_HTLC.slice(2)}`), word(`0x${MAKER_EVM.slice(2)}`), word(BigInt(USDC)), word(5), HASH, word(Math.floor((NOW + 24 * HOUR) / 1000)), word(1), word(0), word(1), '00'.repeat(32), word(0)].join('')}`;
  let fits;
  const saved = globalThis.fetch;
  globalThis.fetch = async (_u, init) => {
    const { method, params } = JSON.parse(init.body);
    const reply = (x) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, ...x }) });
    if (method === 'eth_getBlockByNumber') return reply({ result: { timestamp: `0x${(NOW / 1000).toString(16)}` } });
    if (method === 'eth_getCode') return reply({ result: runtime });
    if (method === 'eth_call' && params[0].from && params[0].gas) return reply(fits);
    if (method === 'eth_call' && params[0].from) return reply({ result: `0x${word(1)}` });
    if (method === 'eth_call') return reply({ result: lockWords });
    throw new Error(`unexpected ${method}`);
  };
  const asked = [];
  const wallet = { request: async ({ method }) => { asked.push(method); throw new Error('the wallet must not open'); } };
  const usdcOffer = { ...offer, want: { ...offer.want, token: USDC, amount: '5' } };
  const claim = (extra = {}) => claimSwap({ chain: evm, contract: EVM_HTLC, id: 1n, secret: SECRET, offer: usdcOffer, url: 'http://x', wallet, from: MAKER_EVM, ...extra });
  try {
    fits = { error: { message: 'out of gas' } };
    await assert.rejects(claim(), /needs more gas than the swap contract safely gives it.*Don't claim now.*Nothing was sent/);
    assert.deepEqual(asked, [], 'the wallet never opened');
    // a payment that fits goes on, to the chain check before the wallet
    fits = { result: `0x${word(1)}` };
    await assert.rejects(claim(), /Could not reach/, 'past the payment checks');
    // with the secret already public, the gas check does not stop the claim (the payment may wait and be retried)
    fits = { error: { message: 'out of gas' } };
    await assert.rejects(claim({ secretPublic: true, offer: undefined }), /Could not reach/);
  } finally {
    globalThis.fetch = saved;
  }
});

test('stress F2/F3: the contract pays with fixed gas, copying at most 32 bytes of any answer, and any odd token behaviour leaves the payment waiting or stops the claim', async () => {
  const { readFileSync } = await import('node:fs');
  const sol = readFileSync(new URL('../evm/HtlcSwap.sol', import.meta.url), 'utf8');
  const { PAY_GAS, CLAIM_GAS } = await import('../src/evm.js');
  assert.match(sol, new RegExp(`PAY_GAS = ${PAY_GAS}`), 'evm.js PAY_GAS matches the contract');
  assert.match(sol, /_boundedCall\(to, PAY_GAS, amount, ""\)/);
  assert.match(sol, /_boundedCall\(token, PAY_GAS, 0, /);
  assert.match(sol, /staticcall\(BALANCE_GAS, token/);
  assert.doesNotMatch(sol.slice(sol.indexOf('function _tryPay'), sol.indexOf('function _pay(')), /\.call\{|\.staticcall\(/, 'no call that copies a whole answer');
  assert.match(sol, /require\(gasleft\(\) > /, 'a claim sent with too little gas reverts instead of leaving the payment waiting');
  assert.ok(BigInt(CLAIM_GAS) >= PAY_GAS * 2n, 'a claim carries enough gas for the payment');
});

test('AB-120: a page passing swaps or deployments WITHOUT the test-only key changes nothing', () => {
  const eth = CHAINS['evm-1'], koinos = CHAINS['koinos-mainnet'];
  const fake = { 'evm-1': '0x1111111111111111111111111111111111111111', 'koinos-mainnet': '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS' };
  assert.equal(MAINNET.swaps, false);
  assert.throws(() => assertCanLock(eth, { swaps: true, deployments: fake, contract: fake['evm-1'] }), /switched off/);
  assert.throws(() => assertCanLock(eth, { testOnly: { testOnly: 'tests only, never a page' }, swaps: true, deployments: fake }), /switched off/, 'a look-alike key is not the key');
  assert.throws(() => assertListedContract(eth, fake['evm-1'], { deployments: fake }), /No swap contract is listed/);
  assert.deepEqual(chainsFor('mainnet', { swaps: true, deployments: fake }), []);
  assert.throws(() => assertListedContract(koinos, fake['koinos-mainnet'], { deployments: fake }), /No swap contract is listed/);
});

test('AB-116: EVM test networks are an allow-list built from the test chains', () => {
  assert.deepEqual([...EVM_TEST_IDS].sort((a, b) => a - b), Object.values(CHAINS).filter((c) => c.kind === 'evm' && c.network === 'test').map((c) => c.chainId).sort((a, b) => a - b));
  for (const id of [1, 8453, 81457, 42220, 5000, 130]) assert.equal(isEvmTestChainId(id), false, String(id));
  for (const id of [31337, 11155111, 84532]) assert.equal(isEvmTestChainId(id), true, String(id));
});

test('AB-120: readKoinosHtlc on Koinos mainnet refuses any lock contract but the listed one (none listed yet), before reading it', async () => {
  const { readKoinosHtlc } = await import('../src/koinos.js');
  const { MAINNET_CHAIN_ID_B64URL } = await import('../../kit/src/chain-id.js');
  const provider = { getChainId: async () => MAINNET_CHAIN_ID_B64URL };
  const r = await readKoinosHtlc({ nodeUrl: 'http://127.0.0.1:1', provider, address: '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /No swap contract is listed for Koinos/);
  const silent = await readKoinosHtlc({ nodeUrl: 'http://127.0.0.1:1', provider: { getChainId: async () => { throw new Error('down'); } }, address: '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS' });
  assert.match(silent.reason, /did not say which chain/);
});

test('AB-120 review: coins already locked can always be finished: a claim or refund reads an unlisted mainnet lock contract', async (t) => {
  skipWaits(t);
  const { readKoinosHtlc } = await import('../src/koinos.js');
  const { MAINNET_CHAIN_ID_B64URL } = await import('../../kit/src/chain-id.js');
  const provider = { getChainId: async () => MAINNET_CHAIN_ID_B64URL };
  // requireListed: false goes past the listing rule to the contract read (which fails here only because no node runs)
  const r = await readKoinosHtlc({ nodeUrl: 'http://127.0.0.1:1', provider, address: '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS', requireListed: false }).catch((e) => ({ ok: false, reason: String(e.message) }));
  assert.doesNotMatch(String(r.reason), /No swap contract is listed/);
  const src = (await import('node:fs')).readFileSync(new URL('../src/koinos.js', import.meta.url), 'utf8');
  assert.match(src, /requireListed: action === 'lock'/, 'only a new lock needs the listed contract');
  assert.match(src, /address: htlc, requireListed: false \}\);\n  if \(!h\.ok\) throw new Error\(`Sent, but/, 'the deploy read-back does not');
});
