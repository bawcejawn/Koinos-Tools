// Fast tests for the wallet safety scanner, against a pretend node (test/fake-node.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KNOWN_APPS, LEVELS, NodeSaid, argsBase64, MAINNET_BASE_TOKENS, MAINNET_CHAIN_ID, READ_METHODS, UNLIMITED, buildFindings, groupFindings, buildKnowledge, checkFiles, describeSpender,
  encodeMessage, formatAmount, healthScore, listAllowances, loadSiteFiles, lookUpContract, ENTRY, reachableNode, readActivity, rpc, scanWallet, verdict,
} from '../src/scanner.js';
import { base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { MAINNET } from '../../swap-quote/src/venues.js';
import { addr, approveEvent, fakeNode, hex, history, sentTx, transferEvent } from './fake-node.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const files = {
  tokenList: read('site/token-list/mainnet.json'),
  sourceIndex: read('site/source-verification/records/index.json'),
  watchlist: read('site/upgrade-transparency/watchlist.json'),
};
const URL_ = 'https://node.example';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const ETH_COPY = files.tokenList.lookalikes.find((l) => l.chain === 'koinos').address;
const KOINDX = KNOWN_APPS[0].address;
const system = { codeSha256: hex('system'), system: true, flags: { call: true, transaction: true, upload: true } };
const oneKey = (w) => ({ codeSha256: hex(w), system: false, flags: { call: false, transaction: false, upload: false } });

const W = addr('wallet');
const FAKE_KOIN = addr('fake-koin');
const XYZ = addr('xyz');
const UNKNOWN = addr('unknown-app');
const PLAIN = addr('plain-wallet');

// A wallet with a bit of everything.
function busyChain() {
  return {
    contracts: { [KOIN]: system, [VHP]: system, [KOINDX]: oneKey('koindx'), [UNKNOWN]: oneKey('unknown'), [FAKE_KOIN]: oneKey('fk'), [ETH_COPY]: oneKey('eth'), [XYZ]: oneKey('xyz') },
    tokens: {
      [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 10_00000000 }, allowances: { [W]: [[KOINDX, 5_00000000], [PLAIN, UNLIMITED]] } },
      [VHP]: { symbol: 'VHP', decimals: 8, balances: { [W]: 0 }, allowances: { [W]: [[UNKNOWN, UNLIMITED]] } },
      [FAKE_KOIN]: { symbol: 'KOlN', decimals: 8, balances: { [W]: 100_00000000 } },
      [ETH_COPY]: { symbol: 'ETH', decimals: 8, balances: { [W]: 1_00000000 }, noAllowances: true },
      [XYZ]: { symbol: 'XYZ', decimals: 2, balances: { [W]: 300 } },
    },
    history: {
      [W]: history(W, [
        sentTx(W, { calls: [UNKNOWN], events: [approveEvent(VHP, W, UNKNOWN, UNLIMITED)] }),
        sentTx(W, { calls: [KOINDX], events: [approveEvent(KOIN, W, KOINDX, 5_00000000)] }),
        sentTx(addr('someone'), { calls: [FAKE_KOIN], events: [transferEvent(FAKE_KOIN, addr('someone'), W)] }),
        sentTx(addr('someone'), { calls: [ETH_COPY], events: [transferEvent(ETH_COPY, addr('someone'), W)] }),
        sentTx(addr('someone'), { calls: [XYZ], events: [transferEvent(XYZ, addr('someone'), W)] }),
      ]),
    },
  };
}

test('health score: fix-now items cost 25, look-at items cost 10, and a clean scan celebrates', () => {
  const clean = healthScore([{ level: 'ok', kind: 'tokens-verified', title: '1 verified token held: KOIN.', detail: '' }]);
  assert.equal(clean.score, 100);
  assert.equal(clean.fixed, true);
  assert.equal(clean.todos.length, 0);
  assert.equal(clean.label, 'All clear');
  assert.match(clean.cheer, /All clear/);

  const messy = healthScore([
    { level: 'danger', kind: 'allowance', title: 'A plain wallet may spend your KOIN.', detail: 'Cancel it.' },
    { level: 'warning', kind: 'allowance', title: 'A known app may spend your VHP.', detail: 'Look at it.' },
    { level: 'info', kind: 'token', title: 'You hold XYZ.', detail: 'Not reviewed.' },
  ]);
  assert.equal(messy.score, 65);
  assert.equal(messy.fixed, false);
  assert.equal(messy.label, 'Fix these first', 'a red item is never called "needs a look"');
  assert.equal(healthScore([{ level: 'warning', kind: 'allowance', title: 'x' }, { level: 'warning', kind: 'token', title: 'y' }, { level: 'warning', kind: 'token', title: 'z' }]).label, 'Needs a look');

  // Small approvals to known apps are no to-do, but the card still says they exist.
  const small = healthScore([{ level: 'info', kind: 'allowance', title: 'A Few Pools may spend your KOIN (up to 5 KOIN).' }]);
  assert.equal(small.fixed, true);
  assert.match(small.cheer, /One known app may still spend a set amount/);
  assert.doesNotMatch(small.cheer, /Nothing we checked can take/);
  assert.deepEqual(messy.todos.map((t) => t.level), ['danger', 'warning']);

  const unfinished = healthScore([
    { level: 'info', kind: 'retry', title: '1 check did not load', detail: 'Scan again.' },
    { level: 'ok', kind: 'tokens-verified', title: 'fine', detail: '' },
  ]);
  assert.equal(unfinished.score, 100);
  assert.equal(unfinished.complete, false);
  assert.equal(unfinished.fixed, false);
  assert.match(unfinished.note, /not final/);

  const floor = healthScore(Array.from({ length: 6 }, (_, i) => ({ level: 'danger', kind: 'token', title: `bad ${i}`, detail: '' })));
  assert.equal(floor.score, 0);
  assert.equal(floor.label, 'Fix these first');
  assert.equal(floor.todos.length, 6);
});

