// Tests for sending, the Mana Station and practice mode, with a pretend wallet, node and test chain. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';
import { CONFIG as YOURS } from '../config.js';
import { chainRefusal, sendOperations } from '../send.js';
import { STATION_EXTRA, plainSendError, withLimit } from '../koinos.js';
import { stationPays } from '../mana-station.js';
import { startPractice } from '../practice.js';
import { APP_FILES, createAppServer, listen } from '../serve.js';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const STATION = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const OP = { call_contract: { contract_id: ME, entry_point: 5, args: '' } };

/** A pretend browser: preview loaded, a wallet that signs, a node that takes it. */
function setup({ rc = '900000000', says = { ok: true }, submit, sign, wait, receipt = { reverted: false } } = {}) {
  const seen = { signed: [], sent: [], asked: [] };
  const provider = {
    getAccountRc: async () => rc,
    sendTransaction: async (tx) => {
      seen.sent.push(tx);
      return submit ? submit(tx) : { receipt: { id: tx.id }, transaction: tx };
    },
    wait: wait ?? (async () => ({ blockNumber: 7 })),
    getBlocks: async (height) => [{ block_height: String(height), receipt: { transaction_receipts: [{ id: '0x1220other', reverted: true }, { id: '0x1220aa', ...receipt }] } }],
  };
  const kondor = {
    [Symbol.for('koinos-tx-preview.wrapped')]: true,
    getSigner: (a) => ({ signTransaction: async (tx, abis) => { seen.signed.push({ a, tx, abis }); return sign ? sign(tx) : { ...tx, signatures: ['IAbc'] }; } }),
  };
  const win = {
    KoinosTxPreview: {},
    kondor,
    Transaction: { prepareTransaction: async ({ header, operations }) => ({ id: '0x1220aa', header, operations }) },
    Contract: class { constructor(o) { this.id = o.id; } functions = { would_pay: async (args) => { seen.asked.push(args); if (says instanceof Error) throw says; return { result: says }; } }; },
  };
  const go = (more) => sendOperations({ provider, from: ME, operations: [OP], abis: { [ME]: { methods: {} } }, maxManaKoin: '1', win, ...more });
  return { seen, go, win };
}
const station = { address: STATION, usualManaKoin: '0.5' };

test('a send: the person pays, capped; the wallet gets plain data and the ABI', async () => {
  const { seen, go } = setup();
  assert.deepEqual(await go(), { id: '0x1220aa', block: 7, paidBy: 'wallet' });
  assert.deepEqual(seen.signed[0].tx.header, { payer: ME, rc_limit: '100000000' });
  assert.deepEqual(Object.keys(seen.signed[0].abis), [ME]);
  assert.deepEqual(seen.sent[0].signatures, ['IAbc']);
  assert.equal(seen.asked.length, 0);
});

test('a Mana Station that agrees pays: payer = station, payee = the person, 1.5 Mana on top', async () => {
  const { seen, go } = setup({ rc: '0' }); // the person has no Mana at all
  assert.equal((await go({ station })).paidBy, 'station');
  assert.equal(STATION_EXTRA, 150_000_000n);
  assert.deepEqual(seen.signed[0].tx.header, { payer: STATION, payee: ME, rc_limit: '200000000' });
  assert.deepEqual(seen.asked, [{ sender: ME, rc: '200000000', contract: ME, entry_point: 5 }]);
});

test('a station that says no, or does not answer: the person pays; with no Mana, both reasons are said', async () => {
  for (const says of [{ ok: false, reason: 'not covered' }, {}, new Error('offline')]) {
    const { seen, go } = setup({ says });
    assert.equal((await go({ station })).paidBy, 'wallet');
    assert.equal(seen.signed.length, 1, 'signed once');
  }
  const poor = setup({ says: { ok: false, reason: 'not covered' }, rc: '0' });
  await assert.rejects(poor.go({ station }), /does not pay for this \(not covered\), and: This account has no Mana.*Nothing was sent\.$/);
  assert.equal((await stationPays({ Contract: setup().win.Contract, station: STATION, from: ME, operations: [{ upload_contract: {} }], rcLimit: '1' })).ok, false);
});

const refuse = (error) => async () => { throw new Error(JSON.stringify({ error, code: 1, logs: [] })); };

test('a station that refuses says so, so the next try uses the person\'s own Mana; another refusal is not blamed on it', async () => {
  await assert.rejects(setup({ submit: refuse('insufficient rc') }).go({ station }), (e) => e.station === true && /Nothing was sent\.$/.test(e.message) && !e.sentId);
  await assert.rejects(setup({ submit: refuse('invalid transaction nonce') }).go({ station }), (e) => !e.station && !e.sentId && /earlier send/.test(plainSendError(e)));
});

