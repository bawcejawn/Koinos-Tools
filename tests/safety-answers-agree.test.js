// The safety pages must agree with each other: one address, the same answer everywhere. This runs real mainnet contracts
// (one or two per code family, from chain memory) and made-up bad ones through the wallet scanner, the allowance list,
// the transaction explainer (also Pocket Signer's check box), the address check, the contract safety check and the token
// list, with a pretend node, and fails when one looks calm where another warns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KNOWN_APPS, MAINNET_CHAIN_ID, SITE_FILES, UNLIMITED, buildFindings, buildKnowledge, checkFiles, contractStanding, describeSpender, encodeMessage, loadSiteFiles, lookUpContract } from '../tools/wallet-scanner/src/scanner.js';
import { checkContract, verdictLine } from '../tools/contract-safety/src/contract-safety.js';
import { listAlerts, moodOf } from '../tools/contract-safety/src/alerts.js';
import { checkToken } from '../tools/token-list/src/token-list.js';
import { explainTransaction, makeContext } from '../tools/tx-explainer/src/explain.js';
import { checkAddress, makeKnowledge } from '../tools/address-book/src/address-book.js';
import { addressBytes, bytesToBase64url } from '../tools/upgrade-transparency/src/upgrades.js';
import { TEMPLATE_SHA256 } from '../tools/token-launch/src/settings.js';
import { abis, addr, call, hex, node, registry, tx } from '../tools/tx-explainer/test/helpers.js';

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const files = Object.fromEntries(Object.entries(SITE_FILES).map(([key, path]) => [key, json(`site/${path}`)]));
const index = json('tools/chain-memory/data/mainnet/contract-index.json');
// Contracts upgraded since our last read of the whole chain run what a person read on chain later (watch list, code audit).
const now = new Map([...files.watchlist.contracts.filter((c) => c.group === 'system').map((c) => [c.address, c.known.codeSha256]),
  ...files.codeAudit.families.filter((f) => f.seenAt).flatMap((f) => f.addresses.map((a) => [a, f.codeSha256]))]);
const systems = new Set(files.watchlist.contracts.filter((c) => c.known?.system).map((c) => c.address));
const families = new Map(files.codeAudit.families.map((f) => [f.codeSha256, f]));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const BUN = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const url = 'https://node.example';
const ME = addr('me');

const chain = { contracts: {}, tokens: {}, history: {} };
const memory = new Map();
function put(address, codeSha256, token, flags) {
  const f = families.get(codeSha256);
  const s = f?.switches ?? {};
  chain.contracts[address] = { codeSha256, system: f?.kind === 'system' || systems.has(address), flags: flags ?? { call: s.authorizesCallContract, transaction: s.authorizesTransactionApplication, upload: s.authorizesUploadContract } };
  if (token) chain.tokens[address] = { ...token, balances: {}, allowances: {} };
  return address;
}
const subjects = new Set();
const perFamily = new Map();
for (const c of index.contracts) {
  const n = perFamily.get(c.codeSha256) ?? 0;
  const listed = files.tokenList.tokens.some((t) => t.address === c.address) || files.tokenList.lookalikes.some((l) => l.address === c.address);
  if (n >= 2 && !listed) continue;
  perFamily.set(c.codeSha256, n + 1);
  put(c.address, now.get(c.address) ?? c.codeSha256, c.token);
  memory.set(c.address, { codeSha256: c.codeSha256, uploads: c.uploads });
  subjects.add(c.address);
}
const bunCode = files.sourceIndex.records.find((r) => r.deployments?.some((d) => d.address === BUN)).codeSha256;
const sealed = { call: true, transaction: true, upload: true };
put(BUN, bunCode, { symbol: 'BUN', decimals: 8 }, sealed);
const fakeBun = put(addr('fake-bun'), bunCode, { symbol: 'BUN', decimals: 8 }, sealed);
const fakeKoin = put(addr('fake-koin'), hex('fake-koin'), { symbol: 'KOlN', decimals: 8 });
const launch = put(addr('launch'), TEMPLATE_SHA256, { symbol: 'NEWT', decimals: 8 }, sealed);
const unknownToken = put(addr('unknown-token'), hex('unknown-token'), { symbol: 'XYZQ', decimals: 8 });
const unknownApp = put(addr('unknown-app'), hex('unknown-app'));
const wallet = addr('plain-wallet');
const badApp = put(addr('bad-app'), hex('bad-app'));
const badToken = put(addr('bad-token'), hex('bad-token'), { symbol: 'RUGG', decimals: 8 });
const badWallet = addr('bad-wallet');
// A rare code nobody named, run by a reported contract and by others: "same code as a reported scam".
const rare = files.codeAudit.families.find((f) => f.confidence !== 'known' && f.members > 1 && f.members < 20 && f.addresses.filter((a) => subjects.has(a) && !files.tokenList.tokens.some((t) => t.address === a) && !files.knownContracts.contracts.some((k) => k.address === a)).length === 2);
const [reportedRare, sameCode] = rare.addresses.filter((a) => subjects.has(a));
const reported = [badApp, badToken, badWallet, reportedRare];
files.scamReports = { ...files.scamReports, reports: [['contract', badApp], ['token', badToken], ['wallet', badWallet], ['contract', reportedRare]].map(([kind, target], i) => ({ kind, target, reason: 'drainer', issue: i + 1 })) };
for (const a of [BUN, fakeBun, fakeKoin, launch, unknownToken, unknownApp, wallet, ...reported]) subjects.add(a);

