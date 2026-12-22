// The Pre-deploy checklist page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:predeploy-check  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.get_account_rc', 'chain.get_resource_limits'];
const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
const enc = (s) => [s.length, ...Buffer.from(s)];
const sec = (id, body) => [id, body.length, ...body];
// A tiny contract file: one type, imports env.invoke_system_call, exports _start.
const WASM = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, [1, 0x60, 0, 0]), ...sec(2, [1, ...enc('env'), ...enc('invoke_system_call'), 0, 0]), ...sec(3, [1, 0]), ...sec(7, [1, ...enc('_start'), 0, 1])]);

test('predeploy-check page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/predeploy-check/`;

  await t.test('code: red lines first, with the line and where we learned it; nothing is read from a node', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.click('#example-source');
    await page.waitForSelector('#source-result .level-danger');
    await page.fill('#source', `import { System, authority } from "@koinos/sdk-as";\nconst KOIN = "${OLD_KOIN}";\nexport class C {\n  set(): void { System.requireAuthority(authority.authorization_type.contract_call, this.owner); }\n}`);
    await page.click('#check-source');
    await page.waitForSelector('#source-result:not([hidden])');
    const first = await page.textContent('#source-result .finding');
    assert.match(first, /Fix this: Uses the OLD KOIN address/);
    assert.match(first, /line 2/);
    const text = await page.textContent('#source-result');
    assert.match(text, /Checks a signature but never who called/);
    assert.match(text, /Do not upload yet/);
    const link = await page.getAttribute('#source-result .predeploy-learned a', 'href');
    assert.match(link, /^https:\/\/github\.com\/bawcejawn\/Koinos-Tools\/blob\/main\//);
    assert.equal(node.calls.length, 0);
    // Not a contract: one plain line, no list.
    await page.fill('#source', 'milk, eggs, bread');
    await page.click('#check-source');
    await page.waitForFunction(() => /does not look like a Koinos/.test(document.querySelector('#source-status').textContent));
    assert.ok(await page.locator('#source-result').isHidden());
    // Opened files are checked by name.
    await page.setInputFiles('#source-files', [{ name: 'Token.ts', mimeType: 'text/plain', buffer: Buffer.from('import { System } from "@koinos/sdk-as";\nexport class T { a(): void { System.log("x"); } }') }]);
    await page.waitForFunction(() => /Token\.ts, line 2/.test(document.querySelector('#source-result').textContent));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('.wasm and the upload address: cost at today\'s prices, enough Mana or how much more', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {
      'chain.get_account_rc': { rc: '1000' },
      'chain.get_resource_limits': { resource_limit_data: { disk_storage_cost: '61374', network_bandwidth_cost: '9287', compute_bandwidth_cost: '48' } },
    } });
    await page.goto(base);
    await page.setInputFiles('#wasm', { name: 'contract.wasm', mimeType: 'application/wasm', buffer: WASM });
    await page.waitForSelector('#wasm-result:not([hidden])');
    let text = await page.textContent('#wasm-result');
    assert.match(text, new RegExp(`${WASM.length}\\s*bytes`));
    assert.match(text, /Has _start/);
    assert.match(text, /prices on 2026-12-07/);
    await page.fill('#address', ME);
    await page.click('#check-account');
    await page.waitForSelector('#account-result:not([hidden])');
    text = await page.textContent('#account-result');
    assert.match(text, /Not enough Mana yet/);
    assert.match(await page.textContent('#wasm-result'), /mainnet's prices now/);
    assert.equal(await page.getAttribute('#allowances-link', 'href'), `../allowances/?address=${ME}`);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    // Not a wasm file: a plain line.
    await page.setInputFiles('#wasm', { name: 'notes.wasm', mimeType: 'application/wasm', buffer: Buffer.from('hello') });
    await page.waitForFunction(() => /not a \.wasm file/.test(document.querySelector('#wasm-status').textContent));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(`${base}?address=${ME}`);
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#account-status').textContent));
    assert.ok(await page.locator('#account-result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

});