test('no clear answer after sending is "maybe sent", never a plain failure, also when a station pays', async () => {
  // What koilib throws for: offline, a broken reply, a time limit, and gateways that answer with an error of their own.
  const unclear = [new TypeError('Failed to fetch'), new SyntaxError('bad json'), Object.assign(new Error('x'), { name: 'TimeLimit' }),
    new Error('undefined error'), new Error('request timeout'), new Error('Bad gateway'), new Error('undefined'),
    new Error('{"error":"An internal server error has occurred","data":"context deadline exceeded"}'), new Error('{"error":"context deadline exceeded","code":-32000}')];
  for (const e of unclear) {
    for (const more of [{}, { station }]) {
      await assert.rejects(setup({ submit: async () => { throw e; } }).go(more), (x) => x.sentId === '0x1220aa' && !x.station, e.message);
    }
  }
  await assert.rejects(setup({ wait: async () => { throw new Error('timeout'); } }).go(), (x) => x.sentId === '0x1220aa');
});

test('the chain\'s own no is a plain failure, in the right words', async () => {
  await assert.rejects(setup({ submit: refuse("account 'from' has insufficient balance") }).go(), (x) => !x.sentId && plainSendError(x) === 'Not enough coins for this send.');
  assert.doesNotMatch(plainSendError(new Error('{"error":"request denied by contract","code":1}')), /wallet/);
  assert.equal(chainRefusal(new Error('hello')), null);
});

test('"done" only when the block says it worked: a reverted transaction fails, a missing receipt is "maybe sent"', async () => {
  await assert.rejects(setup({ receipt: { reverted: true, logs: ['no coins'] } }).go(), (e) => !e.sentId && /failed on the chain: no coins.*Nothing was sent\.$/.test(e.message));
  // A practice run that reverts is still waiting to go in a block, so the block decides.
  assert.equal((await setup({ submit: async (tx) => ({ receipt: { reverted: true }, transaction: tx }) }).go()).block, 7);
  await assert.rejects(setup({ receipt: { id: 'another' } }).go(), (e) => e.sentId === '0x1220aa');
});

test('one send at a time: a double click sends once', async () => {
  let release;
  const { go, seen } = setup({ sign: (tx) => new Promise((r) => { release = () => r({ ...tx, signatures: ['IAbc'] }); }) });
  const first = go();
  await assert.rejects(go(), { busy: true, message: /did nothing/ });
  while (!release) await new Promise((r) => setTimeout(r, 1));
  release();
  await first;
  assert.equal(seen.sent.length, 1);
});

test('nothing is sent without the preview box, after an account switch, or when the wallet signed something else', async () => {
  const none = setup();
  none.win.KoinosTxPreview = undefined;
  await assert.rejects(none.go(), /preview box did not load/);
  const moved = setup();
  await assert.rejects(moved.go({ stillSame: () => { throw new Error('switched'); } }), /switched/);
  assert.equal(moved.seen.signed.length, 0);
  const other = setup({ sign: (tx) => ({ ...tx, id: '0x1220bb', signatures: ['IAbc'] }) });
  await assert.rejects(other.go(), /changed the transaction/);
  for (const s of [none, moved, other]) assert.equal(s.seen.sent.length, 0);
});

test('a node that stops answering while waiting for the block still ends in "maybe sent"', { timeout: 5000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { go } = setup({ wait: () => new Promise(() => {}) });
  const ends = assert.rejects(go(), (e) => e.sentId === '0x1220aa');
  for (let i = 0; i < 20; i += 1) { await new Promise((r) => setImmediate(r)); t.mock.timers.tick(5_000); }
  await ends;
});

test('errors name the right cause', async () => {
  const coins = `account '1ArcXyz' has insufficient balance`;
  assert.equal(plainSendError(new Error(JSON.stringify({ error: coins, code: 1, logs: [coins] }))), 'Not enough coins for this send.');
  assert.match(plainSendError(new Error('{"error":"insufficient rc","code":-1}')), /Mana/);
  assert.match(plainSendError(new Error('connect ECONNREFUSED')), /node/);
  await assert.rejects(setup({ sign: async () => { throw new Error('User rejected the request'); } }).go(), (e) => /wallet said no/.test(plainSendError(e)));
  // The called contract's own "not authorized" is not the station's fault; the station's own is.
  await assert.rejects(setup({ submit: refuse(`account ${ME} has not authorized transfer`) }).go({ station }), (e) => !e.station);
  await assert.rejects(setup({ submit: refuse(`account ${STATION} has not authorized transaction`) }).go({ station }), (e) => e.station === true);
  assert.equal(chainRefusal(new Error('{"error":"Service Unavailable","code":503}')), null);
});

test('withLimit: a node that never answers ends with a TimeLimit error', async () => {
  assert.equal(await withLimit(Promise.resolve(5), 50), 5);
  await assert.rejects(withLimit(new Promise(() => {}), 10), { name: 'TimeLimit' });
});

// ---------- practice mode ----------