test('a busy wallet: every risk is found, worst first, and the verdict says fix now', async () => {
  const chain = busyChain();
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain) });
  const by = (kind, address) => r.findings.filter((x) => x.kind === kind && (!address || x.address === address));

  assert.equal(r.verdict.level, 'danger');
  assert.deepEqual(r.findings.map((x) => x.level), [...r.findings.map((x) => x.level)].sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b)));

  // Allowances: unlimited to a plain wallet and to an unknown contract are dangers; KoinDX limited is info.
  assert.equal(by('allowance', PLAIN)[0].level, 'danger');
  assert.match(by('allowance', PLAIN)[0].title, /plain wallet may spend your KOIN \(no limit\)/);
  assert.equal(by('allowance', UNKNOWN)[0].level, 'danger');
  assert.match(by('allowance', UNKNOWN)[0].detail, /Whoever holds its key can replace its code/);
  assert.equal(by('allowance', KOINDX)[0].level, 'info');
  assert.match(by('allowance', KOINDX)[0].title, /^KoinDX swap \(periphery\) may spend your KOIN \(up to 5 KOIN\)/);
  for (const a of by('allowance')) assert.equal(a.action.tool, 'allowances');

  // Tokens: a disguised KOIN (Latin l for I) and a known copy are dangers; XYZ is unreviewed (info).
  assert.equal(by('token', FAKE_KOIN)[0].level, 'danger');
  assert.match(by('token', FAKE_KOIN)[0].title, /reads like KOIN/);
  assert.match(by('token', FAKE_KOIN)[0].detail, /Its symbol is "KOlN", not "KOIN": the letters only look alike/);
  assert.equal(by('token', ETH_COPY)[0].level, 'danger');
  assert.match(by('token', ETH_COPY)[0].title, /known copy of vETH/);
  assert.equal(by('token', XYZ)[0].level, 'info');
  assert.match(by('token', XYZ)[0].title, /You hold 3 XYZ/);
  assert.match(by('tokens-verified')[0].title, /1 verified token held: KOIN/);

  // History was complete, nothing failed.
  assert.equal(by('coverage').length, 0);
  assert.equal(by('failed').length, 0);
  const health = healthScore(r.findings);
  assert.ok(health.score < 100);
  assert.equal(health.fixed, false);
  assert.ok(health.todos.some((t) => /plain wallet may spend your KOIN/.test(t.title)));
  assert.ok(health.todos.some((t) => t.level === 'danger'));
  // Only read calls were made.
  for (const c of chain.calls) assert.ok(READ_METHODS.includes(c.method), c.method);
});

test('a clean wallet gets a calm answer', async () => {
  const chain = {
    contracts: { [KOIN]: system, [VHP]: system },
    tokens: { [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 5 } }, [VHP]: { symbol: 'VHP', decimals: 8 } },
    history: { [W]: [] },
  };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain) });
  assert.equal(r.verdict.level, 'ok');
  assert.deepEqual(r.findings.map((x) => x.kind), ['tokens-verified']);
  assert.match(verdict(r.findings).text, /No problems found/);
  const health = healthScore(r.findings);
  assert.equal(health.score, 100);
  assert.equal(health.fixed, true);
  assert.match(health.cheer, /Nice work/);
});

test('a node without wallet history: KOIN and VHP are still checked, and the page says the scan is partial', async () => {
  const chain = busyChain();
  chain.history = null;
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain) });
  assert.deepEqual(r.tokens.map((t) => t.address), MAINNET_BASE_TOKENS);
  assert.ok(r.findings.some((x) => x.kind === 'coverage' && x.partial && /no wallet history/.test(x.title)));
  assert.equal(healthScore(r.findings).fixed, false);
  assert.match(healthScore(r.findings).note, /not final/);
  // The allowances on KOIN and VHP are still found.
  assert.ok(r.findings.some((x) => x.kind === 'allowance' && x.address === PLAIN));
});

test('a node that fails part way never gives an all-clear', async () => {
  const chain = busyChain();
  chain.fail = { 'chain.read_contract': 'http' };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain) });
  assert.notEqual(r.verdict.level, 'ok');
  // A node that breaks is one calm "scan again" line, not orange findings about the wallet.
  assert.equal(r.findings.filter((x) => x.kind === 'retry').length, 1);
  assert.ok(r.findings.find((x) => x.kind === 'retry').addresses.length >= 2);

  const broken = busyChain();
  broken.fail = { 'chain.invoke_system_call': 'http' };
  const r2 = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(broken) });
  assert.ok(r2.findings.some((x) => x.kind === 'retry' && x.addresses.includes(W)));
  // A spender that could not be looked up is not called safe.
  assert.equal(r2.findings.find((x) => x.kind === 'allowance' && x.address === KOINDX).level, 'warning');
});

test('history that breaks part way is reported, with what was found so far', async () => {
  const chain = busyChain();
  let n = 0;
  const base = fakeNode(chain);
  const fetchFn = async (url, init) => {
    if (JSON.parse(init.body).method === 'account_history.get_account_history' && ++n > 1) return { ok: false, status: 502, json: async () => ({}) };
    return base(url, init);
  };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn, limits: { historyPage: 2 }, sleep: async () => {} });
  // The node stopped answering: "scan again", never a warning about the wallet itself.
  const line = r.findings.find((x) => x.kind === 'retry' && /history did not load to the end/.test(x.title));
  assert.equal(line?.level, 'info');
  assert.match(line.detail, /not a problem with the wallet/);
  assert.equal(r.verdict.level, 'danger');
  assert.match(r.verdict.text, /click Scan again/);
  assert.equal(healthScore(r.findings).complete, false);
});

test('a used contract the node did not answer for is said out loud, never a silent all-clear', async () => {
  const USED = addr('used-app');
  const chain = busyChain();
  chain.tokens = { [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 10_00000000 } }, [VHP]: { symbol: 'VHP', decimals: 8, balances: { [W]: 0 } } };
  chain.history = { [W]: history(W, [sentTx(W, { calls: [USED] })]) };
  const base = fakeNode(chain);
  let lookups = 0;
  const fetchFn = async (url, init) => {
    // The first look-up is the wallet itself; the second is the contract it used.
    if (JSON.parse(init.body).method === 'chain.invoke_system_call' && ++lookups > 1) throw new TypeError('Failed to fetch');
    return base(url, init);
  };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn, sleep: async () => {} });
  assert.ok(r.contracts.get(USED).error);
  assert.equal(r.verdict.level, 'incomplete');
  assert.deepEqual(r.findings.find((x) => x.kind === 'retry').addresses, [USED]);
  assert.equal(healthScore(r.findings).fixed, false);
});

test('reachableNode: the first node that answers, and the first error when none does', async () => {
  const good = fakeNode(busyChain());
  const only = (up) => async (url, init) => { if (!up.includes(url)) throw new TypeError('Failed to fetch'); return good(url, init); };
  const opts = { sleep: async () => {}, retries: 0 };
  assert.equal((await reachableNode(['https://a.example', 'https://b.example'], { ...opts, fetchFn: only(['https://a.example', 'https://b.example']) })).url, 'https://a.example');
  const second = await reachableNode(['https://a.example', 'https://b.example'], { ...opts, fetchFn: only(['https://b.example']) });
  assert.equal(second.url, 'https://b.example');
  assert.ok(second.chainId);
  await assert.rejects(reachableNode(['https://a.example', 'https://b.example'], { ...opts, fetchFn: only([]) }), /node did not answer/);
  await assert.rejects(reachableNode([], opts), /No node/);
});

test('only the newest history is read, and the page says so', async () => {
  const chain = busyChain();
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain), limits: { historyEntries: 2, historyPage: 1 } });
  assert.equal(r.activity.scanned, 2);
  assert.ok(r.findings.some((x) => x.kind === 'coverage' && /newest 2 history entries/.test(x.title)));
});

test('network guard: mainnet must be mainnet, a test chain must not be', async () => {
  const test = busyChain();
  test.chainId = 'local-chain-id';
  await assert.rejects(scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(test) }), /not on Koinos mainnet/);
  await assert.rejects(scanWallet({ url: URL_, owner: W, files, network: 'test', fetchFn: fakeNode(busyChain()) }), /is on Koinos mainnet/);
  // On a test chain, mainnet lists are not used (addresses differ), and the page says so.
  const r = await scanWallet({ url: URL_, owner: W, files, network: 'test', fetchFn: fakeNode(test), extraTokens: [XYZ] });
  assert.ok(r.findings.some((x) => /token list is for Koinos mainnet/.test(x.title)));
  assert.ok(!r.findings.some((x) => /KoinDX/.test(x.title)), 'mainnet app names are not used on a test chain');
});