const fetchFn = node(chain);
const checked = checkFiles(files);
const knowledge = buildKnowledge({ chainId: MAINNET_CHAIN_ID, ...checked.files, apps: KNOWN_APPS });
const bookKnowledge = makeKnowledge({ chainId: MAINNET_CHAIN_ID, files, notes: [] });

async function everyAnswer(address) {
  const state = chain.contracts[address];
  const token = chain.tokens[address];
  const live = state ? { exists: true, codeSha256: state.codeSha256, system: state.system, switches: { authorizesCallContract: state.flags.call, authorizesTransactionApplication: state.flags.transaction, authorizesUploadContract: state.flags.upload } } : { exists: false };
  const safety = checkContract({ address, live, memory: memory.get(address) ?? null, audit: knowledge.audit });
  const alerts = listAlerts(safety, knowledge, { symbol: token?.symbol });
  const contract = await lookUpContract(url, address, knowledge, { fetchFn });
  const ctx = makeContext({ files, registry, abis, chain: { url, fetchFn } });
  const explain = async (contractId, method, args) => explainTransaction({ transaction: tx(ME, [await call('kcs4', contractId, method, args)]) }, ctx);
  const out = {
    address, safety, alerts, mood: moodOf(safety, alerts), contract, standing: contractStanding(contract), spender: describeSpender(address, contract, knowledge),
    approve: await explain(KOIN, 'approve', { owner: ME, spender: address, value: '100' }),
    approveAll: await explain(KOIN, 'approve', { owner: ME, spender: address, value: String(UNLIMITED) }),
    cancel: await explain(KOIN, 'approve', { owner: ME, spender: address, value: '0' }),
    send: await explain(KOIN, 'transfer', { from: ME, to: address, value: '100' }),
    book: await checkAddress(address, { url, knowledge: bookKnowledge, fetchFn }),
  };
  const row = { spender: address, value: UNLIMITED, unlimited: true, token: { address: KOIN, symbol: 'KOIN', decimals: 8 } };
  out.allowance = buildFindings({ owner: ME, network: 'mainnet', self: null, tokens: [], allowanceRows: [row], contracts: new Map([[address, contract]]), activity: null, failed: [], skipped: 0, knowledge }).find((f) => f.address === address);
  if (token) {
    out.check = checkToken(knowledge.tokenList, { address, symbol: token.symbol });
    out.held = buildFindings({ owner: ME, network: 'mainnet', self: null, tokens: [{ address, symbol: token.symbol, decimals: 8, balance: 1n, check: out.check, audit: contract.audit }], allowanceRows: [], contracts: new Map(), activity: null, failed: [], skipped: 0, knowledge })[0];
    out.use = await explain(address, 'transfer', { from: ME, to: ME, value: '100' });
  }
  return out;
}

