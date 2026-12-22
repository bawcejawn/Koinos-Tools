// Tests for the app's helpers and its small web server. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAddress, fromUnits, isMainnet, plainSendError, rcLimitFor, signedAsPrepared, swapLink, toUnits } from '../koinos.js';
import { APP_FILES, LIBS, build, createAppServer, fileFor } from '../serve.js';
import { CONFIG } from '../config.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('amounts: typed text to smallest units and back', () => {
  assert.equal(toUnits('2.5', 8), '250000000');
  assert.equal(toUnits(' 1 ', 8), '100000000');
  assert.equal(toUnits('0.00000001', 8), '1');
  assert.equal(fromUnits('250000000', 8), '2.5');
  assert.equal(fromUnits(100000000n, 8), '1');
  assert.equal(fromUnits('1', 8), '0.00000001');
  assert.equal(fromUnits('0', 8), '0');
  for (const [bad, why] of [['', /Type an amount/], ['1,000', /no commas/], ['-1', /plain number/], ['1e5', /plain number/],
    ['0', /more than 0/], ['0.000000001', /At most 8/], ['abc', /plain number/], ['184467440737.09551616', /too big/]]) {
    assert.throws(() => toUnits(bad, 8), why, bad);
  }
});

test('addresses: typos and wrong text are caught', () => {
  const sum = (a) => a === KOIN;
  assert.equal(checkAddress(` ${KOIN} `, sum), KOIN);
  assert.throws(() => checkAddress('', sum), /Paste the address/);
  assert.throws(() => checkAddress('0xabc', sum), /not a Koinos address/);
  assert.throws(() => checkAddress(`${KOIN.slice(0, -1)}J`, sum), /typo/);
});

test('Mana limit: the account\'s Mana, capped, and none is a plain error', () => {
  assert.equal(rcLimitFor('5000', '1'), '5000');
  assert.equal(rcLimitFor('900000000', '1'), '100000000');
  assert.throws(() => rcLimitFor('0'), /no Mana/);
  assert.throws(() => rcLimitFor(undefined), /no Mana/);
});

test('network, swap link and error lines', () => {
  assert.equal(isMainnet('EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA=='), true);
  assert.equal(isMainnet('something else'), false);
  const link = new URL(swapLink(KOIN, CONFIG.extra.address));
  assert.equal(link.origin + link.pathname, 'https://afewpools.com/swap.html');
  assert.equal(link.searchParams.get('from'), KOIN);
  assert.equal(plainSendError(new Error('x'), true), 'Cancelled. Nothing was signed or sent.');
  assert.match(plainSendError(Object.assign(new Error('User rejected the request'), { wallet: true })), /wallet said no/);
  assert.match(plainSendError(new Error('insufficient rc')), /Mana/);
  assert.match(plainSendError(new Error('insufficient balance')), /Not enough coins/);
  assert.match(plainSendError(new Error('Failed to fetch')), /reach the node/);
  assert.match(plainSendError(new Error('odd')), /did not go through: odd/);
});

test('the signed transaction is sent only when the wallet signed exactly what was prepared', () => {
  const prepared = { id: '0x1220aa', header: { rc_limit: '5' }, operations: [{ call_contract: { contract_id: KOIN } }] };
  const sent = signedAsPrepared(prepared, { id: '0x1220aa', header: {}, operations: [{ other: 'encoding' }], signatures: ['IAbc'] });
  assert.deepEqual(sent, { ...prepared, signatures: ['IAbc'] }, 'our own operations, the wallet\'s signatures');
  for (const bad of [{ id: '0x1220bb', signatures: ['IAbc'] }, { id: '0x1220aa', signatures: [] }, { id: '0x1220aa' }, { id: '0x1220aa', signatures: [''] }, null]) {
    assert.throws(() => signedAsPrepared(prepared, bad), /changed the transaction or did not sign it\. Nothing was sent\./);
  }
  assert.match(plainSendError(new Error('The account changed during the send. Nothing was sent.')), /^The account changed/);
});

test('settings: addresses look right', () => {
  for (const t of [CONFIG.koin, CONFIG.extra]) {
    assert.match(t.address, /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/);
    assert.ok(Number.isInteger(t.decimals));
  }
  assert.ok(Object.isFrozen(CONFIG));
});

test('the web server serves only the app\'s files', async () => {
  assert.equal(fileFor('/package.json'), null);
  assert.equal(fileFor('/../package.json'), null);
  assert.equal(fileFor('/node_modules/koilib/package.json'), null);
  assert.ok(fileFor('/').endsWith('index.html'));
  const server = createAppServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>My Koinos app<\/title>/);
    assert.equal((await fetch(`${base}/serve.js`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/config.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  } finally {
    server.close();
  }
});

test('build: copies exactly the app\'s files and its libraries', (t) => {
  if (!Object.keys(LIBS).every((name) => existsSync(fileFor(`/${name}`)))) return t.skip('run npm install first');
  const out = mkdtempSync(join(tmpdir(), 'starter-build-'));
  try {
    const written = build(out);
    assert.deepEqual(written, [...APP_FILES, ...Object.keys(LIBS)]);
    assert.deepEqual(readdirSync(join(out, 'lib')).sort(), ['koinos.min.js', 'kondor.min.js', 'long.js']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