test('a bad address is refused before anything is read', async () => {
  const chain = busyChain();
  await assert.rejects(scanWallet({ url: URL_, owner: `${W.slice(0, -1)}x`, files, fetchFn: fakeNode(chain) }), /not a Koinos address/);
  assert.equal(chain.calls.length, 0);
});

test('history: approvals given TO the wallet, reverted and other people\'s transactions are not the wallet\'s', async () => {
  const other = addr('other');
  const TKN = addr('tkn');
  const chain = {
    history: {
      [W]: history(W, [
        sentTx(other, { calls: [UNKNOWN], events: [approveEvent(TKN, other, W, 7)] }),
        sentTx(W, { calls: [XYZ], reverted: true }),
        sentTx(W, { calls: [KOINDX, KOINDX, W] }),
      ]),
    },
  };
  const a = await readActivity(URL_, W, { fetchFn: fakeNode(chain) });
  assert.deepEqual([...a.approved], []);
  assert.deepEqual([...a.called], [[KOINDX, 2]]);
  assert.equal(a.complete, true);
  assert.equal(a.scanned, 3);
});

test('activity: a first-page node error means no history, but a busy or rate-limited node is reported as an error', async () => {
  const none = await readActivity(URL_, W, { fetchFn: fakeNode({ history: null }) });
  assert.equal(none.available, false);
  const limited = async () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'rate limit reached' } }) });
  const busy = await readActivity(URL_, W, { fetchFn: limited });
  assert.equal(busy.available, true);
  assert.match(busy.error, /rate limit/);
});

test('allowances: paging reads every spender, and odd tokens are handled', async () => {
  const TKN = addr('tkn');
  const spenders = Array.from({ length: 123 }, (_, i) => addr(`s${i}`));
  const chain = { tokens: { [TKN]: { symbol: 'TKN', allowances: { [W]: [...spenders.map((s) => [s, 1]), [addr('zero'), 0]] } }, [XYZ]: { symbol: 'XYZ', noAllowances: true } } };
  const fetchFn = fakeNode(chain);
  const all = await listAllowances(URL_, TKN, W, { fetchFn, pageSize: 50 });
  assert.equal(all.supported, true);
  assert.equal(all.complete, true);
  assert.equal(all.allowances.length, 123, 'zero allowances are left out');
  const cut = await listAllowances(URL_, TKN, W, { fetchFn, pageSize: 50, maxPages: 2 });
  assert.equal(cut.complete, false);
  const none = await listAllowances(URL_, XYZ, W, { fetchFn });
  assert.equal(none.supported, false);
});

test('allowances: a token that answers for another owner is not trusted', async () => {
  const TKN = addr('tkn');
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ result: { result: Buffer.from(encodeMessage([[1, new Uint8Array(25)]])).toString('base64url') } }) });
  const r = await listAllowances(URL_, TKN, W, { fetchFn });
  assert.equal(r.supported, false);
  assert.match(r.reason, /different owner/);
});

test('rpc: only read calls, and a busy node (429) is asked again', async () => {
  await assert.rejects(rpc(URL_, 'chain.submit_transaction', {}), /not a read call/);
  let n = 0;
  const fetchFn = async () => (++n < 3 ? { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ result: { chain_id: 'x' } }) });
  const r = await rpc(URL_, 'chain.get_chain_id', {}, { fetchFn, sleep: async () => {} });
  assert.deepEqual(r, { chain_id: 'x' });
  assert.equal(n, 3);
});

test('rpc: a busy node that answers without CORS headers ("Failed to fetch") is asked again, then fails in plain words', async () => {
  let n = 0;
  const waits = [];
  const flaky = async () => { if (++n < 3) throw new TypeError('Failed to fetch'); return { ok: true, status: 200, json: async () => ({ result: { chain_id: 'x' } }) }; };
  assert.deepEqual(await rpc(URL_, 'chain.get_chain_id', {}, { fetchFn: flaky, sleep: async (ms) => waits.push(ms), random: () => 0.5 }), { chain_id: 'x' });
  assert.equal(n, 3);
  assert.deepEqual(waits, [500, 1000]); // growing waits
  // 502/503/504 are retried too.
  let m = 0;
  const gateway = async () => (++m < 2 ? { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ result: {} }) });
  await rpc(URL_, 'chain.get_chain_id', {}, { fetchFn: gateway, sleep: async () => {} });
  assert.equal(m, 2);
  // Never answering: gives up after the retries, with a plain message.
  let k = 0;
  const down = async () => { k += 1; throw new TypeError('Failed to fetch'); };
  await assert.rejects(rpc(URL_, 'chain.get_chain_id', {}, { fetchFn: down, sleep: async () => {} }), /did not answer \(it may be busy\)/);
  assert.equal(k, 5);
  // A node error is an answer, not retried.
  let e = 0;
  const said = async () => { e += 1; return { ok: true, status: 200, json: async () => ({ error: { message: 'no' } }) }; };
  await assert.rejects(rpc(URL_, 'chain.get_chain_id', {}, { fetchFn: said, sleep: async () => {} }), NodeSaid);
  assert.equal(e, 1);
});

test('reads that never load give one calm "scan again" line, never orange findings and never an all-clear', async () => {
  const chain = { tokens: {}, contracts: {}, history: { [W]: [] } };
  const base = fakeNode(chain);
  // Token reads fail like a rate-limited browser fetch; everything else works.
  const fetchFn = async (url, init) => {
    if (JSON.parse(init.body).method === 'chain.read_contract') throw new TypeError('Failed to fetch');
    return base(url, init);
  };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn, sleep: async () => {} });
  assert.equal(r.findings.filter((x) => x.kind === 'failed').length, 0);
  const retry = r.findings.filter((x) => x.kind === 'retry');
  assert.equal(retry.length, 1);
  assert.equal(retry[0].level, 'info');
  assert.match(retry[0].title, /2 checks did not load/);
  assert.match(retry[0].detail, /not a problem with the wallet/);
  assert.deepEqual(retry[0].addresses, MAINNET_BASE_TOKENS);
  assert.equal(r.verdict.level, 'incomplete');
  assert.match(r.verdict.text, /Scan again/);
});

test('a contract address: says what it is and who may change it', async () => {
  const chain = busyChain();
  const r = await scanWallet({ url: URL_, owner: UNKNOWN, files, fetchFn: fakeNode(chain) });
  const self = r.findings.find((x) => x.kind === 'self-contract');
  assert.match(self.title, /This address is a contract/);
  assert.match(self.detail, /Whoever holds the key of this address can replace its code/);
});