const answers = new Map();
const list = [...subjects];
for (let i = 0; i < list.length; i += 40) for (const r of await Promise.all(list.slice(i, i + 40).map(everyAnswer))) answers.set(r.address, r);
const all = [...answers.values()];

test('a reported scam is a danger on every page, whatever it is; cancelling its allowance is not', () => {
  for (const a of reported) {
    const r = answers.get(a);
    assert.equal(r.spender.level, 'danger', a);
    for (const x of ['approve', 'approveAll', 'send']) assert.equal(r[x].verdict.level, 'danger', `${a} ${x}`);
    assert.ok(r.send.findings.some((f) => /Reported as a scam/.test(f.text)));
    assert.equal(r.cancel.verdict.level, 'ok', `${a}: taking the right away is safe`);
    assert.equal(r.book.verdict.level, 'danger');
    assert.equal(r.mood, 'bad');
    if (r.held) for (const level of [r.held.level, r.use.verdict.level]) assert.equal(level, 'danger');
  }
});

test('KOIN runs the code of the December 2026 vote, and every page knows it: no warning anywhere', () => {
  const r = answers.get(KOIN);
  assert.equal(chain.contracts[KOIN].codeSha256.slice(0, 8), '7b10301a');
  assert.equal(r.contract.changedSinceVerified, false);
  assert.equal(r.contract.changedSinceChecked, false);
  assert.equal(r.contract.verified?.edited, true, 'and the record says it is not the public source alone');
  assert.equal(r.safety.level, 'ok');
  for (const level of [r.use.verdict.level, r.book.verdict.level, r.held.level]) assert.ok(['ok', 'info'].includes(level), level);
  for (const f of [...r.use.findings, ...r.book.findings]) assert.doesNotMatch(f.text, /different code|changed its code/);
});

test('"cancel" on a reported token still warns: it runs that token\'s code', async () => {
  const ctx = makeContext({ files, registry, abis, chain: { url, fetchFn } });
  const r = await explainTransaction({ transaction: tx(ME, [await call('kcs4', badToken, 'approve', { owner: ME, spender: wallet, value: '0' })]) }, ctx);
  assert.equal(r.verdict.level, 'danger');
});

test('a fake token cannot hide its copied name by breaking its other answers, and a silent node is said', async () => {
  const symbolOnly = async (u, init) => {
    const { method, params } = JSON.parse(init.body);
    const refuse = method === 'chain.read_contract' && params.contract_id === fakeKoin && params.entry_point === 0xee80fd2f;
    return refuse ? { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'reverted' } }) } : fetchFn(u, init);
  };
  assert.equal((await checkAddress(fakeKoin, { url, knowledge: bookKnowledge, fetchFn: symbolOnly })).verdict.level, 'danger');
  const silent = async (u, init) => (JSON.parse(init.body).method === 'chain.read_contract' ? { ok: false, status: 500, json: async () => ({}) } : fetchFn(u, init));
  const r = await checkAddress(fakeKoin, { url, knowledge: bookKnowledge, fetchFn: silent });
  assert.ok(r.findings.some((f) => f.level === 'warning' && /name did not load/.test(f.text)));
});

