// Pocket Signer's "Send tokens" checks (src/send-check.js): the token read from two nodes that must agree,
// decimals turned into the right raw amount, the refusals, and look-alike warnings from the real token list.
// Nothing here reaches a network: the "nodes" are stand-in functions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signer } from 'koilib';
import { BUILT_IN_LIST, KOIN_MAINNET, MENU_TOKENS, VHP_MAINNET, readTokenTwice, sendProblem, tokenWarnings } from '../src/send-check.js';
import { MAINNET_CHAIN_ID, SaidHere, newKey, prepareSend, toRaw } from '../src/pocket.js';

const A = 'https://node-a.test';
const B = 'https://node-b.test';
const TEST_CHAIN = 'EiAAKqFi-puoXnuJTdn7qBGGJa8yd-dcS2P0ciODe4wupQ==';
const addr = () => new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const TOKEN = addr();
const OWNER = addr();
const LIST = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));

// Two stand-in nodes; `b` overrides what node B says.
function nodes({ a = {}, b = {}, down = [] } = {}) {
  const base = { chain: MAINNET_CHAIN_ID, symbol: 'PIE', name: 'Pie', decimals: 2, balance: '12345' };
  const said = { [A]: { ...base, ...a }, [B]: { ...base, ...b } };
  const calls = [];
  const up = (url) => {
    calls.push(url);
    if (down.includes(url)) throw new Error('Failed to fetch');
    return said[url];
  };
  return {
    calls,
    args: {
      nodes: [A, B],
      chainId: MAINNET_CHAIN_ID,
      token: TOKEN,
      owner: OWNER,
      readChainId: async (url) => up(url).chain,
      readInfo: async (url) => { const s = up(url); return { symbol: s.symbol, name: s.name, decimals: s.decimals }; },
      readBalance: async (url) => up(url).balance,
    },
  };
}

test('two nodes that agree give the symbol, decimals and balance, asking both', async () => {
  const n = nodes();
  const t = await readTokenTwice(n.args);
  assert.deepEqual(t, { symbol: 'PIE', name: 'Pie', decimals: 2, balance: 12345n });
  assert.ok(n.calls.includes(A) && n.calls.includes(B), 'both nodes were asked');
});

test('node disagreement is refused: decimals, symbol, balance, network', async () => {
  await assert.rejects(readTokenTwice(nodes({ b: { decimals: 8 } }).args), (e) => e instanceof SaidHere && /different number of decimals/.test(e.message) && /Nothing was sent/.test(e.message));
  await assert.rejects(readTokenTwice(nodes({ b: { symbol: 'PIF' } }).args), /different symbol/);
  await assert.rejects(readTokenTwice(nodes({ b: { balance: '99999' } }).args), /different balance/);
  await assert.rejects(readTokenTwice(nodes({ b: { chain: TEST_CHAIN } }).args), /not on the same network/);
  await assert.rejects(readTokenTwice(nodes({ a: { chain: TEST_CHAIN }, b: { chain: TEST_CHAIN } }).args), /not on the same network/, 'both on the wrong network');
});

test('one node down, or a contract that is not a token, is refused (one node alone is never trusted)', async () => {
  await assert.rejects(readTokenTwice(nodes({ down: [B] }).args), /one of them did not answer/);
  const n = nodes();
  n.args.readInfo = async () => { throw new Error('no such entry point'); };
  await assert.rejects(readTokenTwice(n.args), /did not answer \(or this is not a token\)/);
});

test('it needs two different nodes', async () => {
  await assert.rejects(readTokenTwice({ ...nodes().args, nodes: [A] }), TypeError);
  await assert.rejects(readTokenTwice({ ...nodes().args, nodes: [A, A] }), TypeError);
});

test('impossible answers are refused even when both nodes agree', async () => {
  for (const decimals of [19, -1, 2.5, 'x', null]) {
    await assert.rejects(readTokenTwice(nodes({ a: { decimals }, b: { decimals } }).args), /how many decimals/, `decimals ${decimals}`);
  }
  for (const symbol of ['', 'x'.repeat(33), 'KO​IN', 7]) {
    await assert.rejects(readTokenTwice(nodes({ a: { symbol }, b: { symbol } }).args), /usable symbol/, `symbol ${JSON.stringify(symbol)}`);
  }
  await assert.rejects(readTokenTwice(nodes({ a: { balance: '-5' }, b: { balance: '-5' } }).args), /balance that makes no sense/);
});