test('upgrades: a watched contract whose code changed without notice is a warning', async () => {
  const watched = files.watchlist.contracts.find((c) => c.group === 'token' && !c.updatesOften && c.known);
  const chain = {
    contracts: { [watched.address]: oneKey('changed') },
    tokens: {},
    history: { [W]: history(W, [sentTx(W, { calls: [watched.address] })]) },
  };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain), limits: { tokens: 0 } });
  const f = r.findings.find((x) => x.kind === 'contract' && x.address === watched.address);
  assert.equal(f.level, 'warning');
  assert.match(f.title, /changed its code since it was last checked/);
  assert.equal(f.action.tool, 'upgrade-transparency');
});

test('source verification: a contract upgraded after it was verified is a warning; verified code is known', async () => {
  const sha = hex('verified-app');
  const at = addr('verified-app');
  const sourceIndex = { standard: 'koinos-source-verification/1', records: [{ codeSha256: hex('old'), name: 'Old app', deployments: [{ network: 'mainnet', address: at }] }, { codeSha256: sha, name: 'Good app', deployments: [] }] };
  const good = addr('copy-of-good');
  const chain = {
    contracts: { [at]: oneKey('new'), [good]: { codeSha256: sha, flags: {} } },
    tokens: {},
    history: { [W]: history(W, [sentTx(W, { calls: [at, good] })]) },
  };
  const r = await scanWallet({ url: URL_, owner: W, files: { ...files, sourceIndex }, fetchFn: fakeNode(chain), limits: { tokens: 0 } });
  const f = r.findings.find((x) => x.address === at);
  assert.equal(f.level, 'warning');
  assert.match(f.title, /different code now than the code that was verified/);
  assert.ok(!r.findings.some((x) => x.kind === 'contracts-unknown'), 'a contract running verified code is not "unknown"');
});

test('unknown contracts used are summed up in one calm line', async () => {
  const a = addr('a1');
  const b = addr('a2');
  const chain = { contracts: { [a]: oneKey('a1'), [b]: oneKey('a2') }, tokens: {}, history: { [W]: history(W, [sentTx(W, { calls: [a, b] })]) } };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain), limits: { tokens: 0 } });
  const f = r.findings.find((x) => x.kind === 'contracts-unknown');
  assert.equal(f.level, 'info');
  assert.deepEqual(f.addresses.sort(), [a, b].sort());
  assert.match(f.detail, /2 of them can be replaced at any time/);
});

test('limits: what was not checked is counted, never hidden', async () => {
  const many = Array.from({ length: 8 }, (_, i) => addr(`c${i}`));
  const chain = { contracts: {}, tokens: {}, history: { [W]: history(W, [sentTx(W, { calls: many })]) } };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain), limits: { tokens: 0, contracts: 3 } });
  assert.equal(r.contracts.size, 3);
  // 5 contracts over the limit, plus KOIN and VHP (tokens: 0).
  assert.ok(r.findings.some((x) => /7 more addresses were not checked/.test(x.title)));
});

test('formatAmount', () => {
  assert.equal(formatAmount(150000000n, 8), '1.5');
  assert.equal(formatAmount(5n, 8), '0.00000005');
  assert.equal(formatAmount(300n, 0), '300');
  assert.equal(formatAmount(UNLIMITED, 8), 'Unlimited');
});

test('buildKnowledge uses lists only for their own chain', () => {
  const k = buildKnowledge({ chainId: 'other', ...files, apps: KNOWN_APPS });
  assert.equal(k.tokenList, null);
  assert.equal(k.names.size, 0);
  const m = buildKnowledge({ chainId: MAINNET_CHAIN_ID, ...files, apps: KNOWN_APPS });
  assert.equal(m.names.get(KOIN), 'KOIN token');
  assert.equal(m.names.get(KOINDX), 'KoinDX swap (periphery)');
});

test('known apps match the swap tool\'s mainnet addresses', () => {
  assert.deepEqual(KNOWN_APPS.map((a) => a.address), [MAINNET.koindx.periphery, MAINNET.tradekoinos.contract]);
});

test('findings are plain data with a known level', () => {
  const f = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [], allowanceRows: [], activity: { available: false }, failed: [] });
  assert.equal(f.length, 1);
  for (const x of f) assert.ok(LEVELS.includes(x.level));
});

test('damaged or missing lists are left out and named, never trusted', async () => {
  const broken = { tokenList: { ...files.tokenList, standard: 'nope' }, sourceIndex: { records: 'x' }, watchlist: files.watchlist };
  const chain = busyChain();
  const r = await scanWallet({ url: URL_, owner: W, files: broken, notes: ['Could not read x.json'], fetchFn: fakeNode(chain) });
  const titles = r.findings.map((x) => `${x.title} ${x.detail}`).join('\n');
  assert.match(titles, /token list could not be used/);
  assert.match(titles, /source verification list could not be used/);
  assert.match(titles, /Could not read x.json/);
  assert.ok(!r.findings.some((x) => /reads like KOIN/.test(x.title)), 'no list, no look-alike claim');
});

test('loadSiteFiles reads the six lists, and names the ones it could not read', async () => {
  const seen = [];
  const fetchFn = async (href) => {
    seen.push(href);
    if (href.endsWith('watchlist.json')) return { ok: false, status: 404 };
    return { ok: true, json: async () => ({ from: href }) };
  };
  const { files: got, notes } = await loadSiteFiles('https://example.org/site/', { fetchFn });
  assert.deepEqual(Object.keys(got).sort(), ['codeAudit', 'knownContracts', 'sameNames', 'scamReports', 'sourceIndex', 'tokenList']);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /watchlist.json \(HTTP 404\)/);
  assert.ok(seen.every((h) => h.startsWith('https://example.org/site/')));
});

test('arguments are sent as padded base64url, as the Koinos JSON-RPC service needs', async () => {
  assert.equal(argsBase64(Uint8Array.from([1])), 'AQ==');
  assert.equal(argsBase64(Uint8Array.from([0xfb, 0xff])), '-_8=');
  assert.equal(argsBase64(Uint8Array.from([1, 2, 3])), 'AQID');
  const chain = { tokens: { [XYZ]: { symbol: 'XYZ', allowances: { [W]: [] } } } };
  await listAllowances(URL_, XYZ, W, { fetchFn: fakeNode(chain) });
  const args = chain.calls.find((c) => c.params.entry_point !== undefined).params.args;
  assert.equal(args.length % 4, 0);
});

test('a held Koinos Tools launch token gets a finding with every option, and template contracts are named', async () => {
  const launch = { level: 'warning', title: 'Opt (OPT): Koinos Tools launch template token', lines: ['NOT a fixed supply: the owner can still make up to 5 OPT more.', 'Team share: 1 OPT.'] };
  const f = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [{ address: W, symbol: 'OPT', decimals: 0, balance: 1n, launch }], allowanceRows: [], activity: { available: true }, failed: [] });
  const x = f.find((y) => y.kind === 'launch-token');
  assert.equal(x.level, 'warning');
  assert.match(x.title, /^OPT: Opt \(OPT\): Koinos Tools launch template token\.$/);
  assert.match(x.detail, /NOT a fixed supply.*Team share/);
  assert.deepEqual(x.action, { text: 'Read it on the launch page', tool: 'token-launch', params: { token: W } });
  const calm = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [{ address: W, symbol: 'OPT', decimals: 0, balance: 1n, launch: { ...launch, level: 'ok' } }], allowanceRows: [], activity: { available: true }, failed: [] });
  assert.equal(calm.find((y) => y.kind === 'launch-token').level, 'info', 'an honest launch token is still worth reading, never "ok" by itself');
  const { templateOf } = await import('../../contract-diff/src/templates.js');
  assert.equal(templateOf('579fad318a0545acb008dd9bf1485a98df1372da0294eed9144b008e008900b6').name, 'Koinos Tools token lock, template /2 (build 3)');
  assert.equal(templateOf('ab'.repeat(32)), null);
});

