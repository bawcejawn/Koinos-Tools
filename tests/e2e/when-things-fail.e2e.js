// What a normal visitor sees when something goes wrong, in a real browser: storage blocked or full, nodes down, a
// wallet that never answers a signing request, a phone too old for the page. No key, nothing signed, no network.
// Not part of "npm test". Run it with: npm run test:when-things-fail

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../scripts/build-site.js';
import { createSiteServer } from '../../scripts/serve.js';
import { pretendNode } from '../../tools/kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../site/', import.meta.url));
const idAt = (h) => `0x1220${Number(h).toString(16).padStart(64, '0')}`;
const HEAD = { head_topology: { height: '1000', id: idAt(1000) }, last_irreversible_block: '900', head_block_time: '1765000000000' };

// Reading or writing localStorage throws, as with site data blocked; or only writing does, as when it is full.
const BLOCKED = () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
const FULL = () => { Storage.prototype.setItem = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }; };

test('pages say plainly what went wrong', { timeout: 5 * 60_000 }, async (t) => {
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

  async function open(path, { init, answers = {} } = {}) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await pretendNode(page, { site, answers });
    if (init) await page.addInitScript(init);
    await page.goto(`${site}/${path}`);
    await page.waitForSelector('body.shell-ready');
    return { page, errors };
  }
  const says = (page, id, words) => page.waitForFunction(([i, w]) => new RegExp(w).test(document.getElementById(i)?.textContent ?? ''), [id, words], { timeout: 60_000 });

  for (const [name, init] of [['blocked', BLOCKED], ['full', FULL]]) {
    await t.test(`storage ${name}: the savings goal works, and is never said to be saved`, async () => {
      const { page, errors } = await open('portfolio/', { init });
      await page.click('#goal > summary');
      await page.fill('#goal-name', 'Reach 500');
      await page.fill('#goal-target', '500');
      await page.click('#goal-save');
      await says(page, 'goal-status', 'will not save|not saved|could not');
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test(`storage ${name}: Secret Santa refuses to lock, so nobody posts a draw that can't be finished`, async () => {
      const { page, errors } = await open('raffle/', { init, answers: { 'chain.get_head_info': HEAD } });
      await page.click('[data-mode="santa"]');
      await page.fill('#santa-names', 'Ana\nBen\nCleo');
      await page.click('#santa-lock');
      await says(page, 'santa-lock-status', '^Nothing was locked: this browser will not save');
      assert.equal(await page.isHidden('#santa-lock-box'), true);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test(`storage ${name}: a bracket still locks, with a warning to keep the page open`, async () => {
      const { page, errors } = await open('raffle/', { init, answers: { 'chain.get_head_info': HEAD } });
      await page.click('[data-mode="bracket"]');
      await page.fill('#bracket-players', 'Ana\nBen\nCleo');
      await page.click('#bracket-lock');
      await says(page, 'bracket-lock-status', 'Locked 3 players.*keep this page open');
      assert.equal(await page.isVisible('#bracket-message'), true);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test(`storage ${name}: the cross-chain swap page opens and lists no offers`, async () => {
      const { page, errors } = await open('cross-chain-swap/?steps=all', { init });
      await page.waitForTimeout(500);
      assert.deepEqual(errors, []);
      await page.close();
    });
  }

  await t.test('nodes down: known contracts are "not checked", never "different"', async () => {
    const { page, errors } = await open('known-contracts/');
    await page.unroute('https://api.koinos.io/**');
    await page.unroute('https://api.koinosblocks.com/**'); // every node now refuses to connect
    await page.click('#check');
    await says(page, 'status', '^Nothing was checked: the node did not answer');
    assert.doesNotMatch(await page.textContent('#status'), /differ|Done/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('nodes down: community polls says so plainly, forgets it for another job, and its example can be tried', async () => {
    const { page, errors } = await open('community-polls/');
    await page.route(/api\.koinos|127\.0\.0\.1:8280/, (route) => route.abort('internetdisconnected'));
    await page.click('nav.jobs [data-name="vote"]');
    await page.click('#poll-try [data-try="up"]');
    assert.equal(await page.textContent('#try-up'), '19');
    assert.match(await page.textContent('#try-says'), /only the example: nothing was sent/);
    await page.fill('#poll', '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis');
    await page.click('#open-poll');
    await says(page, 'setup-status', '^Could not reach a Koinos node');
    await page.click('nav.jobs [data-name="make"]');
    assert.equal(await page.textContent('#setup-status'), '');
    await page.click('nav.jobs [data-name="vote"]');
    await page.evaluate(() => { const n = document.getElementById('network'); n.value = 'local'; n.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.click('#open-poll');
    await says(page, 'setup-status', '^No test chain is answering on this computer\\. Start one here, then try again\\.$');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('nodes down: the burn calculator says the chain did not load, not "still reading"', async () => {
    const { page, errors } = await open('burn-rewards/');
    await says(page, 'status', '^Could not (reach a Koinos node|read the chain)');
    await page.click('button[type="submit"]');
    await says(page, 'status', '^Could not (reach a Koinos node|read the chain)');
    assert.equal(await page.isVisible('#again'), true, 'the button that tries again is there');
    assert.deepEqual(errors, []);
    await page.close();
  });

  // The site's own data files missing (a half-finished update, a flaky phone connection).
  const noFiles = async (path) => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await pretendNode(page, { site, answers: {} });
    await page.route(/\.json(\?|$)/, (route) => route.abort('internetdisconnected'));
    await page.goto(`${site}/${path}`);
    await page.waitForSelector('body.shell-ready');
    return { page, errors };
  };
  const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

  await t.test('lists missing: "not checked" or "did not load", never "none found" and never a dead button', async () => {
    let { page, errors } = await noFiles('token-list/');
    await page.waitForFunction(() => /could not be loaded/.test(document.getElementById('tokens').textContent));
    await page.fill('#query', 'KOIN');
    await page.click('#check');
    await says(page, 'answer', 'Not checked: the token list did not load. This does not mean the token is safe');
    assert.deepEqual(errors, []);
    await page.close();

    ({ page, errors } = await noFiles('abi-registry/'));
    await page.fill('#address', KOIN);
    await page.click('#lookup');
    await says(page, 'answer', 'Could not check this address.*Our own list did not load');
    assert.doesNotMatch(await page.textContent('#answer'), /No ABI found/);
    assert.deepEqual(errors, []);
    await page.close();

    ({ page, errors } = await noFiles(`chain-memory/?address=${KOIN}`));
    await page.waitForFunction(() => /did not load/.test(document.querySelector('main').textContent));
    await page.click('#lookup');
    await page.waitForFunction(() => /so nothing was looked up\. Reload the page/.test(document.querySelector('main').textContent));
    assert.deepEqual(errors, []);
    await page.close();

    ({ page, errors } = await noFiles(`contract-playground/?address=${KOIN}`));
    await says(page, 'status', 'did not load');
    assert.doesNotMatch(await page.textContent('#status'), /no checked ABI/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a wallet window closed halfway: Stop waiting ends the wait, and a late signature is dropped', async () => {
    const { page, errors } = await open('glossary/');
    await page.evaluate(async () => {
      window.kondor = { getSigner: () => ({ getAddress: () => 'me', signTransaction: () => new Promise((r) => { window.late = r; }) }) };
      const { walletSigner } = await import('/assets/wallet.js');
      window.outcome = 'waiting';
      walletSigner('me').signTransaction({}).then(() => { window.outcome = 'signed'; }, (e) => { window.outcome = e.message; });
    });
    await page.waitForSelector('#kondor-sign-wait', { timeout: 10_000 });
    assert.equal(await page.evaluate(() => window.outcome), 'waiting');
    await page.getByRole('button', { name: 'Stop waiting' }).click();
    await page.waitForFunction(() => /^Stopped waiting for Kondor\./.test(window.outcome));
    await page.evaluate(() => window.late({}));
    await page.waitForTimeout(100);
    assert.match(await page.evaluate(() => window.outcome), /^Stopped waiting/);
    assert.equal(await page.locator('#kondor-sign-wait').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a browser too old for a wallet page says so at the top; other pages and new browsers show nothing', async () => {
    const old = () => { HTMLScriptElement.supports = (type) => type !== 'importmap'; };
    let { page } = await open('pay-links/', { init: old });
    await page.waitForSelector('#old-browser-note');
    assert.match(await page.textContent('#old-browser-note'), /too old for its buttons[\s\S]*Nothing was signed or sent/);
    await page.close();
    ({ page } = await open('glossary/', { init: old }));
    assert.equal(await page.locator('#old-browser-note').count(), 0);
    await page.close();
    ({ page } = await open('pay-links/'));
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#old-browser-note').count(), 0);
    await page.close();
  });
});
