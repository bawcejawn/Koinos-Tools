// Token report card: every reason, the grade math, and whole report cards against a pretend node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRADING, IMPROVE, KOIN as LIB_KOIN, improvements, changesReason, codeReason, powersReason, grade, holderReasons, nameReason, poolReason, reportCard, supplyReason, swapLink, taxReason, checkTokenAddress } from '../src/report.js';
import { ENTRY_POINTS } from '../../token-holders/src/holders.js';
import { fakeFetch, MAINNET_CHAIN_ID } from './fake-node.js';
import { AFP, FAKE_KOIN, KOIN, KOINDX_UP, LOCKER, NEW_TOKEN, UP, VENUES, WALLETS, addressFrom, mainnetState, pretendLock, siteFiles } from './fixtures.js';

const URL_ = 'https://api.koinos.io';
const E8 = 100000000n;
const run = async (token, state, extra = {}) => reportCard({ url: URL_, token, files: siteFiles(), venues: VENUES, fetchFn: fakeFetch(state), ...extra });
const byId = (card, id) => card.reasons.find((r) => r.id === id);

test('grade: points per level, letters, and a forced F', () => {
  assert.equal(LIB_KOIN, KOIN);
  assert.deepEqual(grade([{ level: 'good' }, { level: 'ok' }]), { letter: 'A', score: 100, words: 'Looks solid on every check we can make.', unchecked: 0 });
  assert.equal(grade([{ level: 'warn' }]).letter, 'A'); // 90
  assert.equal(grade([{ level: 'warn' }, { level: 'warn' }]).letter, 'B'); // 80
  assert.equal(grade([{ level: 'warn' }, { level: 'warn' }, { level: 'warn' }]).letter, 'C'); // 70
  assert.equal(grade([{ level: 'bad' }]).letter, 'C'); // 70
  assert.equal(grade([{ level: 'bad' }, { level: 'bad' }]).letter, 'D'); // 40
});

test('fair grading: a check we could not make costs nothing, but too many keep a token from an A', () => {
  assert.equal(GRADING.points.unknown, 0);
  const one = grade([{ level: 'good' }, { level: 'unknown' }]);
  assert.equal(one.score, 100);
  assert.equal(one.letter, 'A');
  assert.equal(one.unchecked, 1);
  assert.match(one.words, /1 check could not be made here, and costs nothing\.$/);
  const two = grade([{ level: 'good' }, { level: 'unknown' }, { level: 'unknown' }]);
  assert.equal(two.score, 100);
  assert.equal(two.letter, 'B', 'too little known to call it solid');
  assert.match(two.words, /2 checks could not be made here/);
  // AB-131: too little known plus a warning is at most a C (unread code and one-key upgrades, powers and taxes unchecked)
  assert.equal(grade([{ level: 'warn' }, { level: 'warn' }, { level: 'unknown' }, { level: 'unknown' }]).letter, 'C');
  assert.equal(grade([{ level: 'warn' }, { level: 'unknown' }]).letter, 'A', 'one check missing does not cap');
  assert.equal(grade([{ level: 'info' }, { level: 'unknown' }, { level: 'unknown' }]).letter, 'B', 'nothing to warn about: only the A cap');
});

test('grade boundaries follow GRADING exactly', () => {
  const at = (score) => grade(Array.from({ length: (100 - score) / 2 }, () => ({ level: 'info' })));
  assert.equal(at(90).letter, 'A');
  assert.equal(at(88).letter, 'B');
  assert.equal(at(76).letter, 'B');
  assert.equal(at(74).letter, 'C');
  assert.equal(at(60).letter, 'C');
  assert.equal(at(58).letter, 'D');
  assert.equal(at(40).letter, 'D');
  assert.equal(at(38).letter, 'F');
  assert.equal(grade(Array.from({ length: 30 }, () => ({ level: 'bad' }))).score, 0, 'never below 0');
  assert.equal(grade([{ level: 'good', fail: true }]).letter, 'F', 'fail always gives F');
  for (const level of ['good', 'ok', 'info', 'unknown', 'warn', 'bad']) assert.equal(typeof GRADING.points[level], 'number');
});