test('KOIN and VHP must be what they are: 8 decimals and their own symbol', async () => {
  await assert.rejects(readTokenTwice({ ...nodes({ a: { symbol: 'KOIN', decimals: 6 }, b: { symbol: 'KOIN', decimals: 6 } }).args, expect: MENU_TOKENS.koin }), /should have 8 decimals/);
  await assert.rejects(readTokenTwice({ ...nodes({ a: { symbol: 'K0IN', decimals: 8 }, b: { symbol: 'K0IN', decimals: 8 } }).args, expect: MENU_TOKENS.koin }), /should be KOIN/);
  const ok = await readTokenTwice({ ...nodes({ a: { symbol: 'VHP', decimals: 8 }, b: { symbol: 'VHP', decimals: 8 } }).args, expect: MENU_TOKENS.vhp });
  assert.equal(ok.symbol, 'VHP');
});

test('decimals: the same typed amount is the right raw number for every decimals count', async () => {
  for (const [decimals, typed, raw] of [[0, '7', 7n], [2, '1.5', 150n], [2, '0.01', 1n], [8, '1.5', 150_000_000n], [8, '0.00000001', 1n], [18, '1', 10n ** 18n], [6, '12.345678', 12_345_678n]]) {
    const t = await readTokenTwice(nodes({ a: { decimals }, b: { decimals } }).args);
    assert.equal(toRaw(typed, t.decimals), raw, `${typed} with ${decimals} decimals`);
  }
  assert.throws(() => toRaw('1.5', 0), /only 0 decimal places/);
  assert.throws(() => toRaw('0.001', 2), /only 2 decimal places/);
  assert.throws(() => toRaw('1,5', 8), /Use a dot/);
  assert.throws(() => toRaw('19', 18), /too large/, 'more than a uint64 holds');
});

