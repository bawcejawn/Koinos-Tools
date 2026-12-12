// Audit AB-114, page half (2026-12-11): the amounts a person reads are raw amounts turned into tokens with each token's
// decimals, and named by its symbol. Both came from the first node only, so a lying node could show "wants 1 KOIN" for
// a deal that takes 100 KOIN. On mainnet a take and a new deal now confirm decimals and symbol on a second node run by
// another site, against what the page showed and what the first node says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, utils } from 'koilib';
import {
  DEPLOYMENTS, ESCROW_ABI, MAINNET_CHAIN_ID, TEMPLATE_CODE, confirmTokensOnSecondNode, secondNodeProblem, sendEscrowAction,
} from '../src/escrow.js';

const ser = new Serializer(ESCROW_ABI.koilib_types);
const MAKER = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const TAKER = '18dpnf6eA7JvDH27is3UXC4vgwakjCbbAE';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const GIVE = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const FIRST = 'https://api.koinos.io';
const SECOND = 'https://api.koinosblocks.com';
const ENTRY_INFO = ESCROW_ABI.methods.get_info.entry_point;
const ENTRY_DEAL = ESCROW_ABI.methods.get_deal.entry_point;
const SYMBOL = 0xb76a7ca1;
const NAME = 0x82a3537f;
const DECIMALS = 0xee80fd2f;
const b64 = (u8) => utils.encodeBase64url(u8);
const str = (s) => Uint8Array.from([0x0a, Buffer.byteLength(s), ...Buffer.from(s)]);
const u32 = (n) => Uint8Array.from([0x08, n]);
const DEAL = { id: '7', maker: MAKER, give_token: GIVE, give_amount: '100000000', get_token: KOIN, get_amount: '10000000000', deadline: String(Date.now() + 5 * 86_400_000), note: '', state: 1 };

const codeOf = (name) => Object.keys(TEMPLATE_CODE).find((k) => TEMPLATE_CODE[k] === name);
function metaAnswer(template) {
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(codeOf(template), 'hex')]);
  return b64(Uint8Array.from([0x0a, hash.length + 8, 0x0a, hash.length, ...hash, 0x18, 1, 0x20, 1, 0x28, 1]));
}

// a node's token answers: { decimals, symbol } per token (KOIN and GIVE)
const honest = { [KOIN]: { decimals: 8, symbol: 'KOIN' }, [GIVE]: { decimals: 8, symbol: 'GIVE' } };
function tokenAnswer(tokens, contract, entry) {
  const t = tokens[contract];
  if (!t) return null;
  if (entry === SYMBOL) return str(t.symbol);
  if (entry === NAME) return str('Token');
  if (entry === DECIMALS) return u32(t.decimals);
  return null;
}

function nodeProvider(tokens, seen, template) {
  return {
    getChainId: async () => { seen.asked += 1; return MAINNET_CHAIN_ID; },
    getHeadInfo: async () => ({ head_block_time: String(Date.now()) }),
    readContract: async (op) => {
      seen.asked += 1;
      if (op.entry_point === ENTRY_INFO) return { result: b64(await ser.serialize({ template, deal_count: '7', max_days: 366 }, 'escrow.info')) };
      if (op.entry_point === ENTRY_DEAL) { seen.deal += 1; return { result: b64(await ser.serialize(DEAL, 'escrow.deal')) }; }
      const t = tokenAnswer(tokens, op.contract_id, op.entry_point);
      if (t) return { result: b64(t) };
      throw new Error('no such entry point');
    },
    getAccountRc: async () => { seen.estimate = true; throw new Error('STOP AT ESTIMATE'); },
    call: async (m) => { throw new Error(`unexpected ${m}`); },
  };
}

function fakeFetch(first, second, template) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const tokens = String(url).startsWith(SECOND) ? second : first;
    let result;
    if (method === 'chain.invoke_system_call') result = { value: metaAnswer(template) };
    else if (method === 'chain.get_chain_id') result = { chain_id: MAINNET_CHAIN_ID };
    else if (method === 'chain.read_contract') {
      const t = tokenAnswer(tokens, params.contract_id, Number(params.entry_point));
      if (!t) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'no such entry point' } }));
      result = { result: b64(t) };
    } else return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: `unexpected ${method}` } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

async function run({ action = 'take', first = honest, second = honest, shown = honest, secondNodeUrl = SECOND, template = 'koinos-tools-escrow/1', form } = {}) {
  const seen1 = { deal: 0, estimate: false, asked: 0 };
  const seen2 = { deal: 0, estimate: false, asked: 0 };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(first, second, template);
  let wallet = false;
  const signer = { getAddress: () => (action === 'take' ? TAKER : MAKER), signTransaction: async () => { wallet = true; throw new Error('WALLET OPENED'); } };
  let error;
  try {
    await sendEscrowAction({
      provider: nodeProvider(first, seen1, template), nodeUrl: FIRST, signer, escrow: DEPLOYMENTS.mainnet, network: 'mainnet',
      action, id: 7n, form, verified: [KOIN, GIVE], secondProvider: nodeProvider(second, seen2, template), secondNodeUrl, shown,
    });
  } catch (e) { error = e; } finally { globalThis.fetch = realFetch; }
  return { error, wallet, seen1, seen2 };
}