test('code audit: a held token whose code can mint or hide functions gets a finding; the audit names unknown spenders', async () => {
  const { readFileSync } = await import('node:fs');
  const audit = JSON.parse(readFileSync(new URL('../../../site/known-contracts/code-audit.json', import.meta.url), 'utf8'));
  const k = buildKnowledge({ chainId: MAINNET_CHAIN_ID, codeAudit: audit });
  assert.ok(k.audit.byAddress.size > 1000, 'the audit is used on mainnet');
  assert.equal(buildKnowledge({ chainId: 'other', codeAudit: audit }).audit, null, 'never on another chain');
  const family = { codeRead: true, level: 'watch', name: 'Token', confidence: 'likely', kind: 'token', powers: [{ id: 'mint', level: 'watch', words: 'Can create new coins (more supply).', functions: ['mint'] }], hidden: [] };
  const held = (audit) => ({ address: W, symbol: 'ABC', decimals: 0, balance: 5n, audit });
  const f = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [held(family)], allowanceRows: [], activity: { available: true }, failed: [] });
  const x = f.find((y) => y.kind === 'token-code');
  assert.equal(x.level, 'info');
  assert.match(x.detail, /Can create new coins/);
  const hidden = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [held({ ...family, hidden: ['drain'] })], allowanceRows: [], activity: { available: true }, failed: [] });
  assert.equal(hidden.find((y) => y.kind === 'token-code').level, 'warning');
  const calm = buildFindings({ owner: W, network: 'mainnet', contracts: new Map(), tokens: [held({ ...family, level: 'note', powers: [] })], allowanceRows: [], activity: { available: true }, failed: [] });
  assert.equal(calm.find((y) => y.kind === 'token-code'), undefined);
  const spender = { address: W, isContract: true, state: { exists: true }, rule: { level: 'one-key' }, audit: { ...family, name: 'Smart wallet', kind: 'smart-wallet' } };
  const row = { token: { address: W, symbol: 'ABC', decimals: 0 }, spender: W, value: 5n, unlimited: false };
  const s = buildFindings({ owner: '1x', network: 'mainnet', contracts: new Map([[W, spender]]), tokens: [], allowanceRows: [row], activity: { available: true }, failed: [] });
  assert.match(s.find((y) => y.kind === 'allowance').detail, /Its code is: Smart wallet\./);
});

test('code audit (review): a copy of a listed contract\'s code at a new address stays an unknown contract', async () => {
  const { readFileSync } = await import('node:fs');
  const audit = JSON.parse(readFileSync(new URL('../../../site/known-contracts/code-audit.json', import.meta.url), 'utf8'));
  const usdt = audit.families.find((f) => f.addresses.includes('12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'));
  const COPY = '1CopyCopyCopyCopyCopyCopyCopyCopy';
  const state = { exists: true, system: false, codeSha256: usdt.codeSha256, flags: { call: false, transaction: false, upload: false } };
  // lookUpContract names a contract from the audit only through trustedName:
  const { trustedName } = await import('../../contract-audit/src/lookup.js');
  assert.equal(trustedName(usdt, COPY), null);
  assert.match(readFileSync(new URL('../src/scanner.js', import.meta.url), 'utf8'), /if \(!out\.name\) out\.name = trustedName\(out\.audit, address\);/);
  const spender = { address: COPY, name: null, isContract: true, state, rule: { level: 'one-key' }, audit: usdt };
  const row = { token: { address: W, symbol: 'ABC', decimals: 0 }, spender: COPY, value: UNLIMITED, unlimited: true };
  const f = buildFindings({ owner: W, network: 'mainnet', contracts: new Map([[COPY, spender]]), tokens: [], allowanceRows: [row], activity: { available: true }, failed: [] });
  const x = f.find((y) => y.kind === 'allowance');
  assert.equal(x.level, 'danger');
  assert.match(x.title, /unknown contract/);
  assert.doesNotMatch(x.detail, /vUSDT/);
});

test('verdict: a scan that did not finish says so even when there are other findings', () => {
  const retry = { level: 'info', kind: 'retry', title: '1 check did not load', detail: '' };
  const warn = { level: 'warning', kind: 'allowance', title: 'x', detail: '' };
  const danger = { level: 'danger', kind: 'allowance', title: 'y', detail: '' };
  assert.match(verdict([warn, retry]).text, /did not finish: click Scan again/);
  assert.doesNotMatch(verdict([warn, retry]).text, /Nothing urgent/);
  assert.match(verdict([danger, retry]).text, /did not finish/);
  assert.match(verdict([warn]).text, /^Nothing urgent/);
  assert.equal(verdict([retry]).level, 'incomplete');
});

