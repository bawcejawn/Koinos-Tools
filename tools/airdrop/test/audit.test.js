// Fast tests for the airdrop audit gate, against a pretend node. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAIL, PASS, WARN, assertSameCode, auditToken, judgeToken } from '../src/audit.js';
import { MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';
import { addr, fakeNode, hex } from '../../wallet-scanner/test/fake-node.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const tokenList = read('site/token-list/mainnet.json');
const sourceIndex = read('site/source-verification/records/index.json');
const files = { tokenList, sourceIndex };
const URL_ = 'https://node.example';
const TEST_CHAIN = 'test-chain-id';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const TEMPLATE_SHA = tokenList.codeTemplates[0].codeSha256;
const RECORD_SHA = sourceIndex.records[0].codeSha256;
const knownCode = tokenList.tokens.find((t) => t.tier === 'known-code');
const verifiedWithSha = tokenList.tokens.find((t) => t.tier === undefined && t.codeSha256 && t.address !== KOIN);
const ETH_COPY = tokenList.lookalikes.find((l) => l.chain === 'koinos');

const oneKey = (codeSha256) => ({ codeSha256, system: false, flags: { call: false, transaction: false, upload: false } });
const system = { codeSha256: hex('koin'), system: true, flags: { call: true, transaction: true, upload: true } };

const byId = (result) => Object.fromEntries(result.checks.map((c) => [c.id, c]));

async function audit(chain, token, network = 'mainnet', f = files) {
  return auditToken({ url: URL_, token, files: f, network, fetchFn: fakeNode(chain) });
}

test('KOIN passes: system contract, verified list', async () => {
  const r = await audit({ contracts: { [KOIN]: system }, tokens: { [KOIN]: { symbol: 'KOIN', name: 'Koin', decimals: 8 } } }, KOIN);
  assert.equal(r.pass, true);
  assert.equal(r.checkedBy, 'system');
  assert.equal(byId(r).upgrades.level, PASS);
});

test('a token running a checked code template passes, with a warning about its owner', async () => {
  const t = knownCode.address;
  const r = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: knownCode.symbol, name: knownCode.name, decimals: 8 } } }, t);
  assert.equal(r.pass, true, JSON.stringify(r.checks));
  assert.equal(r.checkedBy, 'template');
  assert.equal(byId(r).upgrades.level, WARN);
  assert.equal(r.codeSha256, TEMPLATE_SHA);
});

test("the picture book's own tokens (BUN, FLOUR) pass: their code is source-verified (records since 2026-12-16)", async () => {
  // Carl, 2026-12-09: the airdrop page refused BUN as "nobody has checked this token's code".
  const shaOf = (p) => readFileSync(new URL(p, root), 'utf8').trim();
  for (const [token, symbol, sha] of [
    ['1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc', 'BUN', shaOf('tools/book-rewards/contract/wasm.sha256')],
    ['13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb', 'FLOUR', shaOf('tools/book-flour/contract/wasm.sha256')],
  ]) {
    const r = await audit({ contracts: { [token]: oneKey(sha) }, tokens: { [token]: { symbol, name: symbol, decimals: 8 } } }, token);
    assert.equal(r.pass, true, `${symbol}: ${JSON.stringify(r.checks)}`);
    assert.equal(r.checkedBy, 'source');
  }
});

test('a brand new token with source-verified code passes, on mainnet and on a test chain', async () => {
  const t = addr('new-token');
  const chain = { contracts: { [t]: oneKey(RECORD_SHA) }, tokens: { [t]: { symbol: 'NEWT', name: 'New Token', decimals: 8 } } };
  const r = await audit(chain, t);
  assert.equal(r.pass, true, JSON.stringify(r.checks));
  assert.equal(r.checkedBy, 'source');
  const local = await audit({ ...chain, chainId: TEST_CHAIN }, t, 'test');
  assert.equal(local.pass, true);
});

test('unchecked code fails, with a link to source verification', async () => {
  const t = addr('mystery');
  const r = await audit({ contracts: { [t]: oneKey(hex('mystery')) }, tokens: { [t]: { symbol: 'MYS', decimals: 8 } } }, t);
  assert.equal(r.pass, false);
  assert.equal(byId(r).code.level, FAIL);
  assert.match(byId(r).code.title, /Nobody has checked/);
  assert.equal(byId(r).code.action.tool, 'source-verification');
});

test('a verified token whose code changed fails', async () => {
  const t = verifiedWithSha.address;
  const r = await audit({ contracts: { [t]: oneKey(hex('upgraded')) }, tokens: { [t]: { symbol: verifiedWithSha.symbol, name: verifiedWithSha.name, decimals: verifiedWithSha.decimals } } }, t);
  assert.equal(r.pass, false);
  assert.match(byId(r).code.title, /changed since it was checked/);
});

test('a verified token with its checked code passes', async () => {
  const t = verifiedWithSha.address;
  const r = await audit({ contracts: { [t]: oneKey(verifiedWithSha.codeSha256) }, tokens: { [t]: { symbol: verifiedWithSha.symbol, name: verifiedWithSha.name, decimals: verifiedWithSha.decimals } } }, t);
  assert.equal(r.pass, true, JSON.stringify(r.checks));
});