test('refusals: the token\'s own address, the KOIN and VHP contracts, more than the balance', () => {
  const base = { token: TOKEN, to: addr(), raw: 100n, balance: 100n, symbol: 'PIE', decimals: 2, stuck: [KOIN_MAINNET, VHP_MAINNET] };
  assert.doesNotThrow(() => sendProblem(base), 'the whole balance is fine');
  assert.throws(() => sendProblem({ ...base, to: TOKEN }), (e) => e instanceof SaidHere && /token's own address/.test(e.message));
  assert.throws(() => sendProblem({ ...base, to: ` ${TOKEN} ` }), /token's own address/, 'spaces do not hide it');
  assert.throws(() => sendProblem({ ...base, to: KOIN_MAINNET }), /contract address \(KOIN or VHP\)/);
  assert.throws(() => sendProblem({ ...base, to: VHP_MAINNET }), /contract address/);
  assert.throws(() => sendProblem({ ...base, raw: 101n }), /more than you have: your balance is 1 PIE/);
});

test('prepareSend itself refuses a send to the token\'s own address, before the node is asked anything', async () => {
  const asked = [];
  const node = new Proxy({}, { get: (_, k) => async () => { asked.push(k); throw new Error('should not be asked'); } });
  await assert.rejects(prepareSend({ provider: node, session: newKey(), token: KOIN_MAINNET, to: KOIN_MAINNET, raw: 1n }), /token's own address/);
  assert.deepEqual(asked, []);
});

test('look-alikes: a copied symbol, a known copy, hidden letters; the real tokens and menu picks pass', () => {
  const danger = (ws) => ws.filter((w) => w.level === 'danger');
  // A token at a new address that calls itself KOIN (or KOlN with a small L) reads like the real KOIN.
  for (const symbol of ['KOIN', 'KOlN', 'K0IN']) {
    const ws = tokenWarnings(LIST, { address: addr(), symbol });
    assert.ok(danger(ws).some((w) => /Look-alike/.test(w.text) && /KOIN/.test(w.text)), `${symbol}: ${JSON.stringify(ws)}`);
  }
  // A Cyrillic О in KОIN: hidden letters and a look-alike.
  const cyr = tokenWarnings(LIST, { address: addr(), symbol: 'KОIN' });
  assert.ok(danger(cyr).some((w) => /other alphabets/.test(w.text)));
  // An address the list already names as a copy.
  const copy = LIST.lookalikes.find((l) => l.chain === 'koinos');
  assert.ok(danger(tokenWarnings(LIST, { address: copy.address, symbol: copy.symbol })).some((w) => /known COPY/.test(w.text)));
  // The real tokens: nothing to warn about.
  assert.deepEqual(tokenWarnings(LIST, { address: KOIN_MAINNET, symbol: 'KOIN' }), []);
  assert.deepEqual(tokenWarnings(LIST, { address: VHP_MAINNET, symbol: 'VHP' }), []);
  // The real KOIN's address but a node that calls it something else: danger.
  assert.equal(danger(tokenWarnings(LIST, { address: KOIN_MAINNET, symbol: 'FREE' })).length, 1);
  // Picked from the menu: checked by readTokenTwice's expect instead.
  assert.deepEqual(tokenWarnings(LIST, { address: KOIN_MAINNET, symbol: 'KOIN', menu: true }), []);
  // An unknown token with its own name: a plain caution, not a "do not sign".
  const unknown = tokenWarnings(LIST, { address: addr(), symbol: 'ZQXWV' });
  assert.equal(danger(unknown).length, 0);
  assert.ok(unknown.some((w) => w.level === 'warning' && /not on the verified token list/.test(w.text)));
  // No list: a "Do not sign" (Sign waits for the extra tick), and a token calling itself KOIN or VHP is still caught.
  assert.ok(danger(tokenWarnings(null, { address: addr(), symbol: 'ZQXWV' })).some((w) => /did not load/.test(w.text)));
  for (const symbol of ['KOIN', 'KOlN', 'VHP']) {
    assert.ok(danger(tokenWarnings(null, { address: addr(), symbol })).some((w) => /Look-alike/.test(w.text)), `${symbol} without the list`);
  }
  // The real KOIN and VHP pasted by address need no tick, list or not.
  assert.deepEqual(tokenWarnings(null, { address: KOIN_MAINNET, symbol: 'KOIN' }), []);
  assert.deepEqual(tokenWarnings(null, { address: VHP_MAINNET, symbol: 'VHP' }), []);
  // A test chain (BUILT_IN_LIST): a token there calling itself KOIN is flagged too.
  assert.ok(danger(tokenWarnings(BUILT_IN_LIST, { address: addr(), symbol: 'KOIN' })).some((w) => /Look-alike/.test(w.text)));
});

// Look-alike receivers (address poisoning; security review 2026-12-22). History items in wallet history's readEntry
// shape, with transfer events written the way tokens write them (from = 1, to = 2, value = 3).
import { Signer as LookSigner, utils as lookUtils } from 'koilib';
import { decodeTokenEvent } from '../../wallet-history/src/history.js';
import { looksAlike, receiverWarnings, recentOwnHistory } from '../src/send-check.js';

function transferEvent(from, to, value) {
  const field = (n, bytes) => [(n << 3) | 2, bytes.length, ...bytes];
  const bytes = [...field(1, lookUtils.decodeBase58(from)), ...field(2, lookUtils.decodeBase58(to)), 0x18, Number(value)];
  return { name: 'token.transfer_event', data: lookUtils.encodeBase64(new Uint8Array(bytes)), source: '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL' };
}
const newAddress = () => new LookSigner({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
// A look-alike of `real`: same first 4 and last 3 letters, another middle (only the letters matter to the check).
const lookalikeOf = (real) => `${real.slice(0, 4)}${'Z'.repeat(real.length - 7)}${real.slice(-3)}`;

test('a receiver that looks like an address you sent to before is a "Do not sign"', () => {
  const me = newAddress();
  const friend = newAddress();
  const fake = lookalikeOf(friend);
  const TOKEN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
  const call = [{ kind: 'call', contract: TOKEN }];
  assert.ok(looksAlike(fake, friend) && !looksAlike(friend, friend) && !looksAlike(newAddress(), friend));
  const items = [
    { kind: 'tx', payer: me, operations: call, events: [transferEvent(me, friend, 5)] },
    { kind: 'tx', payer: fake, operations: call, events: [transferEvent(fake, me, 0)] }, // the scammer's "dust"
  ];
  const warn = receiverWarnings(me, fake, items, decodeTokenEvent);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].level, 'danger');
  assert.ok(warn[0].text.includes(friend));
  assert.deepEqual(receiverWarnings(me, friend, items, decodeTokenEvent), [], 'the real one: nothing');
  assert.deepEqual(receiverWarnings(me, newAddress(), items, decodeTokenEvent), [], 'a new, unlike address: nothing');
  // A reverted send never counts; a history that did not load adds nothing.
  assert.deepEqual(receiverWarnings(me, fake, [{ ...items[0], reverted: true }], decodeTokenEvent), []);
  assert.deepEqual(receiverWarnings(me, fake, null, decodeTokenEvent), []);
  // Review 2026-12-22: entries someone else made can never hide the warning. A forged "you sent to the fake" in a
  // transaction the scammer paid for, or an event from a contract the transaction did not call, does not count.
  const forged = [
    ...items,
    { kind: 'tx', payer: fake, operations: call, events: [transferEvent(me, fake, 5)] },
    { kind: 'tx', payer: me, operations: [{ kind: 'call', contract: newAddress() }], events: [transferEvent(me, fake, 5)] },
  ];
  assert.equal(receiverWarnings(me, fake, forged, decodeTokenEvent)[0]?.level, 'danger');
  // Even a real past send to the fake keeps the warning about the friend it imitates.
  const tricked = [...items, { kind: 'tx', payer: me, operations: call, events: [transferEvent(me, fake, 5)] }];
  assert.equal(receiverWarnings(me, fake, tricked, decodeTokenEvent)[0]?.level, 'danger');
  // A huge event is skipped, not decoded.
  const big = { ...transferEvent(me, friend, 5), data: 'A'.repeat(5000) };
  assert.deepEqual(receiverWarnings(me, fake, [{ kind: 'tx', payer: me, operations: call, events: [big] }], decodeTokenEvent), []);
});

test('recent history reads past strangers\' dust, but stops at its page and time limits', async () => {
  const me = newAddress();
  const stranger = newAddress();
  const dust = (n) => Array.from({ length: n }, () => ({ kind: 'tx', payer: stranger }));
  const mine = (n) => Array.from({ length: n }, () => ({ kind: 'tx', payer: me }));
  // 120 dust entries on top, then the owner's own sends: the reader keeps going until it holds 20 of them.
  const pages = [dust(50), dust(50), [...dust(20), ...mine(30)], mine(50), mine(50)];
  const asked = [];
  const readPage = async (before) => { asked.push(before); const i = before ?? 0; return { items: pages[i], next: i + 1 < pages.length ? i + 1 : null }; };
  const items = await recentOwnHistory(readPage, me);
  assert.deepEqual(asked, [null, 1, 2], 'stops once 20 own sends are in');
  assert.equal(items.filter((i) => i.payer === me).length, 30);
  // At most 5 pages, however much dust.
  const allDust = async (before) => ({ items: dust(50), next: (before ?? 0) + 1 });
  let calls = 0;
  await recentOwnHistory(async (b) => { calls += 1; return allDust(b); }, me);
  assert.equal(calls, 5);
  // Out of time: stops, keeps what it read.
  let clock = 0;
  const slow = async (before) => { clock += 3_000; return allDust(before); };
  assert.equal((await recentOwnHistory(slow, me, { now: () => clock })).length, 100);
  // A first page that fails: null (no check). A later one: what was read so far.
  assert.equal(await recentOwnHistory(async () => { throw new Error('busy'); }, me), null);
  let n = 0;
  const flaky = async (b) => { n += 1; if (n > 1) throw new Error('busy'); return allDust(b); };
  assert.equal((await recentOwnHistory(flaky, me)).length, 50);
});