test('scam reports (item 71): a reported spender, token, contract or the wallet itself is flagged, on mainnet only', async () => {
  const { buildReports } = await import('../../report-scam/src/report-scam.js');
  const SPENDER = addr('drainer');
  const TOKEN = addr('fake-airdrop');
  const USED = addr('rug');
  const issue = (number, target, reason) => ({ number, labels: ['scam-confirmed'], created_at: '2026-12-08', body: `### What is it?\n\nA contract\n\n### Address or link\n\n${target}\n\n### What kind of scam?\n\n${reason}` });
  const scamReports = buildReports([issue(1, SPENDER, 'Takes coins (drainer, fake approval)'), issue(2, TOKEN, 'Fake airdrop or giveaway'), issue(3, USED, 'Rug pull (makers took the money)'), issue(4, W, 'Something else')]);
  const { files: ok, notes } = checkFiles({ scamReports });
  assert.deepEqual(notes, []);
  const knowledge = buildKnowledge({ chainId: MAINNET_CHAIN_ID, ...ok });
  assert.equal(knowledge.reports.size, 4);
  assert.equal(buildKnowledge({ chainId: 'other-chain', ...ok }).reports.size, 0, 'mainnet reports never flag test-chain addresses');
  const contract = (address) => ({ address, isContract: true, state: { exists: true }, rule: { level: 'one-key' } });
  const f = buildFindings({
    owner: W, network: 'mainnet', knowledge,
    contracts: new Map([[SPENDER, contract(SPENDER)], [USED, contract(USED)]]),
    tokens: [{ address: TOKEN, symbol: 'FREE', decimals: 0, balance: 5n }],
    allowanceRows: [{ token: { address: TOKEN, symbol: 'FREE', decimals: 0 }, spender: SPENDER, value: 1n, unlimited: false }],
    activity: { available: true, called: new Map([[USED, 2], [SPENDER, 1]]) }, failed: [],
  });
  const reported = f.filter((x) => /report/i.test(`${x.title} ${x.detail}`));
  assert.equal(f.find((x) => x.kind === 'reported').level, 'danger');
  const allowance = f.find((x) => x.kind === 'allowance');
  assert.equal(allowance.level, 'danger');
  assert.match(allowance.title, /reported scam may spend/);
  assert.match(allowance.detail, /drainer.*#1/);
  const token = f.find((x) => x.kind === 'token');
  assert.equal(token.level, 'danger');
  assert.deepEqual(token.action, { text: 'Read the report', tool: 'report-scam', params: { q: TOKEN } });
  const used = f.filter((x) => x.kind === 'contract');
  assert.equal(used.length, 1, 'the spender is not warned about twice');
  assert.equal(used[0].address, USED);
  assert.match(used[0].detail, /rug pull/);
  assert.equal(reported.length, 4);
  // A damaged reports file is left out, and named.
  const broken = checkFiles({ scamReports: { ...scamReports, reports: [{ kind: 'site', target: '<b>', reason: 'other', issue: 1 }] } });
  assert.equal(broken.files.scamReports, undefined);
  assert.match(broken.notes[0], /scam report list could not be used/);
});

test('same code as a reported scam (item 74): rare code a checked report named is flagged; templates and known projects never', async () => {
  const { buildReports, SAME_CODE_MAX_MEMBERS } = await import('../../report-scam/src/report-scam.js');
  const SCAM = addr('scam-token');
  const COPY_TOKEN = addr('copy-token');
  const COPY_SPENDER = addr('copy-spender');
  const COPY_USED = addr('copy-used');
  const TEMPLATE_SCAM = addr('template-scam');
  const TEMPLATE_COPY = addr('template-copy');
  const KNOWN_SCAM = addr('known-scam');
  const KNOWN_COPY = addr('known-copy');
  const sha = (c) => c.repeat(64);
  const many = Array.from({ length: SAME_CODE_MAX_MEMBERS }, (_, i) => addr(`tmpl-${i}`));
  const family = (codeSha256, addresses, extra = {}) => ({ codeSha256, kind: 'token', confidence: 'unknown', name: 'Some code', members: addresses.length, addresses, ...extra });
  const codeAudit = { standard: 'koinos-code-audit/1', chainId: MAINNET_CHAIN_ID, families: [
    family(sha('a'), [SCAM, COPY_TOKEN, COPY_SPENDER, COPY_USED]),
    family(sha('b'), [TEMPLATE_SCAM, TEMPLATE_COPY, ...many]),
    family(sha('c'), [KNOWN_SCAM, KNOWN_COPY], { confidence: 'known', name: 'A known app' }),
  ] };
  const issue = (number, target) => ({ number, labels: ['scam-confirmed'], created_at: '2026-12-08', body: `### What is it?\n\nA token\n\n### Address or link\n\n${target}\n\n### What kind of scam?\n\nRug pull (makers took the money)` });
  const scamReports = buildReports([issue(7, SCAM), issue(8, TEMPLATE_SCAM), issue(9, KNOWN_SCAM)]);
  const { files, notes } = checkFiles({ scamReports, codeAudit });
  assert.deepEqual(notes, []);
  const knowledge = buildKnowledge({ chainId: MAINNET_CHAIN_ID, ...files });
  assert.deepEqual([...knowledge.scamCodes.keys()], [sha('a')], 'only the rare, unnamed code is kept');
  assert.equal(buildKnowledge({ chainId: 'other-chain', ...files }).scamCodes.size, 0, 'never on another chain');
  const audit = (a) => knowledge.audit.byAddress.get(a);
  const contract = (address) => ({ address, isContract: true, state: { exists: true }, rule: { level: 'one-key' }, audit: audit(address) });
  const token = (address, symbol) => ({ address, symbol, decimals: 0, balance: 5n, audit: audit(address) });
  const f = buildFindings({
    owner: W, network: 'mainnet', knowledge,
    contracts: new Map([[COPY_SPENDER, contract(COPY_SPENDER)], [COPY_USED, contract(COPY_USED)], [TEMPLATE_COPY, contract(TEMPLATE_COPY)], [KNOWN_COPY, contract(KNOWN_COPY)]]),
    tokens: [token(SCAM, 'SCAM'), token(COPY_TOKEN, 'COPY'), token(TEMPLATE_COPY, 'TMPL'), token(KNOWN_COPY, 'KNWN')],
    allowanceRows: [{ token: { address: COPY_TOKEN, symbol: 'COPY', decimals: 0 }, spender: COPY_SPENDER, value: 1n, unlimited: false }],
    activity: { available: true, called: new Map([[COPY_USED, 1], [TEMPLATE_COPY, 1], [KNOWN_COPY, 1]]) }, failed: [],
  });
  const same = f.filter((x) => x.kind === 'same-code');
  assert.deepEqual(same.map((x) => x.address).sort(), [COPY_SPENDER, COPY_TOKEN, COPY_USED].sort(), 'the copies, and nothing on template or known code');
  assert.equal(same.find((x) => x.address === COPY_SPENDER).level, 'danger', 'a same-code spender: cancel now');
  assert.equal(same.find((x) => x.address === COPY_TOKEN).level, 'warning');
  for (const x of same) assert.match(x.detail, new RegExp(`same code as ${SCAM}.*#7.*does not prove`));
  assert.deepEqual(same.find((x) => x.address === COPY_TOKEN).action, { text: 'Read the report', tool: 'report-scam', params: { q: SCAM } });
  // The reported token itself keeps its own, clearer report line, not a same-code one.
  assert.equal(f.find((x) => x.address === SCAM && x.kind === 'token').level, 'danger');
  assert.ok(!same.some((x) => x.address === SCAM));
});

test('describeSpender: who may spend, in a few words, with the same rules as the findings', () => {
  const knowledge = { reports: new Map(), scamCodes: new Map() };
  const contract = (more = {}) => ({ address: UNKNOWN, isContract: true, state: { exists: true }, ...more });
  assert.deepEqual(describeSpender(PLAIN, { address: PLAIN, isContract: false }, knowledge).level, 'danger');
  assert.match(describeSpender(PLAIN, { address: PLAIN, isContract: false }, knowledge).who, /plain wallet/);
  assert.equal(describeSpender(KOINDX, contract({ name: 'KoinDX' }), knowledge).who, 'KoinDX');
  assert.equal(describeSpender(KOINDX, contract({ name: 'KoinDX' }), knowledge).level, 'info');
  assert.match(describeSpender(KOINDX, contract({ name: 'KoinDX', changedSinceChecked: true }), knowledge).note, /code changed/);
  assert.equal(describeSpender(UNKNOWN, contract(), knowledge).who, 'An unknown contract');
  // A spender that did not load is never called safe, and a report beats a known name.
  for (const c of [null, { error: 'busy' }]) assert.equal(describeSpender(UNKNOWN, c, knowledge).level, 'warning');
  const reported = { ...knowledge, reports: new Map([[KOINDX, { target: KOINDX }]]) };
  assert.equal(describeSpender(KOINDX, contract({ name: 'KoinDX' }), reported).level, 'danger');
  // A copy of known code at an address on none of our lists: never "a known app" (its owner can swap the code later).
  const copy = describeSpender(UNKNOWN, contract({ name: 'KoinDX', byAddress: false, rule: { level: 'one-key' } }), knowledge);
  assert.equal(copy.level, 'warning');
  assert.match(copy.who, /Same code as KoinDX/);
  assert.match(copy.note, /anyone can upload a copy\. Whoever holds its key can replace its code/);
  assert.equal(describeSpender(KOINDX, contract({ name: 'KoinDX', byAddress: true, changedSinceVerified: true }), knowledge).level, 'warning');
});

test('a copy of verified code at an unknown address is flagged by the scan, not called a known app', async () => {
  const COPY = addr('copied-code');
  const record = files.sourceIndex.records[0];
  const chain = busyChain();
  chain.contracts[COPY] = { ...oneKey('x'), codeSha256: record.codeSha256 };
  chain.tokens = { [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 0 }, allowances: { [W]: [[COPY, 5_00000000], [KOINDX, 5_00000000]] } }, [VHP]: { symbol: 'VHP', decimals: 8, balances: { [W]: 0 } } };
  chain.history = { [W]: [] };
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain) });
  const of = (a) => r.findings.find((x) => x.kind === 'allowance' && x.address === a);
  assert.equal(of(COPY).level, 'warning');
  assert.match(of(COPY).title, /^A contract with the code of /);
  assert.match(of(COPY).detail, /anyone can upload a copy/);
  assert.equal(of(KOINDX).level, 'info');
  assert.equal(healthScore(r.findings).fixed, false);
});