test('a known copy fails even when its code is a checked template', async () => {
  const t = ETH_COPY.address;
  const r = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: ETH_COPY.symbol, decimals: 8 } } }, t);
  assert.equal(r.pass, false);
  assert.equal(byId(r).lookalike.level, FAIL);
  assert.match(byId(r).lookalike.title, /known copy/);
});

test('a look-alike name fails, and hidden letters fail on any chain', async () => {
  const t = addr('fake-koin');
  const chain = { contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'KOlN', decimals: 8 } } };
  const r = await audit(chain, t);
  assert.equal(r.pass, false);
  assert.match(byId(r).lookalike.title, /reads like KOIN/);
  const hidden = { chainId: TEST_CHAIN, contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'KОIN', decimals: 8 } } };
  const h = await audit(hidden, t, 'test');
  assert.equal(h.pass, false);
  assert.match(byId(h).lookalike.title, /hidden letters/);
});

test('a name one letter off a verified token is a warning, not a fail', async () => {
  const t = addr('almost-koin');
  const r = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'KQIN', decimals: 8 } } }, t);
  assert.equal(byId(r).lookalike.level, WARN);
  assert.match(byId(r).lookalike.title, /almost KOIN, but it is a different token/);
});

test('fails closed: not a token, no contract, unreadable code, missing lists', async () => {
  const t = addr('x');
  const notToken = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: {} }, t);
  assert.equal(notToken.pass, false);
  assert.equal(byId(notToken).token.level, FAIL);

  const wallet = await audit({ contracts: {}, tokens: { [t]: { symbol: 'X', decimals: 8 } } }, t);
  assert.equal(wallet.pass, false);
  assert.match(byId(wallet).code.title, /No contract/);

  const broken = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'X', decimals: 8 } }, fail: { 'chain.invoke_system_call': 'http' } }, t);
  assert.equal(broken.pass, false);
  assert.match(byId(broken).code.title, /Could not read which code/);

  const noLists = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'X', decimals: 8 } } }, t, 'mainnet', {});
  assert.equal(noLists.pass, false);

  const damaged = await audit({ contracts: { [t]: oneKey(TEMPLATE_SHA) }, tokens: { [t]: { symbol: 'X', decimals: 8 } } }, t, 'mainnet', { tokenList: { broken: true }, sourceIndex: { broken: true } });
  assert.equal(damaged.pass, false);
  assert.ok(damaged.notes.length >= 2);
});

test('a test chain does not count mainnet token-list addresses, only code', async () => {
  const t = verifiedWithSha.address;
  const r = await audit({ chainId: TEST_CHAIN, contracts: { [t]: oneKey(hex('other')) }, tokens: { [t]: { symbol: verifiedWithSha.symbol, decimals: 8 } } }, t, 'test');
  assert.equal(r.pass, false);
  assert.match(byId(r).code.title, /Nobody has checked/);
});

test('the network picked must match the node', async () => {
  await assert.rejects(audit({ chainId: TEST_CHAIN, contracts: {}, tokens: {} }, KOIN, 'mainnet'), /not on Koinos mainnet/);
  await assert.rejects(audit({ chainId: MAINNET_CHAIN_ID, contracts: {}, tokens: {} }, KOIN, 'test'), /on Koinos mainnet, not a test chain/);
  await assert.rejects(audit({ contracts: {}, tokens: {} }, `${KOIN.slice(0, -1)}x`), /not a Koinos address/);
});

test('judgeToken with no facts never passes', () => {
  assert.equal(judgeToken({ address: KOIN, chainId: MAINNET_CHAIN_ID, info: null, state: null }, files).pass, false);
});

test('assertSameCode stops when the token was upgraded after the audit', async () => {
  const t = addr('t');
  const fetchFn = fakeNode({ contracts: { [t]: oneKey(TEMPLATE_SHA) } });
  await assertSameCode({ url: URL_, token: t, codeSha256: TEMPLATE_SHA, fetchFn });
  await assert.rejects(assertSameCode({ url: URL_, token: t, codeSha256: hex('old'), fetchFn }), /code changed after it passed/);
});

test('the gate only reads', async () => {
  const chain = { contracts: { [KOIN]: system }, tokens: { [KOIN]: { symbol: 'KOIN', name: 'Koin', decimals: 8 } } };
  await audit(chain, KOIN);
  for (const c of chain.calls) assert.match(c.method, /^chain\.(get_chain_id|read_contract|invoke_system_call)$/);
});

test('code rebuilt with a small change is never called plain public source', () => {
  const edited = sourceIndex.records.find((r) => r.edited);
  const r = judgeToken({ address: addr('copy'), chainId: MAINNET_CHAIN_ID, info: { symbol: 'ZZQ', name: 'Z', decimals: 8 }, state: { exists: true, codeSha256: edited.codeSha256, system: false, flags: {} } }, files);
  const code = byId(r).code;
  assert.doesNotMatch(code.title, /source code is verified/);
  assert.match(code.detail, /plus a small change/);
});
