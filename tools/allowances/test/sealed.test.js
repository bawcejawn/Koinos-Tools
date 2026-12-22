// Allowance checks for sealed contracts: every branch, with stand-ins for the node. Each check must fail closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POB, assertNoAllowances, assertNoBlockKey, checkSetupAccount, hasBlockKey } from '../src/sealed.js';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { utils } from 'koilib';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { MAINNET_TOKENS } from '../src/allowances.js';

const ACCOUNT = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const TOKEN = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const KOIN = MAINNET_TOKENS[0].address;
const clean = { rows: [], checked: [], unsupported: [], failed: [], incomplete: [], history: { available: true, complete: true, tokens: [] }, skipped: 0 };
const setup = (wallet, nonce = 0, opts = {}) => checkSetupAccount({}, ACCOUNT, { ...opts, deps: { readNonce: async () => nonce, checkWallet: async (_p, _a, o) => { setup.asked = o; return { ...clean, ...wallet }; } } });

test('set-up account: a new account with no allowances passes; KOIN and VHP are checked on mainnet', async () => {
  await setup({});
  assert.deepEqual(setup.asked.knownTokens, []);
  await setup({}, 0, { network: 'mainnet', tokens: [TOKEN] });
  assert.deepEqual(setup.asked.knownTokens, MAINNET_TOKENS.map((t) => t.address));
  assert.deepEqual(setup.asked.extraTokens, [TOKEN]);
});

test('set-up account: refused if it ever sent a transaction, or has an allowance', async () => {
  await assert.rejects(setup({}, 1), /already sent transactions/);
  await assert.rejects(setup({ rows: [{ spender: TOKEN, token: { symbol: 'TKN' }, value: 1n }] }), /has given token allowances \(1BRm.* on TKN\)/);
});

test('set-up account: anything that could not be checked refuses', async () => {
  for (const wallet of [
    { failed: [{ address: KOIN, message: 'x' }] },
    { incomplete: [TOKEN] },
    { unsupported: [{ address: TOKEN }], history: { available: true, complete: true, tokens: [TOKEN] } },
    { history: { available: false, complete: false, tokens: [] } },
    { history: { available: true, complete: false, tokens: [] } },
    { skipped: 3 },
  ]) await assert.rejects(setup(wallet), /Could not check every allowance/, JSON.stringify(wallet));
  // a token that can't list allowances and that the account never approved on is fine
  await setup({ unsupported: [{ address: TOKEN }] });
});

const deposit = (answers, { allowance = false, network = 'test' } = {}) => {
  const asked = [];
  return assertNoAllowances({}, ACCOUNT, [TOKEN], {
    network,
    deps: {
      listAllowances: async (_p, token) => { asked.push(token); return { supported: true, allowances: [], complete: true, ...answers[token] }; },
      answersAllowance: async () => allowance,
      hasBlockKey: async () => false,
    },
  }).then(() => asked);
};

test('deposits: no allowances passes; on mainnet KOIN and VHP are checked too', async () => {
  assert.deepEqual(await deposit({}), [TOKEN]);
  assert.deepEqual(await deposit({}, { network: 'mainnet' }), [TOKEN, ...MAINNET_TOKENS.map((t) => t.address)]);
});

test('deposits: refused when the contract address has an allowance, or the list is cut short', async () => {
  await assert.rejects(deposit({ [TOKEN]: { allowances: [{ spender: KOIN, value: 5n }] } }), /gave 19GY.* permission to move its tokens/);
  await assert.rejects(deposit({ [TOKEN]: { complete: false } }), /Could not read the allowances/);
  await assert.rejects(deposit({ [KOIN]: { allowances: [{ spender: TOKEN, value: 1n }] } }, { network: 'mainnet' }), /permission/);
});

test('deposits: a token that keeps allowances but can\'t list them is refused; one with no allowances at all passes', async () => {
  await assert.rejects(deposit({ [TOKEN]: { supported: false } }, { allowance: true }), /Could not read the allowances/);
  assert.deepEqual(await deposit({ [TOKEN]: { supported: false } }, { allowance: false }), [TOKEN]);
  // KOIN and VHP must always list them on mainnet
  await assert.rejects(deposit({ [KOIN]: { supported: false } }, { network: 'mainnet' }), /Could not read the allowances/);
});

// A pretend mainnet node, asked through the real provider, so the shapes of its answers and refusals are real too.
async function withNode(reply, run) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const call = JSON.parse(body);
      calls.push(call);
      const [status, answer] = reply(call);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...answer }));
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  try {
    return await run(new TimeoutProvider([`http://127.0.0.1:${server.address().port}`]), calls);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const NO_KEY = [200, { error: { code: -32603, message: 'given address has no public key record', data: '{"code":1,"logs":[]}' } }];
const A_KEY = [200, { result: { result: utils.encodeBase64url(new Uint8Array([0x0a, 2, 1, 2])) } }];

test('block key: asks the PoB contract the registry knows for exactly this address', async () => {
  const pob = JSON.parse(readFileSync(new URL('../../../site/abi-registry/abis/pob.json', import.meta.url), 'utf8'));
  await withNode(() => A_KEY, async (provider, calls) => {
    assert.equal(await hasBlockKey(provider, ACCOUNT), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].params.contract_id, POB);
    assert.equal(Number(calls[0].params.entry_point), pob.methods.get_public_key.entry_point);
    assert.deepEqual([...utils.decodeBase64url(calls[0].params.args)], [0x0a, 25, ...utils.decodeBase58(ACCOUNT)]);
  });
});

test('block key: only "no public key record" (or an empty answer) means none; every other failure refuses', async () => {
  const check = (reply) => withNode(() => reply, (provider) => assertNoBlockKey(provider, ACCOUNT, { network: 'mainnet' }));
  await check(NO_KEY);
  await check([200, { result: {} }]);
  await assert.rejects(check(A_KEY), /has a block-producing key/);
  await assert.rejects(check([200, { error: { code: -32603, message: 'contract does not exist' } }]), /Could not check/);
  await assert.rejects(check([200, { error: { code: -32603, message: 'busy' } }]), /Could not check/);
  await assert.rejects(assertNoBlockKey({ readContract: async () => { throw new TypeError('Failed to fetch'); } }, ACCOUNT, { network: 'mainnet' }), /Could not check/);
  await assert.rejects(assertNoBlockKey({ readContract: async () => undefined }, ACCOUNT, { network: 'mainnet' }), /Could not check/);
});

test('block key at set-up: a key found refuses; an unclear answer does not stop the set-up', async () => {
  const check = (reply) => withNode(() => reply, (provider) => assertNoBlockKey(provider, ACCOUNT, { network: 'mainnet', unclearIsFine: true }));
  await assert.rejects(check(A_KEY), /has a block-producing key/);
  await check(NO_KEY);
  await check([200, { error: { code: -32603, message: 'other words' } }]);
});

test('block key: a test chain is never asked', async () => {
  await assertNoBlockKey({ readContract: () => assert.fail('asked') }, ACCOUNT);
});

test('deposits: VHP on mainnet is refused when the contract address has a block key; other tokens are not', async () => {
  const put = (token, found) => assertNoAllowances({}, ACCOUNT, [token], {
    network: 'mainnet',
    deps: { listAllowances: async () => ({ supported: true, allowances: [], complete: true }), hasBlockKey: found },
  });
  const VHP = MAINNET_TOKENS[1].address;
  await assert.rejects(put(VHP, async () => true), /has a block-producing key/);
  await assert.rejects(put(VHP, async () => { throw new Error('busy'); }), /Could not check/);
  await put(VHP, async () => false);
  await put(TOKEN, async () => true);
});