const quietChain = () => ({
  contracts: { [KOIN]: system, [VHP]: system },
  tokens: { [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 5 } }, [VHP]: { symbol: 'VHP', decimals: 8 } },
  history: { [W]: [] },
});
const quietScan = (chain, extra = {}) => scanWallet({ url: URL_, owner: W, files, fetchFn: fakeNode(chain), ...extra });

test('a history that was cut short is never "all clear"', async () => {
  const chain = quietChain();
  chain.history[W] = history(W, Array.from({ length: 5 }, () => sentTx(W, { calls: [PLAIN] })));
  assert.equal(healthScore((await quietScan(chain)).findings).fixed, true, 'read to the end: all clear');
  const r = await quietScan(chain, { limits: { historyEntries: 2, historyPage: 1 } });
  const health = healthScore(r.findings);
  assert.equal(health.fixed, false);
  assert.equal(health.cheer, '');
  assert.equal(health.label, 'Not finished');
  assert.doesNotMatch(health.note, /Scan again in a minute/, 'scanning again would not read more');
  assert.equal(r.verdict.level, 'incomplete');
});

test('a list that did not load, or is damaged, is never "all clear"', async () => {
  for (const extra of [
    { notes: ['Could not read report-scam/reports.json (HTTP 503), so it was not used.'] },
    { files: { ...files, scamReports: { standard: 'nope' } } },
  ]) {
    const r = await quietScan(quietChain(), extra);
    const health = healthScore(r.findings);
    assert.equal(health.fixed, false);
    assert.match(health.note, /Scan again in a minute/);
    assert.equal(r.verdict.level, 'incomplete');
    assert.equal(r.findings.filter((f) => /One of our lists did not load/.test(f.title)).length, 1);
  }
});

test('an approval on a token that cannot list its allowances is said, never "all clear"', async () => {
  for (const token of [{ symbol: 'OLD', decimals: 8, noAllowances: true, noAllowance: true }, null]) { // null: it does not answer like a token
    const chain = quietChain();
    chain.contracts[XYZ] = oneKey('xyz');
    if (token) chain.tokens[XYZ] = token;
    chain.history[W] = history(W, [sentTx(W, { calls: [XYZ], events: [approveEvent(XYZ, W, UNKNOWN, UNLIMITED)] })]);
    const r = await quietScan(chain);
    const line = r.findings.find((f) => f.kind === 'failed' && f.address === XYZ);
    assert.equal(line?.level, 'info', 'a gap in the scan, not something wrong with the wallet');
    assert.match(line.title, /(allowances|approval) you gave/);
    assert.deepEqual(groupFindings(r.findings).act, []);
    assert.ok(groupFindings(r.findings).unfinished.includes(line));
    assert.equal(healthScore(r.findings).fixed, false);
    assert.equal(r.verdict.level, 'incomplete');
  }
});

test('a token that cannot list its allowances is asked about each past spender: what is left is found, and nothing left is checked', async () => {
  const chain = quietChain();
  chain.contracts[XYZ] = oneKey('xyz');
  chain.tokens[XYZ] = { symbol: 'UP', decimals: 8, noAllowances: true, allowances: { [W]: [[UNKNOWN, UNLIMITED]] } };
  chain.history[W] = history(W, [sentTx(W, { calls: [XYZ], events: [approveEvent(XYZ, W, UNKNOWN, UNLIMITED)] })]);
  const r = await quietScan(chain);
  assert.equal(r.findings.find((f) => f.kind === 'allowance' && f.address === UNKNOWN)?.level, 'danger');
  assert.equal(r.findings.filter((f) => f.kind === 'failed').length, 0);
  chain.tokens[XYZ].allowances = {};
  const none = await quietScan(chain);
  assert.equal(none.findings.filter((f) => f.kind === 'failed' || f.kind === 'allowance').length, 0);
  // An approval in the history that can't be read may hide a spender: still a gap.
  chain.history[W][0].trx.receipt.events.push({ source: XYZ, name: 'token.approve_event', data: '', impacted: [W] });
  const gap = await quietScan(chain);
  assert.equal(gap.verdict.level, 'incomplete');
  assert.equal(healthScore(gap.findings).fixed, false);
});

test('new code in a system contract is said, not a to-do; in any other contract it is something to look at', () => {
  const report = (state) => ({
    owner: W, network: 'mainnet', self: null, tokens: [], allowanceRows: [], failed: [], skipped: 0,
    activity: { available: true, complete: true, called: new Map([[KOIN, 1]]) },
    contracts: new Map([[KOIN, { address: KOIN, name: 'KOIN token', isContract: true, byAddress: true, rule: {}, state, ...(state.system ? { newSystemCode: true } : { changedSinceVerified: true, changedSinceChecked: true }) }]]),
  });
  const voted = buildFindings(report({ system: true }));
  assert.deepEqual([voted.length, voted[0].level, groupFindings(voted).act.length], [1, 'info', 0]);
  assert.match(voted[0].detail, /We have not read this version yet/);
  assert.equal(groupFindings(buildFindings(report({ system: false }))).act.length, 1);
});

test('lookUpContract: a system contract is never "changed with no notice": new or unread code is said apart', async () => {
  const chain = quietChain();
  const look = async (hash, system, known) => {
    chain.contracts[KOIN] = { codeSha256: hash, system, flags: {} };
    const knowledge = { names: new Map(), watch: new Map([[KOIN, { address: KOIN, known }]]), verifiedAt: new Map(), verifiedCode: new Map(), audit: null, tokenList: null };
    const c = await lookUpContract(URL_, KOIN, knowledge, { fetchFn: fakeNode(chain) });
    return [c.newSystemCode, c.changedSinceChecked];
  };
  const read = { codeSha256: hex('a') };
  assert.deepEqual(await look(hex('a'), true, read), [false, false], 'code we read');
  assert.deepEqual(await look(hex('b'), true, read), [true, false], 'voted in since');
  assert.deepEqual(await look(hex('a'), true, { ...read, codeRead: false }), [true, false], 'on the list, but not read yet');
  assert.deepEqual(await look(hex('b'), false, read), [false, true], 'any other contract: a warning, as before');
});