const CHAIN = 'EiAlocalTestChainIdlocalTestChainIdlocalTest0=';
async function pretendKit(t, change = {}) {
  const funded = [];
  const info = { rpcUrl: 'http://127.0.0.1:8280', chainId: CHAIN, koin: { symbol: 'tKOIN', address: ME, decimals: 8, name: 'x' }, testToken: { symbol: 'TKN', address: STATION, decimals: 8 }, ...change };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url === '/fund') funded.push(JSON.parse(body));
    res.end(JSON.stringify(req.url === '/info' ? info : {}));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { kit: `http://127.0.0.1:${server.address().port}`, funded };
}
const keys = [];
class Signer { constructor({ privateKey }) { keys.push(privateKey); } getAddress() { return ME; } }

test('practice: your page and settings, pointed at the test chain, with a throwaway wallet', async (t) => {
  const { kit, funded } = await pretendKit(t);
  const { files, address } = await startPractice({ kit, Signer });
  assert.equal(address, ME);
  assert.deepEqual(funded, [{ address: ME, koin: '100', token: '100' }]);
  assert.match(files['index.html'](), /connect-src http:\/\/127\.0\.0\.1:8280;/);
  assert.doesNotMatch(files['index.html'](), /api\.koinos\.io/);
  const { CONFIG } = await import(`data:text/javascript,${encodeURIComponent(files['config.js']())}`);
  assert.equal(CONFIG.name, `${YOURS.name} (practice)`);
  assert.equal(CONFIG.node, 'http://127.0.0.1:8280');
  assert.deepEqual(CONFIG.koin, { symbol: 'tKOIN', address: ME, decimals: 8 });
  assert.equal(CONFIG.manaStation, '');
  assert.equal(CONFIG.maxManaKoin, YOURS.maxManaKoin, 'your other settings stay');
  const wallet = files['lib/kondor.min.js']();
  assert.ok(wallet.includes(JSON.stringify(keys.at(-1))) && wallet.includes(CHAIN));
  await startPractice({ kit, Signer });
  assert.notEqual(keys.at(-1), keys.at(-2), 'a new key every time');
  assert.equal(CONFIG.practice, true);

  // --no-koin and --station
  const poor = await startPractice({ kit, Signer, koin: '0', station: ME });
  assert.equal(funded.at(-1).koin, '0');
  assert.match(poor.files['config.js'](), new RegExp(`"manaStation":"${ME}"`));
  await assert.rejects(startPractice({ kit, Signer, station: "x'}" }), /--station needs the address/);
});

test('practice: the wallet signs only for the test chain', async (t) => {
  const { kit } = await pretendKit(t);
  const { files } = await startPractice({ kit, Signer });
  const window = { Signer: class { getAddress() { return ME; } async signTransaction(tx) { return { ...tx, signatures: ['x'] }; } } };
  new Function('window', files['lib/kondor.min.js']())(window);
  const signer = window.kondor.getSigner();
  assert.deepEqual((await signer.signTransaction({ header: { chain_id: CHAIN } })).signatures, ['x']);
  await assert.rejects(signer.signTransaction({ header: { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' } }), /only for the local test chain/);
  await assert.rejects(signer.signTransaction({}), /only for the local test chain/);
});

test('practice: no test chain, mainnet, or a node elsewhere is refused in plain words', async (t) => {
  await assert.rejects(startPractice({ kit: 'http://127.0.0.1:1', Signer }), /test chain is not running.*\n.*local-chain/);
  for (const bad of [{ chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' }, { rpcUrl: 'https://api.koinos.io' }, { chainId: '' }]) {
    const { kit, funded } = await pretendKit(t, bad);
    await assert.rejects(startPractice({ kit, Signer }), /never uses a real network/);
    assert.equal(funded.length, 0);
  }
});

test('practice files never ship: not in APP_FILES', () => {
  for (const f of APP_FILES) assert.doesNotMatch(f, /practice/);
  assert.doesNotMatch(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /practice/);
});

test('the server: swapped files, a hint for a new file, and the next free port', async (t) => {
  const said = [];
  const one = createAppServer(undefined, undefined, { files: { 'config.js': () => 'swapped' }, log: (m) => said.push(m) });
  const two = createAppServer();
  t.after(() => { one.close(); two.close(); });
  const a = await listen(one);
  const b = await listen(two);
  assert.notEqual(a, b);
  await assert.rejects(listen(createAppServer(), a), /in use by another program/);
  assert.equal(await (await fetch(`http://127.0.0.1:${a}/config.js`)).text(), 'swapped');
  assert.equal((await fetch(`http://127.0.0.1:${a}/practice.js`)).status, 404);
  assert.match(said.join(), /practice\.js is in your folder but not in APP_FILES/);
  assert.equal((await fetch(`http://127.0.0.1:${a}/nothing.js`)).status, 404);
  assert.equal(said.length, 1);
  // A broken address, or another website's name pointed at this computer, gets nothing and stops nothing.
  const raw = (path, host) => new Promise((done, no) => request({ port: a, host: '127.0.0.1', path, headers: { host } }, (r) => { r.resume(); done(r.statusCode); }).on('error', no).end());
  assert.equal(await raw('//', `127.0.0.1:${a}`), 400);
  assert.equal(await raw('/lib/kondor.min.js', `evil.example:${a}`), 421);
  assert.equal(await raw('/config.js', `localhost:${a}`), 200);
});