test('AB-114 legitimate use: two agreeing nodes and what the page showed let a take reach the Mana estimate', async () => {
  const r = await run();
  assert.equal(r.seen2.deal, 1, 'the second node was asked for the deal');
  assert.equal(r.seen1.estimate, true, `the take did not reach the estimate step: ${r.error?.message}`);
  // a token the page could not name (it showed base units) needs no shown entry
  const partly = await run({ shown: { [KOIN]: honest[KOIN] } });
  assert.equal(partly.seen1.estimate, true, partly.error?.message);
});

test('AB-114: a take is refused when the second node disagrees about the wanted token\'s decimals', async () => {
  const lying = { ...honest, [KOIN]: { decimals: 10, symbol: 'KOIN' } }; // 100 KOIN would read as 1 KOIN
  for (const r of [await run({ first: lying, shown: lying }), await run({ second: lying })]) {
    assert.equal(r.seen1.estimate, false, 'the take reached the Mana estimate');
    assert.equal(r.wallet, false);
    assert.match(r.error.message, /Two nodes disagree about the token 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK \(decimals[^)]*\)[\s\S]*Nothing was sent\.$/);
  }
});

test('AB-114: a first node that lied only while the deal was shown is caught (the page says what it showed)', async () => {
  const r = await run({ shown: { ...honest, [KOIN]: { decimals: 10, symbol: 'KOIN' } } });
  assert.equal(r.seen1.estimate, false);
  assert.match(r.error.message, /disagree about the token .*decimals: the page showed/);
  // the same for the give side
  const g = await run({ shown: { ...honest, [GIVE]: { decimals: 6, symbol: 'GIVE' } } });
  assert.match(g.error.message, /disagree about the token 12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq/);
});

test('AB-114: a different symbol is refused too', async () => {
  const r = await run({ second: { ...honest, [GIVE]: { decimals: 8, symbol: 'KOIN' } } });
  assert.equal(r.seen1.estimate, false);
  assert.match(r.error.message, /disagree about the token 12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq \(symbol/);
});

test('AB-114: on mainnet the second node must be another site, and the page must say what it showed', async () => {
  for (const url of [FIRST, `${FIRST}/`, 'https://api.koinos.io/jsonrpc', 'not a url', '']) {
    const r = await run({ secondNodeUrl: url });
    assert.ok(r.error, url);
    assert.equal(r.seen1.asked + r.seen2.asked, 0, `a node was asked although the second node is ${url}`);
  }
  assert.match((await run({ secondNodeUrl: FIRST })).error.message, /same as the first/);
  const none = await run({ shown: null });
  assert.match(none.error.message, /did not say how it showed this deal's tokens/);
  assert.equal(none.seen1.asked, 0);
  assert.equal(secondNodeProblem(FIRST, SECOND), '');
  assert.match(secondNodeProblem('https://api.koinos.io', 'https://api.koinos.io:443/'), /same as the first/);
});

test('AB-114: a new deal on mainnet confirms the decimals it turns the typed amounts with on the second node', async () => {
  const form = { giveToken: GIVE, giveAmount: '1', getToken: KOIN, getAmount: '100', taker: '', days: '3', note: '' };
  const ok = await run({ action: 'create', template: 'koinos-tools-escrow/2', form, shown: {} });
  assert.doesNotMatch(String(ok.error?.message), /disagree|second node/, ok.error?.message);
  assert.match(ok.error.message, /allowances/, 'reached the step after the token check (the allowance check, not faked here)');
  const lying = await run({ action: 'create', template: 'koinos-tools-escrow/2', form, shown: {}, first: { ...honest, [KOIN]: { decimals: 6, symbol: 'KOIN' } } });
  assert.match(lying.error.message, /Two nodes disagree about the token 19GYj/);
  assert.equal(lying.wallet, false);
  const noSecond = await run({ action: 'create', template: 'koinos-tools-escrow/2', form, secondNodeUrl: '' });
  assert.match(noSecond.error.message, /No second node/);
});

test('confirmTokensOnSecondNode: a node that cannot read the token stops the action', async () => {
  const read = async () => { throw new Error('busy'); };
  await assert.rejects(confirmTokensOnSecondNode({ provider: {}, nodeUrl: SECOND, tokens: [KOIN], read }), /could not confirm the token .*busy.*Nothing was sent\./);
  await assert.rejects(confirmTokensOnSecondNode({ provider: null, nodeUrl: SECOND, tokens: [KOIN], read }), /No second node/);
  let n = 0;
  await confirmTokensOnSecondNode({ provider: {}, nodeUrl: SECOND, tokens: [KOIN, KOIN, GIVE], read: async (_u, _p, t) => { n += 1; return { decimals: 8, symbol: honest[t].symbol }; }, shown: honest });
  assert.equal(n, 2, 'each token once');
});