test('name: verified, listed, look-alike, known copy, unknown, no list', () => {
  const list = siteFiles().tokenList;
  assert.equal(nameReason(list, UP, { symbol: 'UP' }).level, 'good');
  const copy = nameReason(list, FAKE_KOIN, { symbol: 'KOlN' });
  assert.equal(copy.level, 'bad');
  assert.equal(copy.fail, true);
  assert.match(copy.title, /looks like KOIN/);
  assert.match(copy.detail, /19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK/);
  assert.equal(nameReason(list, NEW_TOKEN, { symbol: 'MOON' }).level, 'info');
  assert.equal(nameReason(null, NEW_TOKEN, { symbol: 'MOON' }).level, 'unknown');
  const known = list.lookalikes?.find((l) => l.chain === 'koinos');
  if (known) {
    const r = nameReason(list, known.address, { symbol: 'X' });
    assert.equal(r.fail, true);
    assert.match(r.title, /known copy/);
  }
});

test('code and changes: system, verified, template, fake template, unknown, changed', () => {
  const c = (over) => ({ isContract: true, state: { system: false, flags: {} }, rule: { level: 'one-key', text: 'one key' }, verified: null, ...over });
  assert.equal(codeReason({ isContract: false }).fail, true);
  assert.equal(codeReason(c({ state: { system: true } })).level, 'good');
  assert.equal(codeReason(c({ verified: { name: 'X' } })).level, 'good');
  assert.equal(codeReason(c({ changedSinceVerified: true, verified: { name: 'X' } })).level, 'bad');
  assert.equal(codeReason(c(), { isLaunchToken: true, knownTemplate: 'koinos-tools-launch-token/1' }).level, 'good');
  assert.equal(codeReason(c(), { isLaunchToken: true, knownTemplate: null }).level, 'bad');
  assert.equal(codeReason(c()).level, 'warn');
  assert.equal(changesReason({ isContract: false }), null);
  assert.equal(changesReason(c({ state: { system: true }, rule: { text: 'gov' } })).level, 'good');
  assert.equal(changesReason(c()).level, 'warn');
  assert.equal(changesReason(c({ rule: { level: 'own-rules', text: 'own' } })).level, 'info');
  assert.equal(changesReason(c({ changedSinceChecked: true })).level, 'bad');
  const locked = { isLaunchToken: true, knownTemplate: 'x', uploadNeedsContract: true, settings: { code_locked: true } };
  assert.equal(changesReason(c(), locked).level, 'good');
  assert.equal(changesReason(c(), { ...locked, uploadNeedsContract: false }).level, 'warn', 'the setting alone is not enough');
});

