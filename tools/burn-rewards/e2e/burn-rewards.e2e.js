// The burn and block reward page in a real browser (Chromium). Never touches mainnet: every call the
// page makes to a mainnet node is answered by a fake node (test/fake-node.js) in the real shapes.
// Not part of "npm test". Run it with:  npm run test:burn-rewards  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE } from '../../../site/assets/errors.js';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { DEFAULT_STATE, PRODUCERS, answer } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

test('burn and block reward page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/burn-rewards/`;

  async function open({ state = DEFAULT_STATE, firstDown = false } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const calls = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // Anything else on the internet: offline.
    await page.route('**/*', (route) => (route.request().url().startsWith('http://127.0.0.1') ? route.continue() : route.abort('internetdisconnected')));
    for (const node of NODES) {
      await page.route(`${node}/**`, async (route) => {
        if (firstDown && node.includes('api.koinos.io')) return route.abort('connectionrefused');
        const call = JSON.parse(route.request().postData());
        calls.push(call.method);
        let body;
        try {
          body = { jsonrpc: '2.0', id: call.id, result: answer(state, call.method, call.params) };
        } catch (e) {
          body = { jsonrpc: '2.0', id: call.id, error: { message: e.message } };
        }
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body, (k, v) => (typeof v === 'bigint' ? String(v) : v)) });
      });
    }
    await page.goto(base);
    return { page, errors, calls };
  }

  await t.test('network numbers, producers and the check', async () => {
    const { page, errors, calls } = await open();
    await page.waitForSelector('#producers tr', { state: 'attached' });
    const net = await page.textContent('#network');
    assert.match(net, /Producers earn about \d+\.\d\d% a year/);
    assert.match(net, /to its producer and .* to the Koinos Fund/);
    assert.match(net, /below the target/);
    assert.equal(await page.locator('#producers tr').count(), 3);
    assert.match(await page.textContent('#check'), /^Checked: 600 of 600/);
    assert.ok(calls.every((m) => !/submit|sign/.test(m)));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('KOIN to burn, own node and pool', async () => {
    const { page, errors } = await open();
    await page.waitForSelector('#producers tr', { state: 'attached' });
    await page.fill('#burn', '10000');
    await page.click('#calc button[type=submit]');
    const mine = await page.textContent('#mine');
    assert.match(mine, /About [\d.,]+ KOIN a day at first\.Over a year: about [\d.,]+ KOIN if you never burn again, or [\d.,]+ KOIN/);
    assert.match(mine, /blocks a day|a block about every/);
    assert.match(mine, /lowers your most Mana by 10,000 Mana/);
    // What matters before burning is in sight, not in "How this is worked out" (Carl's rule, 2026-12-22).
    const inSight = () => page.$$eval('#mine > p', (ps) => ps.map((p) => p.textContent).join(' '));
    assert.match(await inSight(), /\(called VHP\) that makes no blocks never turns back/);
    assert.match(await inSight(), /lowers your most Mana by 10,000 Mana/);
    assert.match(await inSight(), /a computer running all the time/);
    assert.doesNotMatch(mine, /null|undefined/);
    const own = mine.match(/about ([\d.,]+) KOIN if you never/)[1];
    await page.click('#more-choices > summary');
    await page.selectOption('#how', 'pool');
    await page.fill('#fee', '10');
    await page.click('#calc button[type=submit]');
    const pooled = await page.textContent('#mine');
    assert.match(await inSight(), /after the pool's 10.00% fee/);
    assert.doesNotMatch(pooled, /null|undefined/);
    assert.ok(Number(pooled.match(/about ([\d.,]+) KOIN if you never/)[1].replace(/,/g, '')) < Number(own.replace(/,/g, '')));
    await page.fill('#fee', '150');
    await page.click('#calc button[type=submit]');
    assert.match(await page.textContent('#status'), /at most 100%/);
    assert.deepEqual(errors, []);
    // A quick amount fills the box and works it out at once.
    await page.fill('#fee', '0');
    await page.click('[data-burn="100000"]');
    assert.equal(await page.inputValue('#burn'), '100000');
    await page.waitForFunction(() => /100,000 Mana/.test(document.querySelector('#mine').textContent));
    await page.close();
  });

  await t.test('an address: uses its VHP, links the Mana calculator, catches typos', async () => {
    const { page, errors } = await open();
    await page.waitForSelector('#producers tr', { state: 'attached' });
    await page.click('#more-choices > summary');
    await page.fill('#who', PRODUCERS[2]);
    await page.click('#calc button[type=submit]');
    await page.waitForSelector('#mine p');
    assert.match(await page.textContent('#mine'), /1,000,000 VHP you hold/);
    assert.equal(await page.getAttribute('#mana-link', 'href'), `../mana-calculator/?address=${PRODUCERS[2]}`);
    await page.fill('#who', `${PRODUCERS[2].slice(0, -1)}z`);
    await page.click('#calc button[type=submit]');
    assert.match(await page.textContent('#status'), /typo/);
    await page.fill('#who', '');
    await page.fill('#burn', '');
    await page.click('#calc button[type=submit]');
    assert.match(await page.textContent('#status'), /Type how much KOIN/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('pressed while the chain is still being read, with only an address: the answer still comes', async () => {
    const { page } = await open();
    await page.waitForSelector('#mine .answer-big');
    let go;
    const wait = new Promise((r) => { go = r; });
    for (const node of NODES) await page.route(`${node}/**`, async (route) => { await wait; return route.fallback(); });
    await page.evaluate(() => { document.getElementById('burn').value = ''; document.getElementById('mine').replaceChildren(); });
    await page.click('#network-fold > summary');
    await page.click('#refresh');
    await page.evaluate((a) => { document.getElementById('who').value = a; }, PRODUCERS[2]);
    go();
    await page.waitForSelector('#mine .answer-big');
    assert.equal(await page.textContent('#status'), '');
    await page.close();
  });

  await t.test('pressed with nothing typed while the chain is read: says what to type; two asks at once give one answer', async () => {
    const { page } = await open();
    await page.waitForSelector('#mine .answer-big');
    const slow = (ms) => async (route) => { await new Promise((r) => { setTimeout(r, ms); }); return route.fallback(); };
    for (const node of NODES) await page.route(`${node}/**`, slow(150));
    await page.reload(); // the first read, slowly
    await page.fill('#burn', '');
    await page.click('#calc button[type=submit]');
    assert.match(await page.textContent('#status'), /^Still reading the chain/);
    await page.waitForFunction(() => /^Type how much KOIN/.test(document.getElementById('status').textContent));
    await page.fill('#burn', '10000');
    await page.click('#more-choices > summary');
    await page.fill('#who', PRODUCERS[2]);
    await page.click('#calc button[type=submit]');
    await page.click('#calc button[type=submit]');
    await page.waitForSelector('#mine .answer-big');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#mine .answer-big').count(), 1);
    await page.close();
  });

  await t.test('first node down: the second answers', async () => {
    const { page } = await open({ firstDown: true });
    await page.waitForSelector('#producers tr', { state: 'attached' });
    assert.match(await page.textContent('#check'), /^Checked/);
    await page.close();
  });

  await t.test('blocks that pay something else: a plain warning', async () => {
    const { page } = await open({ state: { ...DEFAULT_STATE, producerMint: 5n } });
    await page.waitForSelector('#producers tr', { state: 'attached' });
    assert.match(await page.textContent('#check'), /^Warning: 0 of 600/);
    await page.close();
  });

  await t.test('no node answers: says so', async () => {
    const { page } = await open({ state: { ...DEFAULT_STATE, chainId: 'not-mainnet' } });
    await page.waitForSelector('#status.bad');
    assert.match(await page.textContent('#status'), /Could not read the chain/);
    await page.close();
  });

  await t.test('no internet: one plain line by the button, an example, and Read the chain again brings the answer', async () => {
    const { page } = await open();
    await page.waitForSelector('#mine .answer-big');
    assert.ok(await page.isHidden('#example') && await page.isHidden('#again'));
    for (const node of NODES) await page.route(`${node}/**`, (route) => route.abort('internetdisconnected'));
    await page.click('#network-fold > summary');
    await page.click('#refresh');
    await page.waitForSelector('#status.bad');
    assert.equal(await page.textContent('#status'), OFFLINE);
    assert.equal(await page.textContent('#mine'), '', 'no old answer beside the error');
    assert.match(await page.textContent('#example'), /^\s*Example, not today's numbers/);
    await page.click('#calc button[type=submit]');
    assert.equal(await page.textContent('#status'), OFFLINE);
    for (const node of NODES) await page.unroute(`${node}/**`);
    await page.unroute('**/*');
    await page.route('**/*', (route) => {
      if (route.request().url().startsWith('http://127.0.0.1')) return route.continue();
      const call = JSON.parse(route.request().postData());
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: call.id, result: answer(DEFAULT_STATE, call.method, call.params) }, (k, v) => (typeof v === 'bigint' ? String(v) : v)) });
    });
    await page.click('#again');
    await page.waitForSelector('#mine .answer-big');
    assert.equal(await page.textContent('#status'), '');
    assert.ok(await page.isHidden('#example') && await page.isHidden('#again'));
    await page.close();
  });
});