test('a fake token cannot quiet the explainer by publishing its own description, and breaking its other answers does not help', async () => {
  const own = JSON.stringify({ methods: { a_nice_gift: { argument: 'a', return: 'b', entry_point: 1960973952 }, claim: { argument: 'a', return: 'b', entry_point: 670398154 }, other: { argument: 'a', return: 'b', entry_point: 77 } }, types: '' });
  const withAbi = node({ ...chain, meta: { [fakeKoin]: own, [unknownApp]: own } });
  const noDecimals = async (u, init) => {
    const { method, params } = JSON.parse(init.body);
    return method === 'chain.read_contract' && params.entry_point === 0xee80fd2f ? { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'reverted' } }) } : withAbi(u, init);
  };
  const explain = (op, fetch = withAbi) => explainTransaction({ transaction: tx(ME, [op]) }, makeContext({ files, registry, abis, chain: { url, fetchFn: fetch } }));
  const said = (r) => r.findings.map((f) => f.text).join('\n');
  for (const fetch of [withAbi, noDecimals]) {
    const send = await explain(await call('kcs4', fakeKoin, 'transfer', { from: ME, to: wallet, value: '5' }), fetch);
    assert.equal(send.verdict.level, 'danger');
    assert.match(said(send), /reads like KOIN/);
    assert.match(send.operations[0].text, /^Send /, 'our own reading, not the name its uploader gave');
  }
  const approve = await explain(await call('kcs4', fakeKoin, 'approve', { owner: ME, spender: badWallet, value: String(UNLIMITED) }));
  assert.match(said(approve), /reads like KOIN/);
  assert.match(said(approve), /Reported as a scam/);
  // Not a standard call at all: a reported address inside it is still named.
  const { args } = (await call('kcs4', fakeKoin, 'approve', { owner: ME, spender: badWallet, value: '1' })).call_contract;
  const odd = await explain({ call_contract: { contract_id: unknownApp, entry_point: 77, args } });
  assert.equal(odd.verdict.level, 'danger');
  assert.match(said(odd), /Reported as a scam/);
  // An NFT's transfer has the token's entry point but a token id where the amount would be: never shown as an amount.
  const nft = await explain({ call_contract: { contract_id: unknownApp, entry_point: 670398154, args: bytesToBase64url(encodeMessage([[1, await addressBytes(ME)], [2, await addressBytes(wallet)], [3, new Uint8Array([1, 2])]])) } });
  assert.match(nft.operations[0].text, /^Calls claim on/);
  assert.equal(nft.verdict.level, 'warning', 'what moves could not be read: said, not guessed');
  // The amount written in a way decoders read and a shape check does not: never calm, and the reported address is named.
  const [from, to, bad] = await Promise.all([ME, wallet, badWallet].map(addressBytes));
  const amount = [0x1a, 9, 0x18, 1, 1, 1, 1, 1, 1, 1, 1].map(Number);
  for (const who of [to, bad]) {
    const r = await explain({ call_contract: { contract_id: unknownApp, entry_point: 670398154, args: bytesToBase64url(Uint8Array.from([...encodeMessage([[1, from], [2, who]]), ...amount])) } });
    assert.equal(r.verdict.level, who === bad ? 'danger' : 'warning');
  }
  // Extra, repeated or oddly written fields: a contract could read them differently, so it is never called a cancel or a send.
  const loose = [
    [0x18, 3, 0x31, 0x32, 0x33, 0x32, 6, 0, 0, 0, 0, 0x18, 0], [0x1a, 3, 0x31, 0x32, 0x33, 0x32, 6, 0, 0, 0, 0, 0x18, 0], [0x18, 0x80, 0], [0x18, 5, 0x18, 0], [0x18, 5, 0x28, 1], [0x1a, 1, 0x31],
  ];
  const noAbi = (op) => explain(op, fetchFn);
  for (const tail of loose) for (const entry_point of [1960973952, 670398154]) for (const [contract_id, ex] of [[unknownToken, noAbi], [unknownApp, explain], [fakeKoin, noAbi]]) {
    const r = await ex({ call_contract: { contract_id, entry_point, args: bytesToBase64url(Uint8Array.from([...encodeMessage([[1, from], [2, bad]]), ...tail])) } });
    const why = `${tail} ${entry_point} ${contract_id}`;
    assert.equal(r.verdict.level, 'danger', why);
    assert.match(said(r), /Reported as a scam/, why);
    assert.doesNotMatch(r.operations[0].text, /^(Cancel|Send|Allow)/, why);
  }
  // Not a token (no symbol, no decimals): a standard call is described, but not calm, and "cancel" hides nothing.
  assert.equal((await explain(await call('kcs4', unknownApp, 'transfer', { from: ME, to: wallet, value: '5' }))).verdict.level, 'warning');
  assert.equal((await explain(await call('kcs4', unknownApp, 'approve', { owner: ME, spender: badWallet, value: '0' }))).verdict.level, 'danger');
  // A real but unlisted token stays calm: with a memo, and a cancel.
  assert.equal((await noAbi(await call('kcs4', unknownToken, 'transfer', { from: ME, to: wallet, value: '5', memo: 'rent' }))).verdict.level, 'ok');
  assert.equal((await noAbi(await call('kcs4', unknownToken, 'approve', { owner: ME, spender: badWallet, value: '0' }))).verdict.level, 'ok');
  // The same for any other function: a published description is no reason to be calmer than none.
  const plain = await explain({ call_contract: { contract_id: unknownApp, entry_point: 77, args: '' } });
  assert.equal(plain.verdict.level, 'warning');
  const copied = await explainTransaction({ transaction: tx(ME, [{ call_contract: { contract_id: launch, entry_point: 77, args: '' } }]) }, makeContext({ files, registry, abis, chain: { url, fetchFn: node({ ...chain, meta: { [launch]: own } }) } }));
  assert.equal(copied.verdict.level, 'warning', 'a copy at an address on no list too');
  assert.equal((await explain({ call_contract: { contract_id: fakeKoin, entry_point: 77, args: '' } })).verdict.level, 'danger');
});