test('powers: from the code audit; hidden functions are bad, mint/pause/block warn, none is good', () => {
  const c = (audit) => ({ isContract: true, state: { system: false }, audit });
  const mint = { id: 'mint', level: 'watch', words: 'Can create new coins (more supply).', functions: ['mint'] };
  const fam = { codeRead: true, name: 'Token', confidence: 'likely', members: 3, methods: ['transfer', 'mint'], powers: [mint], hidden: [], guards: ['owner'] };
  assert.equal(powersReason({ isContract: false }), null);
  assert.equal(powersReason(c(fam), { isLaunchToken: true }), null, 'the launch template is read in full above');
  assert.equal(powersReason({ isContract: true, state: { system: true }, audit: fam }), null);
  assert.equal(powersReason(c(null)).level, 'unknown');
  assert.match(powersReason(c(null)).title, /not in our audit/);
  assert.match(powersReason(c(fam), null, { auditLoaded: false }).title, /not checked/);
  assert.equal(powersReason(c({ ...fam, level: 'unknown' })).level, 'unknown', 'never "good" when its functions could not be read');
  const w = powersReason(c(fam));
  assert.equal(w.level, 'warn');
  assert.match(w.title, /can mint more/);
  assert.match(w.detail, /owner controls/);
  assert.equal(powersReason(c({ ...fam, hidden: ['drain'] })).level, 'bad');
  const calm = powersReason(c({ ...fam, level: 'note', powers: [{ id: 'key-upgrade', level: 'note', words: 'x', functions: [] }] }));
  assert.equal(calm.level, 'good');
  assert.match(calm.detail, /unusual names can't be judged/);
  assert.equal(powersReason(c({ ...fam, level: 'watch', unnamed: 2, powers: [] })).level, 'warn');
  const claims = { ...fam, level: 'note', powers: [{ ...mint, level: 'note' }], facts: { mint: 'claims', upgrade: 'never' } };
  assert.equal(powersReason(c(claims)).level, 'info', 'more coins, but only through fixed airdrops');
  assert.match(powersReason(c(claims)).title, /only through its airdrops/);
  assert.equal(powersReason(c({ ...claims, hidden: ['drain'] })).level, 'bad', 'a hidden function still counts');
  const copied = codeReason(c({ ...fam, confidence: 'known', namedBy: 'address', name: 'vUSDT token', source: [{ url: 'https://x' }] }));
  assert.equal(copied.level, 'warn', 'a name a list gave one address is not "known code"');
  const known = codeReason(c({ ...fam, confidence: 'known', name: 'Discover Koinos token template', source: [{ where: 'therexdev/discover-koinos', url: 'https://github.com/therexdev/discover-koinos' }] }));
  assert.equal(known.level, 'info');
  assert.match(known.title, /known code \(Discover Koinos token template\)/);
  assert.match(known.detail, /2 other contracts/);
});

test('a launch token whose build can\'t prove its set-up is at most a C', () => {
  const launch = { isLaunchToken: true, knownTemplate: 'koinos-tools-launch-token/2', settings: {} };
  const r = supplyReason(launch);
  assert.equal(r.level, 'warn');
  assert.match(r.detail, /can't prove how many existed/);
  assert.match(r.detail, /spending permissions/);
  assert.equal(grade([{ id: 'code', level: 'good' }, r]).letter, 'C');
  assert.equal(grade([r, { level: 'bad' }, { level: 'bad' }]).letter, 'F', 'the cap never lifts a lower grade');
  assert.equal(supplyReason({ ...launch, proven: true }), null);
  assert.equal(supplyReason({ ...launch, knownTemplate: null }), null, 'unknown code already gets its own reason');
  assert.equal(supplyReason({ isLaunchToken: false }), null);
  assert.equal(supplyReason(null), null);
});

test('taxes: only the launch template is read; high taxes warn', () => {
  assert.equal(taxReason(null).level, 'unknown');
  assert.equal(taxReason({ isLaunchToken: true, knownTemplate: null }).level, 'unknown');
  const settings = { name: 'Bun', symbol: 'BUN', decimals: 8, initial_supply: 1000n, buy_tax_bps: 0, sell_tax_bps: 0, max_tax_bps: 1000, pool_count: 1, exempt_count: 0, owner: '', code_locked: true };
  const launch = (s) => ({ isLaunchToken: true, knownTemplate: 'koinos-tools-launch-token/1', codeSha256: 'x', uploadNeedsContract: true, settings: { ...settings, ...s } });
  assert.equal(taxReason(launch({})).level, 'good');
  const low = taxReason(launch({ buy_tax_bps: 200, sell_tax_bps: 300 }));
  assert.equal(low.level, 'info');
  assert.equal(low.title, 'Taxes: 2% to buy, 3% to sell');
  assert.equal(taxReason(launch({ buy_tax_bps: 100, sell_tax_bps: 800 })).level, 'warn');
  assert.equal(taxReason({ ...launch({}), notSetUp: true }).level, 'warn');
});

test('holders: pools, locks and the token itself are not people', () => {
  const total = 1000n;
  const summary = (holders, extra = {}) => ({ totalSupply: String(total), complete: true, holderCount: holders.length, historyRead: 10, historyTotal: 10, holders: holders.map(([address, balance]) => ({ address, balance: String(balance) })), ...extra });
  const [a, b, c] = WALLETS;
  // 60% in a pool, 30% in a lock: the largest person holds 4%.
  let r = holderReasons(summary([[AFP, 600n], [LOCKER, 300n], [a, 40n], ...WALLETS.slice(1, 21).map((w) => [w, 3n])]), { [AFP]: 'pool', [LOCKER]: 'lock' }, { decimals: 0, symbol: 'T' }, null, { [LOCKER]: { ok: true, locked: 300n, loose: 0n } });
  assert.equal(r[0].level, 'good');
  assert.equal(r[1].id, 'locks');
  assert.equal(r[1].level, 'good');
  assert.match(r[1].title, /30% of the supply is in a token lock/);
  // Staking and lock contracts read straight from the chain (shared by many people) are named in the locks line.
  r = holderReasons(summary([[a, 40n], ...WALLETS.slice(1, 21).map((w) => [w, 3n])]), {}, { decimals: 0, symbol: 'T' }, { pools: 0n, shared: [{ address: LOCKER, name: 'Big staking pools', amount: 120n }, { address: AFP, name: 'Empty', amount: 0n }] });
  assert.match(r[1].detail, /12% of the supply sits in staking and lock contracts \(Big staking pools\)\.$/);
  r = holderReasons(summary([[a, 600n], [b, 400n]]), {}, { decimals: 0 });
  assert.equal(r[0].level, 'bad');
  assert.match(r[0].title, /one account holds 60%/);
  r = holderReasons(summary([[a, 300n], ...WALLETS.slice(1, 25).map((w) => [w, 29n])]), {}, { decimals: 0 });
  assert.equal(r[0].level, 'warn');
  r = holderReasons(summary([[a, 100n], [b, 100n], [c, 100n]]), {}, { decimals: 0 });
  assert.equal(r[0].level, 'info', 'few holders');
  r = holderReasons(summary([[a, 10n]], { complete: false, historyRead: 3000, historyTotal: 90000 }), {}, { decimals: 0 });
  assert.equal(r[0].level, 'unknown');
  assert.match(r[0].title, /3,000 of 90,000/);
  assert.equal(holderReasons(null, {}, {})[0].level, 'unknown');
  assert.equal(holderReasons(summary([], { totalSupply: '0' }), {}, {})[0].level, 'warn');
});

test('pools: none, thin, ok, deep; stablecoin pools count through the KOIN price', () => {
  const T = NEW_TOKEN;
  const pool = (venue, other, reserve) => ({ venue, tokens: [T, other], reserves: [1n, reserve] });
  assert.equal(poolReason(T, []).level, 'bad');
  assert.equal(poolReason(KOIN, []).level, 'good');
  assert.equal(poolReason(T, [pool('afp', KOIN, 1_000n * E8)]).level, 'warn');
  const ok = poolReason(T, [pool('afp', KOIN, 10_000n * E8), pool('koindx', KOIN, 5_000n * E8)]);
  assert.equal(ok.level, 'ok');
  assert.match(ok.detail, /^A Few Pools: about 10,000 KOIN on the other side\. KoinDX: about 5,000 KOIN/);
  assert.match(ok.detail, /move the price about 0\.7%/);
  assert.equal(poolReason(T, [pool('afp', KOIN, 60_000n * E8)]).level, 'good');
  // 1 vUSDT = 65 KOIN: 1,000 vUSDT on the other side is 65,000 KOIN.
  const stable = poolReason(T, [pool('afp', '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh', 1_000n * E8)], { koinPerStable: { num: 65n, den: 1n } });
  assert.equal(stable.level, 'good');
  // Without a KOIN price it can't be counted, so it is thin.
  assert.equal(poolReason(T, [pool('afp', '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh', 1_000n * E8)]).level, 'warn');
});

test('swap link: A Few Pools, KOIN to the token, in its own swap button layout', () => {
  assert.equal(swapLink(UP), `https://afewpools.com/?from=${KOIN}&to=${UP}#trade`);
});

test('typed addresses are checked before any read', async () => {
  await assert.rejects(checkTokenAddress(''), /Paste a token address/);
  await assert.rejects(checkTokenAddress('1abc'), /not a valid Koinos address/);
  await assert.rejects(checkTokenAddress(`${UP.slice(0, -1)}X`), /not a valid Koinos address/);
  assert.equal(await checkTokenAddress(`  ${UP} `), UP);
});

test('report card: a verified token with deep pools and a lock: each reason, and C for code nobody checked that one key can change', async () => {
  const state = await mainnetState();
  const card = await run(UP, state);
  assert.equal(card.info.symbol, 'UP');
  assert.equal(byId(card, 'name').level, 'good');
  assert.equal(byId(card, 'code').level, 'warn', 'source not verified');
  assert.equal(byId(card, 'changes').level, 'warn', 'one key');
  assert.equal(byId(card, 'taxes').level, 'unknown');
  assert.equal(byId(card, 'holders').level, 'good');
  assert.match(byId(card, 'locks').title, /10% of the supply is in a token lock/);
  assert.match(byId(card, 'locks').detail, /^10,000,000 UP sit in Koinos Tools token locks/);
  assert.equal(byId(card, 'pools').level, 'good');
  assert.match(byId(card, 'pools').detail, /^A Few Pools: about 60,000 KOIN on the other side\. KoinDX: about 5,000 KOIN/);
  assert.deepEqual(card.pools.map((p) => p.venue), ['afp', 'koindx'], 'A Few Pools first');
  assert.equal(card.grade.letter, 'C'); // 100 - 10 - 10 = 80, but two checks could not be made and two are warnings (AB-131)
  // Fair ways up: verify the source, take away the single key. Nothing for the taxes we could not read.
  assert.deepEqual(card.improve.map((x) => x.id), ['code', 'changes']);
  assert.match(card.improve[0].href, /\/source-verification\/$/);
  assert.match(card.improve[1].href, /\/multisig\/$/);
  assert.equal(card.swap, `https://afewpools.com/?from=${KOIN}&to=${UP}#trade`);
  const kinds = Object.fromEntries(card.holders.map((h) => [h.address, h.kind]));
  assert.equal(kinds[AFP], 'pool');
  assert.equal(kinds[LOCKER], 'lock');
  assert.ok(card.holders.some((h) => WALLETS.includes(h.address) && h.kind === 'wallet'));
  assert.ok(!state.calls.some((c) => !['chain.get_chain_id', 'chain.read_contract', 'chain.invoke_system_call', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id', 'block_store.get_blocks_by_height', 'chain.get_head_info'].includes(c.method)), 'read calls only');
  assert.equal(byId(card, 'activity').level, 'good', 'used a day ago');
  assert.match(byId(card, 'activity').title, /^Activity: alive \(last used 1 day ago/);
});

test('report card: one wallet holding 90%, unknown code and no pools is an F', async () => {
  const card = await run(NEW_TOKEN, await mainnetState());
  assert.equal(byId(card, 'holders').level, 'bad');
  assert.match(byId(card, 'holders').detail, new RegExp(WALLETS[0]));
  assert.equal(byId(card, 'pools').level, 'bad');
  assert.equal(card.grade.letter, 'F'); // 100 - 2 - 10 - 10 - 30 - 30 < 40
  assert.ok(card.improve.some((x) => x.id === 'holders' && /token-lock/.test(x.href)), 'lock the big share');
  assert.ok(card.improve.some((x) => x.id === 'pools' && /koindx\.com/.test(x.href)), 'add a pool');
  assert.equal(card.swap, null, 'no swap button for an F');
});

test('report card: a look-alike is always F, with the real address', async () => {
  const card = await run(FAKE_KOIN, await mainnetState());
  assert.equal(card.grade.letter, 'F');
  assert.match(byId(card, 'name').detail, /19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK/);
  assert.equal(card.swap, null);
});

test('report card: KOIN is graded as a system token, even on a node with no history', async () => {
  const card = await run(KOIN, await mainnetState());
  assert.equal(byId(card, 'code').level, 'good');
  assert.equal(byId(card, 'changes').level, 'good');
  assert.equal(byId(card, 'taxes').level, 'ok');
  assert.equal(byId(card, 'pools').level, 'good');
  assert.equal(byId(card, 'holders').level, 'unknown');
  assert.equal(card.grade.letter, 'A'); // only the unread holders: 95
});

test('report card: a wallet address or a contract that is no token', async () => {
  const state = await mainnetState();
  let card = await run(WALLETS[3], state);
  assert.equal(card.grade.letter, 'F');
  assert.match(card.reasons[0].title, /no contract here/);
  card = await run(AFP, state);
  assert.equal(card.grade.letter, 'F');
  assert.match(card.reasons[0].title, /Not a token/);
});

test('report card: a watched token whose code changed with no notice loses points', async () => {
  const state = await mainnetState();
  state.code[UP].sha = 'f'.repeat(64);
  const card = await run(UP, state);
  assert.equal(byId(card, 'changes').level, 'bad');
  assert.match(byId(card, 'changes').title, /changed with no notice/);
});

test('report card: a long history is read in part and not graded', async () => {
  const card = await run(UP, await mainnetState(), { limits: { historyEntries: 5 } });
  const h = byId(card, 'holders');
  assert.equal(h.level, 'unknown');
  assert.equal(h.action, 'token-holders');
});

test('report card: a pool that fails to read is named in the notes; the rest still works', async () => {
  const state = await mainnetState();
  state.down = [AFP];
  const card = await run(UP, state);
  assert.ok(card.notes.some((n) => /A Few Pools pool with/.test(n)));
  assert.deepEqual(card.pools.map((p) => p.address), [KOINDX_UP]);
});

test('report card: the network must match', async () => {
  const state = await mainnetState();
  await assert.rejects(run(UP, state, { network: 'test' }), /is Koinos mainnet, not a test chain/);
  state.chainId = 'local-chain-id';
  await assert.rejects(run(UP, state), /not on Koinos mainnet/);
  const card = await run(UP, state, { network: 'test' });
  assert.equal(byId(card, 'name').level, 'unknown', 'the mainnet token list is not used on a test chain');
  assert.equal(card.swap, null, 'no mainnet swap link for a test chain token');
  assert.ok(card.notes.some((n) => /test chain/.test(n)));
});

test('report card: chain text is returned as plain text, never changed into HTML', async () => {
  const card = await run(UP, await mainnetState({ evil: true }));
  assert.equal(card.info.name, '<img src=x onerror=alert(1)>');
});

test('fixtures make valid, distinct addresses', () => {
  const all = new Set([...WALLETS, NEW_TOKEN, FAKE_KOIN, LOCKER, KOINDX_UP, addressFrom('x')]);
  assert.equal(all.size, WALLETS.length + 5);
  assert.equal(MAINNET_CHAIN_ID, 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==');
});

test('fair ways to raise a grade: one per reason that is not green, real links only, none for a copy', () => {
  const reasons = [
    { id: 'name', level: 'info' }, { id: 'code', level: 'warn' }, { id: 'changes', level: 'warn' }, { id: 'powers', level: 'unknown' },
    { id: 'taxes', level: 'unknown' }, { id: 'holders', level: 'warn' }, { id: 'locks', level: 'ok' }, { id: 'pools', level: 'warn' },
  ];
  assert.deepEqual(improvements(reasons).map((x) => x.id), ['name', 'code', 'changes', 'holders', 'locks', 'pools']);
  assert.deepEqual(improvements([{ id: 'name', level: 'bad', fail: true }, { id: 'code', level: 'bad', fail: true }]), [], 'a copy or a non-token has no way up');
  assert.deepEqual(improvements([{ id: 'code', level: 'good' }, { id: 'pools', level: 'good' }]), []);
  for (const [id, byLevel] of Object.entries(IMPROVE)) {
    for (const [level, tip] of Object.entries(byLevel)) {
      assert.ok(['info', 'ok', 'warn', 'bad'].includes(level), `${id}.${level}`);
      assert.match(tip.href, /^https:\/\/(koinos-tools\.pages\.dev\/|github\.com\/bawcejawn\/Koinos-Tools\/issues\/new$|koindx\.com\/)/, `${id}.${level}`);
      assert.ok(tip.text.length < 200 && tip.label, `${id}.${level}`);
      assert.doesNotMatch(tip.text, /\b(pay|buy a|fee|boost|sponsor)\b/i, 'no paid way up');
    }
  }
});

test('fair holders: a contract holding most of the supply is a warning to look, not a fail', () => {
  const summary = { complete: true, totalSupply: '1000', holderCount: 50, holders: [{ address: '1Big', balance: '700' }, { address: '1Small', balance: '10' }] };
  assert.equal(holderReasons(summary, { '1Big': 'contract' }, { decimals: 0, symbol: 'T' })[0].level, 'warn');
  assert.match(holderReasons(summary, { '1Big': 'contract' }, { decimals: 0, symbol: 'T' })[0].title, /one contract holds 70%/);
  assert.equal(holderReasons(summary, { '1Big': 'wallet' }, { decimals: 0, symbol: 'T' })[0].level, 'bad');
});

test('report card: a node that loses the token reads is "try again", never a failing "Not a token" card', async () => {
  const state = await mainnetState();
  const real = fakeFetch(state);
  for (const lost of [['decimals'], ['symbol', 'name', 'decimals', 'totalSupply']]) {
    const entries = new Set(lost.map((e) => ENTRY_POINTS[e]));
    const fetchFn = async (url, options) => {
      const body = JSON.parse(options.body);
      if (body.method === 'chain.read_contract' && body.params.contract_id === UP && entries.has(Number(body.params.entry_point))) return new Response('busy', { status: 500 });
      return real(url, options);
    };
    await assert.rejects(reportCard({ url: URL_, token: UP, files: siteFiles(), fetchFn }), /did not answer for this token. Try again/);
  }
});
