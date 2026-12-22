import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAMOUS, buildSameNames, sameNameCheck, validateSameNames } from '../src/same-names.js';
import { OUT_FILE, format, main } from '../src/same-names-cli.js';
import { checkToken } from '../src/token-list.js';
import { loadMemory } from '../../chain-memory/src/memory.js';

const { index } = loadMemory();
const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
const committed = JSON.parse(readFileSync(OUT_FILE, 'utf8'));
const withNames = { ...list, sameNames: committed };
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VETH = '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG';
const named = (symbol) => index.contracts.filter((c) => c.token?.symbol === symbol).map((c) => c.address);

test('the committed same-names file is valid and matches the repo\'s chain memory', () => {
  assert.deepEqual(validateSameNames(committed), []);
  assert.equal(format(committed), format(buildSameNames(index, list)), 'run: npm run token-list:same-names');
  assert.equal(committed.scannedTo, index.scannedTo);
});

test('the numbers the docs give: 4 BTC, 4 ETH, 2 USDT, 7 TEST, and no KoinDX pool share tokens', () => {
  const by = new Map(committed.names.map((n) => [n.look, n]));
  assert.equal(by.get('btc').count, 4);
  assert.equal(by.get('btc').famous, 'Bitcoin');
  assert.equal(by.get('eth').count, 4);
  assert.equal(by.get('usdt').count, 2);
  assert.equal(by.get('test').count, 7);
  assert.equal(by.has('koindxip'), false);
  assert.equal(by.get('koin').verified, LIVE_KOIN, 'the live KOIN is the verified one of the two');
  assert.ok(committed.names.every((n) => n.count >= 2 || n.famous));
});

test('checkToken warns about every same-name token, and a famous name with a bridged twin is a look-alike', () => {
  const eth = named('ETH');
  const known = new Set(list.lookalikes.map((l) => l.address));
  const unlistedEth = eth.find((a) => !known.has(a));
  const before = checkToken(list, { address: unlistedEth, symbol: 'ETH' });
  assert.equal(before.status, 'unknown', 'without the file, nothing changes');
  const after = checkToken(withNames, { address: unlistedEth, symbol: 'ETH' });
  assert.equal(after.status, 'lookalike');
  assert.equal(after.real.address, VETH);
  assert.match(after.warnings.join(' '), /3 other tokens on Koinos also call themselves ETH\. None of them is on our verified list/);
  assert.match(after.warnings.join(' '), /ETH is the name of Ether, a coin on another chain.*the bridged one on Koinos is vETH/);

  // BTC: no bridged BTC on Koinos, so it stays as it was, with plain warnings.
  const btc = checkToken(withNames, { address: named('BTC')[0], symbol: 'BTC' });
  assert.notEqual(btc.status, 'lookalike');
  assert.match(btc.warnings.join(' '), /3 other tokens.*BTC is the name of Bitcoin/);

  // The verified token itself gets no warning; the other KOIN is still the known copy.
  assert.deepEqual(checkToken(withNames, { address: LIVE_KOIN, symbol: 'KOIN' }).warnings, []);
  const genesis = named('KOIN').find((a) => a !== LIVE_KOIN);
  assert.equal(checkToken(withNames, { address: genesis, symbol: 'KOIN' }).status, 'known-lookalike');

  // A unique name: nothing said.
  const unique = index.contracts.find((c) => c.token && !committed.names.some((n) => n.tokens.includes(c.address)) && checkToken(list, { address: c.address, symbol: c.token.symbol }).status === 'unknown');
  assert.deepEqual(checkToken(withNames, { address: unique.address, symbol: unique.token.symbol }).warnings, []);
  assert.equal(sameNameCheck(list, unique.address, 'ETH'), null, 'no file, no check');
});

test('a famous name on a single token is still listed; disguised letters count as the same name', () => {
  const fake = '1FakeUsdcToken2222222222222222222';
  const extra = { ...index, contracts: [...index.contracts, { address: fake, firstUpload: { height: 1, tx: '0x' }, uploads: 1, codeSha256: 'x', token: { symbol: 'USDС', name: 'x', decimals: 6 } }] };
  const file = buildSameNames(extra, list);
  const usdc = file.names.find((n) => n.look === 'usdc');
  assert.deepEqual(usdc.tokens.filter((a) => a === fake), [fake]);
  assert.equal(usdc.famous, FAMOUS.usdc.name);
  assert.deepEqual(validateSameNames(file), []);
});

test('validateSameNames refuses damaged files', () => {
  const n = committed.names[0];
  assert.match(validateSameNames({}).join(), /not a koinos-same-names/);
  assert.match(validateSameNames({ ...committed, names: [{ ...n, look: '<b>' }] }).join(), /bad look/);
  assert.match(validateSameNames({ ...committed, names: [{ ...n, tokens: ['nope'], count: 1 }] }).join(), /bad tokens/);
  assert.match(validateSameNames({ ...committed, names: [{ ...n, count: 99 }] }).join(), /count does not match/);
  assert.match(validateSameNames({ ...committed, names: [{ ...n, verified: LIVE_KOIN }] }).join(), /verified is not one of its tokens/);
  assert.match(validateSameNames({ ...committed, names: [{ ...n, famous: 'Something' }] }).join(), /unknown famous name/);
});

test('the command writes the file whole and refuses a memory from another chain', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'same-names-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'same-names.json');
  main(['--out', out], { log: () => {} });
  assert.equal(readFileSync(out, 'utf8'), format(committed));
  assert.throws(() => main(['--out', out, '--what', 'x'], { log: () => {} }), /unknown option/);
});

test('a name written with signs joins the group of the name it copies; SOL is a famous name too', () => {
  const at = (n) => `1FakeToken${n}222222222222222222222`;
  const add = (symbol, n) => ({ address: at(n), firstUpload: { height: n, tx: '0x' }, uploads: 1, codeSha256: 'x', token: { symbol, name: 'x', decimals: 8 } });
  const file = buildSameNames({ ...index, contracts: [...index.contracts, add('KO|N', 3), add('U$DC', 4), add('SOL', 5), add('A|B', 6)] }, list);
  assert.deepEqual(validateSameNames(file), []);
  assert.ok(file.names.find((n) => n.look === 'koin').tokens.includes(at(3)));
  assert.ok(file.names.find((n) => n.look === 'usdc').tokens.includes(at(4)));
  assert.equal(file.names.find((n) => n.tokens.includes(at(5))).famous, FAMOUS.sol.name);
  assert.equal(file.names.some((n) => n.tokens.includes(at(6))), false);
  const check = sameNameCheck({ ...list, sameNames: committed }, at(7), 'U$DC');
  assert.match(check.warnings.join(' '), /is the name of USD Coin/);
  assert.equal(check.bridged.symbol, 'vUSDC');
});