test('one lost or garbled answer about a spender never hides the others, nor what is known about the token (review M1)', async () => {
  const chain = quietChain();
  const [A, B] = [addr('spender a'), addr('spender b')];
  const OWNED = addr('fake koin');
  chain.contracts[OWNED] = oneKey('fake');
  chain.tokens[OWNED] = { symbol: 'KOIN', decimals: 8, balances: { [W]: 5_00000000 }, noAllowances: true, allowances: { [W]: [[A, UNLIMITED], [B, 7]] } };
  chain.history[W] = history(W, [sentTx(W, { calls: [OWNED], events: [approveEvent(OWNED, W, A, UNLIMITED), approveEvent(OWNED, W, B, 7)] })]);
  const node = fakeNode(chain);
  const scanWith = (reply) => scanWallet({ url: URL_, owner: W, files, fetchFn: async (url, init) => {
    const { params } = JSON.parse(init.body);
    if (params?.contract_id === OWNED && params.entry_point === ENTRY.allowance && base58Encode(decodeFields(base64ToBytes(params.args))[2][0]) === B) return reply();
    return node(url, init);
  } });
  const answer = (bytes) => () => ({ ok: true, status: 200, json: async () => ({ result: { result: Buffer.from(bytes).toString('base64url') } }) });
  for (const [what, reply, kind] of [['HTTP 500', () => ({ ok: false, status: 500, json: async () => ({}) }), 'retry'], ['wrong type', answer([0x0a, 0x00]), 'failed'], ['cut off', answer([0x08]), 'failed'], ['no number', answer([0x10, 0x01]), 'failed']]) {
    const r = await scanWith(reply);
    assert.deepEqual(r.allowanceRows.map((x) => [x.spender, x.value]), [[A, UNLIMITED]], what);
    assert.ok(r.findings.some((f) => f.level === 'danger' && /reads like KOIN|known copy/.test(f.title)), `${what}: the fake token is still red`);
    assert.ok(r.findings.some((f) => f.kind === kind && (f.address === OWNED || f.addresses?.includes(OWNED))), what);
    assert.equal(healthScore(r.findings).complete, false, what);
  }
});

test('an empty list that does not say whose it is proves nothing: the past spenders are asked (review M5)', async () => {
  const chain = quietChain();
  chain.contracts[XYZ] = oneKey('xyz');
  chain.tokens[XYZ] = { symbol: 'UP', decimals: 8, allowances: { [W]: [[UNKNOWN, 7]] } };
  chain.history[W] = history(W, [sentTx(W, { calls: [XYZ], events: [approveEvent(XYZ, W, UNKNOWN, 7)] })]);
  const node = fakeNode(chain);
  const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: async (url, init) => {
    const { params } = JSON.parse(init.body);
    return params?.contract_id === XYZ && params.entry_point === ENTRY.getAllowances ? { ok: true, status: 200, json: async () => ({ result: {} }) } : node(url, init);
  } });
  assert.deepEqual(r.allowanceRows.map((x) => [x.spender, x.value]), [[UNKNOWN, 7n]]);
});

test('groupFindings: only red and amber are to do; gaps are apart; nothing is dropped', () => {
  const f = [{ level: 'danger', kind: 'allowance' }, { level: 'warning', kind: 'contract' }, { level: 'info', kind: 'retry' }, { level: 'info', kind: 'failed', partial: true }, { level: 'info', kind: 'token' }, { level: 'ok', kind: 'tokens-verified' }];
  const g = groupFindings(f);
  assert.deepEqual([g.act.length, g.unfinished.length, g.rest.length], [2, 2, 2]);
  assert.match(verdict(f.filter((x) => x.kind !== 'retry' && x.level !== 'danger')).text, /1 thing to look at\. Not everything could be checked/);
});

test('a known app whose code changed is something to look at, even for a small allowance', () => {
  const report = (contract) => ({
    owner: W, network: 'mainnet', self: null, tokens: [], activity: { available: true, complete: true, called: new Map() },
    allowanceRows: [{ token: { address: KOIN, symbol: 'KOIN', decimals: 8 }, spender: KOINDX, value: 5n, unlimited: false }],
    contracts: new Map([[KOINDX, { address: KOINDX, name: 'KoinDX', isContract: true, byAddress: true, state: {}, rule: {}, ...contract }]]), failed: [], skipped: 0,
  });
  assert.equal(buildFindings(report({}))[0].level, 'info');
  for (const flag of ['changedSinceVerified', 'changedSinceChecked']) {
    const findings = buildFindings(report({ [flag]: true }));
    assert.equal(findings[0].level, 'warning', flag);
    assert.match(findings[0].detail, /Its code changed/);
    assert.equal(healthScore(findings).fixed, false);
  }
});

test('the system contracts whose new code we have not read are said to be unread, not "all the same" (review M4)', async () => {
  const unread = files.watchlist.contracts.filter((c) => c.known?.codeRead === false);
  assert.deepEqual(unread.map((c) => c.name).sort(), ['Governance', 'KOIN claim', 'Koinos Fund', 'Proof of Burn (block production)'].sort());
  for (const c of unread) {
    const chain = quietChain();
    chain.contracts[c.address] = { codeSha256: c.known.codeSha256, system: true, flags: c.known.flags };
    chain.history[W] = history(W, [sentTx(W, { calls: [c.address] })]);
    const line = (await quietScan(chain)).findings.find((f) => f.address === c.address);
    assert.deepEqual([line?.kind, line?.level], ['system-upgrade', 'info'], c.name);
    assert.match(line.detail, /We have not read this version yet/);
  }
});

test('a list that can not be read is a gap, even on a token this wallet only received (review N1)', async () => {
  for (const [token, reply] of [[XYZ, [0x12, 0x05, 0x01]], [KOIN, [0x12, 0x05, 0x01]], [KOIN, []]]) {
    const chain = quietChain();
    chain.contracts[XYZ] = oneKey('xyz');
    chain.tokens[XYZ] = { symbol: 'UP', decimals: 8, balances: { [W]: 5 } };
    chain.history[W] = history(W, [sentTx(PLAIN, { calls: [XYZ], events: [transferEvent(XYZ, PLAIN, W)] })]);
    const node = fakeNode(chain);
    const r = await scanWallet({ url: URL_, owner: W, files, fetchFn: async (url, init) => {
      const { params } = JSON.parse(init.body);
      return params?.contract_id === token && params.entry_point === ENTRY.getAllowances ? { ok: true, status: 200, json: async () => ({ result: { result: Buffer.from(reply).toString('base64url') } }) } : node(url, init);
    } });
    assert.equal(healthScore(r.findings).complete, false, token);
    assert.ok(r.findings.some((f) => f.kind === 'failed' && f.address === token), token);
  }
});