test('a transaction paid by, or for, a reported address is a danger; cancelling only skips the spender', async () => {
  const op = await call('kcs4', KOIN, 'transfer', { from: ME, to: wallet, value: '1' });
  const ctx = () => makeContext({ files, registry, abis, chain: { url, fetchFn } });
  assert.equal((await explainTransaction({ transaction: tx(badWallet, [op]) }, ctx())).verdict.level, 'danger');
  const t = tx(ME, [op]);
  t.header.payee = badWallet;
  assert.equal((await explainTransaction({ transaction: t }, ctx())).verdict.level, 'danger');
  const cancel = (owner, spender) => call('kcs4', KOIN, 'approve', { owner, spender, value: '0' }).then((o) => explainTransaction({ transaction: tx(ME, [o]) }, ctx()));
  assert.notEqual((await cancel(ME, badWallet)).verdict.level, 'danger');
  assert.equal((await cancel(badWallet, wallet)).verdict.level, 'danger');
});

test('any list that holds red warnings did not load: a warning where people sign', async () => {
  const site = async (u) => ({ ok: true, json: async () => (/token-list\/mainnet/.test(u) ? null : json(`site/${new URL(u).pathname.slice(1)}`)) });
  const empty = await loadSiteFiles('https://site.example/', { fetchFn: site });
  assert.equal(empty.notes.length, 1, 'an empty file is not a list');
  const op = await call('kcs4', KOIN, 'transfer', { from: ME, to: wallet, value: '1' });
  for (const [files_, notes, what] of [[files, ['Could not read the ABI kcs4 (HTTP 503).'], /description of token calls did not load/], [empty.files, empty.notes, /The token list did not load/], [{ ...files, sameNames: { standard: 'x' } }, [], /tokens that share a name did not load/], [{ ...files, codeAudit: { standard: 'x' } }, [], /code audit did not load/]]) {
    const r = await explainTransaction({ transaction: tx(ME, [op]) }, makeContext({ files: files_, notes, registry, abis, chain: { url, fetchFn } }));
    assert.equal(r.verdict.level, 'warning');
    assert.ok(r.findings.some((f) => what.test(f.text)), String(what));
  }
});

test('the list of reported scams did not load: a warning where people sign, never silence', async () => {
  const { scamReports, ...others } = files;
  assert.ok(scamReports);
  const ctx = makeContext({ files: others, notes: ['Could not read report-scam/reports.json (HTTP 404), so it was not used.'], registry, abis, chain: { url, fetchFn } });
  const r = await explainTransaction({ transaction: tx(ME, [await call('kcs4', KOIN, 'transfer', { from: ME, to: wallet, value: '1' })]) }, ctx);
  assert.equal(r.verdict.level, 'warning');
  assert.match(r.findings[0].text, /a warning may be missing/);
});

