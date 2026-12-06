// Allowance checks for sealed contracts: every branch, with stand-ins for the node. Each check must fail closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoAllowances, checkSetupAccount } from '../src/sealed.js';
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
