// The Contract safety check page in a real browser (Chromium), against a pretend node: never mainnet.
// The pretend node answers get_contract_metadata in the real on-chain layout, with the code fingerprints the
// contract audit lists for these addresses.
// Not part of "npm test". Run it with:  npm run test:contract-safety  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { base58Decode, bytesField, bytesToBase64url, base64urlToBytes, concatBytes, uint64Field } from '../../kit/src/chain-read.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const audit = JSON.parse(readFileSync(new URL('../../../site/known-contracts/code-audit.json', import.meta.url), 'utf8'));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const NAMES = '19WxDJ9Kcvx4VqQFkpwVmwVEy1hMuwXtQE'; // Koinos's own name service
const EGG = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC'; // sealed: minted once at launch
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'; // its bridge can mint
const POOL = '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis';
const WALLET = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir'; // a plain address shape, only as text
const sha = (a) => audit.families.find((f) => f.addresses.includes(a)).codeSha256;

function metadata(codeSha256, { system = false, upload = false } = {}) {
  const hash = concatBytes(Uint8Array.from([0x12, 0x20]), Uint8Array.from(Buffer.from(codeSha256, 'hex')));
  return bytesToBase64url(bytesField(1, concatBytes(bytesField(1, hash), system ? uint64Field(2, 1) : new Uint8Array(), upload ? uint64Field(5, 1) : new Uint8Array())));
}

// Answers by the address inside the call's args.
function node(codes) {
  return {
    'chain.invoke_system_call': ({ id, args }) => {
      if (id !== 112) throw new Error('only get_contract_metadata');
      const address = Buffer.from(base64urlToBytes(args).subarray(2));
      for (const [a, value] of Object.entries(codes)) if (address.equals(Buffer.from(base58Decode(a)))) return value;
      return {};
    },
  };
}

test('contract-safety page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const base = `${site}/contract-safety/`;
  const codes = {
    [KOIN]: { value: metadata(sha(KOIN), { system: true }) },
    [NAMES]: { value: metadata(sha(NAMES), { system: true }) },
    [EGG]: { value: metadata(sha(EGG), { upload: true }) },
    [VUSDT]: { value: metadata(sha(VUSDT)) },
    [POOL]: { value: metadata(sha(POOL)) },
    [WALLET]: {},
  };

  await t.test('the examples: a token that can mint, a sealed token, a pool that can pause, a part of Koinos changed only by a vote', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const n = await pretendNode(page, { site, answers: node(codes) });
    await page.goto(base);
    await page.waitForFunction(() => document.querySelectorAll('#address-tokens option').length > 3); // pick a verified token by name
    // The first example must be one that answers: real KOIN runs code our audit has not read yet (2026-12-22).
    assert.match(await page.textContent('[data-demo]'), /vUSDT/);
    await page.click(`[data-demo="${VUSDT}"]`);
    await page.waitForSelector('#result:not([hidden]) .safety-q');
    assert.match(await page.textContent('#verdict'), /someone can make more coins/);
    assert.equal(await page.locator('.safety-q.yes').count(), 1);
    assert.equal(await page.locator('.safety-q').count(), 5);

    await page.click(`[data-demo="${EGG}"]`);
    await page.waitForFunction(() => /nobody can replace its code/.test(document.querySelector('#verdict').textContent));
    assert.match(await page.textContent('.safety-q.once'), /No, made once/);
    assert.match(await page.textContent('.safety-q.never'), /No, sealed/);
    assert.equal(await page.locator('.safety-q.yes').count(), 0);

    await page.click(`[data-demo="${POOL}"]`);
    await page.waitForFunction(() => /pause it/.test(document.querySelector('#verdict').textContent));
    assert.match(await page.textContent('.safety-q.key'), /Yes, by its key/);

    // Every example answers: none may be a code our audit has not read (real KOIN is one, 2026-12-22).
    const demos = await page.$$eval('[data-demo]', (all) => all.map((b) => b.dataset.demo));
    for (const address of demos) assert.ok(audit.families.find((f) => f.addresses.includes(address))?.codeRead, `${address}: the audit has read this example`);
    await page.click(`[data-demo="${NAMES}"]`);
    await page.waitForFunction(() => /Only by vote/.test(document.querySelector('#answers').textContent));
    assert.match(await page.textContent('#next'), /chain memory/);
    for (const c of n.calls) assert.ok(['chain.invoke_system_call', 'chain.read_contract'].includes(c.method), c.method); // the code, and the name of one we have no name for
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a plain wallet, a code we have not read, and a link with ?address=', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: node({ ...codes, [EGG]: { value: metadata('f'.repeat(64)) } }) });
    await page.goto(`${base}?address=${WALLET}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#verdict'), /plain wallet/);
    assert.equal(await page.locator('.safety-q').count(), 0);
    assert.match(await page.getAttribute('#next a', 'href'), /wallet-scanner/);
    await page.fill('#address', EGG);
    await page.click('#check');
    await page.waitForFunction(() => /could not read/.test(document.querySelector('#verdict').textContent));
    // One card for everything unread, and the one about replacing its code.
    assert.equal(await page.locator('.safety-q.unknown').count(), 1);
    assert.match(await page.textContent('.safety-q.unknown'), /make more coins, pause it, block wallets or take coins out\?[\s\S]*Unknown[\s\S]*not read this code yet/);
    assert.equal(await page.locator('.safety-q').count(), 2);
    assert.match(await page.textContent('#notes'), /changed since our whole-chain scan/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('what other pages here warn about shows on top: a reported scam, a copied name', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const FAKE = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
    await pretendNode(page, { site, answers: {
      ...node({ ...codes, [FAKE]: { value: metadata('e'.repeat(64)) } }),
      'chain.read_contract': () => ({ result: bytesToBase64url(bytesField(1, new TextEncoder().encode('KOlN'))) }),
    } });
    await page.route('**/report-scam/reports.json', (route) => route.fulfill({ json: { standard: 'koinos-scam-reports/1', reports: [{ kind: 'contract', target: EGG, reason: 'drainer', issue: 7, reported: '2026-12-01' }] } }));
    await page.goto(`${base}?address=${EGG}`);
    await page.waitForSelector('.safety-verdict.bad');
    assert.match(await page.textContent('#verdict'), /Reported as a scam.*#7.*Do not approve/);
    assert.match(await page.textContent('#notes'), /Its code: No way to make more coins/);
    await page.fill('#address', FAKE);
    await page.click('#check');
    await page.waitForFunction(() => /not the real KOIN/.test(document.querySelector('#verdict').textContent));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the scam reports do not load: the page says a warning may be missing', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: node(codes) });
    await page.route('**/report-scam/reports.json', (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto(`${base}?address=${EGG}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#status'), /scam reports did not load, so a warning may be missing/);
    await page.close();
  });

  await t.test('the audit file does not load: Unknown, never safe', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: node(codes) });
    await page.route('**/known-contracts/code-audit.json', (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto(`${base}?address=${EGG}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#verdict'), /could not read/);
    assert.match(await page.textContent('#status'), /did not load/);
    assert.equal(seen.errors.filter((e) => !/404/.test(e)).length, 0);
    await page.close();
  });

  await t.test('a typo, an empty box, and no node answers: one plain message each', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(base);
    await page.click('#check');
    assert.match(await page.textContent('#status'), /Paste a contract address/);
    await page.fill('#address', `${EGG.slice(0, -1)}J`);
    await page.click('#check');
    await page.waitForFunction(() => /typo/i.test(document.querySelector('#status').textContent));
    await page.fill('#address', EGG);
    await page.click('#check');
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.ok(await page.locator('#result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