test('the same code as a reported scam: every page says so', () => {
  const r = answers.get(sameCode);
  assert.equal(r.spender.level, 'danger');
  for (const x of ['approve', 'send']) assert.equal(r[x].verdict.level, 'danger', x);
  assert.equal(r.book.verdict.level, 'danger');
  assert.equal(r.mood, 'bad');
  assert.match(r.alerts[0].text, /runs the same code as/);
});

test('a copied name is a danger on every page, also when the copy runs the real token\'s own code', () => {
  for (const a of [fakeBun, fakeKoin]) assert.equal(answers.get(a).held.level, 'danger');
  for (const r of all.filter((x) => ['lookalike', 'known-lookalike'].includes(x.check?.status))) {
    assert.equal(r.held.level, 'danger', r.address);
    assert.equal(r.use.verdict.level, 'danger', r.address);
    assert.equal(r.book.verdict.level, 'danger', r.address);
    assert.equal(r.mood, 'bad', r.address);
    assert.match(r.alerts[0].text, /not the real/);
  }
  assert.equal(answers.get(BUN).held.level, 'ok', 'the real one stays calm');
  assert.equal(answers.get(BUN).book.verdict.level, 'ok');
  assert.equal(answers.get(BUN).alerts.length, 0);
});

test('an allowance: the scanner and the explainer agree on every contract', () => {
  for (const r of all) {
    const calm = r.spender.level === 'info';
    assert.equal(r.approve.verdict.level === 'ok', calm, `${r.address}: allowance list says ${r.spender.level} (${r.spender.who}), explainer says ${r.approve.verdict.level}`);
    assert.notEqual(r.approveAll.verdict.level, 'ok', r.address);
    // No limit, to an address on none of our lists: red in both, also when it runs code we know.
    if (r.standing !== 'known') for (const level of [r.approveAll.verdict.level, r.allowance.level]) assert.equal(level, 'danger', r.address);
    assert.equal(/known app/i.test(r.spender.note), r.standing === 'known' && !/scam/.test(r.spender.who), r.address);
  }
});

test('"known" is about the address: copies of known code are never known, on any page', () => {
  const smartWallet = all.find((r) => r.contract.audit?.name?.startsWith('Veive smart account'));
  assert.equal(smartWallet.standing, 'copy', 'someone\'s smart wallet is not an app');
  for (const a of [fakeBun, launch, smartWallet.address]) {
    const r = answers.get(a);
    assert.equal(r.standing, 'copy');
    assert.notEqual(r.book.verdict.level, 'ok');
    assert.match(r.approve.findings.map((f) => f.text).join(' '), /anyone can upload a copy/);
  }
  for (const r of all.filter((x) => x.book.findings.some((f) => f.level === 'ok'))) assert.ok(r.standing === 'known' || r.contract.listed, r.address);
});

test('who can replace the code: the same answer everywhere, and never green when one key can', () => {
  for (const r of all.filter((x) => x.contract.isContract)) {
    const change = r.safety.questions.find((q) => q.id === 'change').answer;
    if (change === 'never') assert.doesNotMatch(r.spender.note, /Whoever holds its key|Its own code decides/, r.address);
    if (change === 'key') {
      assert.notEqual(r.mood, 'good', r.address);
      assert.doesNotMatch(r.spender.note, /Nobody can replace/, r.address);
    }
  }
});

test('nothing on our lists: every page says unknown, none says safe', () => {
  for (const a of [unknownToken, unknownApp]) {
    const r = answers.get(a);
    assert.equal(r.standing, 'unknown');
    assert.equal(r.safety.level, 'unknown');
    assert.equal(r.mood, 'warn');
    assert.match(verdictLine(r.safety), /could not read/);
    assert.equal(r.book.verdict.level, 'warning');
    assert.equal(r.spender.level, 'warning');
  }
  // On the token list but not reviewed is said as it is, never "on no list".
  for (const r of all.filter((x) => x.contract.listed && x.contract.listed !== 'verified' && x.standing === 'unknown')) assert.doesNotMatch(r.spender.note, /not on any list/, r.address);
  assert.match(answers.get(launch).alerts[0].text, /launch token/, 'a launch template token is named, with its options');
});
