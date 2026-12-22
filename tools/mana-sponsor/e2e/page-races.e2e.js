// The Mana Station page when answers come late: another station, wallet, network or job is picked while a price is on
// its way, or a new read finds a warning. No chain: the page's own code runs in a real browser (Chromium), and only
// the reads and the final send are stand-ins that can be slowed down.
// Not part of "npm test". Run it with:  npm run test:mana-sponsor-page  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { OFFLINE } from '../../../site/assets/errors.js';
import { MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';
import { KNOWN_STATIONS } from '../src/sponsor.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const A = KNOWN_STATIONS.mainnet[0].address;
const B = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const OWNER = '15zQzktjXHPRstPYB9dqs6jUuCUCVvMGB9';
const OTHER = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const TOKEN = '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9';

// Stand-ins, served in place of the page's modules; everything they don't name is the real module's (?real).
// window.slow[<what>] = milliseconds it takes; window.set = what the stations look like.
const SPONSOR = `export * from './sponsor.js?real';
import * as R from './sponsor.js?real';
const M = 100000000n;
const late = (what) => new Promise((r) => setTimeout(r, window.slow[what] ?? 0));
export async function readStation(_, a) {
  const warn = window.set.warn;
  await late('read ' + a);
  const s = window.set[a] ?? {};
  return { exists: true, isStation: true, proven: true, knownTemplate: R.TEMPLATE, allowanceWarning: warn ? R.ALLOWANCE_UNCHECKED : '',
    info: R.normalizeInfo({ template: R.TEMPLATE, owner: '${OWNER}', offered_owner: s.offered, paused: Boolean(s.paused), free_day: String(Math.floor(Date.now() / 864e5)), free_used: s.freeGone ? String(100n * M) : '0', rules: { max_rc: String(5n * M), free_day_cap: String(100n * M), gift_day_cap: String(100n * M), sell_cap: String(500n * M) } }),
    prices: [R.normalizePrice({ token: '${TOKEN}', ...Object.fromEntries(Object.entries(R.DEFAULT_PRICES).map(([k, v]) => [k, String(v)])), active: true })] };
}
export async function readOpen(_, a) {
  const s = window.set[a] ?? {};
  return R.normalizeOpen(s.open ? { rules: { on: true, wallet_day: String(60n * M), pool_day: String(100n * M), targets: [{ contract: '${TOKEN}', entry_point: 0 }] },
    counters: { day: Math.floor(Date.now() / 864e5), used_day: s.usedUp ? String(100n * M) : '0' } } : {});
}
export const readPairs = async () => [];
export const readTicket = async () => null;
export const readOpenWallet = async () => R.normalizeOpenWallet({ wallet: 'x', blocked: Boolean(window.set.blocked) });
export async function readSender(_, a, w) { await late('sender'); return window.set.plan ? R.normalizePlan({ sender: w, ...window.set.plan }) : null; }
export async function listSenders(_, a) { await late('list ' + a); return a === '${A}' ? [R.normalizePlan({ sender: '${OTHER}', mana_per_day: String(5n * M) })] : []; }
const quote = async (price) => { await late('quote'); if (window.set.refuse) throw new Error('The station did not answer.'); return { ok: true, price, until: Date.now() + 864e5, terms: '' }; };
export const quotePlan = () => quote(20000000n);
export const quoteBigUpload = () => quote(30000000n);
export async function buildOwnerOperation(...args) { await late('build'); return R.buildOwnerOperation(...args); }
export async function sendStationOperations(o) { await late('send'); window.sent.push({ by: o.signer.getAddress(), station: o.station }); if (window.set.sendFails) throw Object.assign(new Error(window.set.sendFails.words), window.set.sendFails); return { transactionId: '0x12' }; }
`;
const LOCK = `export * from './lock.js?real';
export async function readToken(provider) {
  await new Promise((r) => setTimeout(r, window.slow.token ?? 0));
  return { symbol: 'TOK', name: 'Tok', decimals: JSON.stringify(provider.rpcNodes ?? provider).includes('127.0.0.1') ? 2 : 8 };
}`;
const UPGRADE = `export * from './upgrade.js?real';
export async function readUpgrade({ contract }) { await new Promise((r) => setTimeout(r, window.slow['upgrade ' + contract] ?? 0)); return { contract, upgrader: '${OWNER}' }; }
export const describeUpgrade = (u) => ({ level: 'info', text: 'Upgrades of ' + u.contract });
export async function sendUpgradeAction(o) { window.upgraded.push(o.contract + ' ' + o.network); return { blockNumber: 1 }; }`;
const WALLET = `export * from './wallet.js?real';
export const walletReady = () => true;
export const kondorAccounts = async () => [{ address: '${OWNER}', name: 'one' }, { address: '${OTHER}', name: 'two' }];
export const walletSigner = (a) => ({ getAddress: () => a });`;
const STANDINS = [['/mana-sponsor/src/sponsor.js', SPONSOR], ['/token-lock/src/lock.js', LOCK], ['/kit/src/upgrade.js', UPGRADE], ['/assets/wallet.js', WALLET]];
const NODE = {
  'chain.get_account_rc': { rc: String(500 * 1e8) },
  'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
  'chain.get_head_info': { head_block_time: String(Date.now()), head_topology: { height: '1' } },
};

// What the person does, and what they (or the page) change while the answer is on its way.
const fill = (page, values) => page.evaluate((v) => { for (const id in v) document.getElementById(id).value = v[id]; }, values);
const press = (page, id) => page.evaluate((x) => document.getElementById(x).click(), id);
const ASKS = {
  plan: async (page) => { await fill(page, { 'plan-mana': '10', 'plan-token': TOKEN }); await press(page, 'plan-quote'); },
  'big upload': async (page) => { await fill(page, { 'big-mana': '500', 'big-token': TOKEN }); await press(page, 'big-quote'); },
  gift: async (page) => { await fill(page, { 'g-address': OTHER, 'g-mana': '5', 'g-count': '2' }); await press(page, 'g-save'); },
  price: async (page) => { await fill(page, { 'p-token': B, 'p-1d': '1', 'p-7d': '2', 'p-30d': '3' }); await press(page, 'p-save'); },
  'accept the station': (page) => press(page, 'o-accept'),
  pause: (page) => press(page, 'pause'),
};
const openB = async (page) => { await fill(page, { station: B }); await press(page, 'look'); };
const CHANGES = {
  station: openB,
  wallet: (page) => page.selectOption('#wallet', OTHER),
  network: (page) => page.evaluate(() => { const n = document.getElementById('network'); n.value = 'local'; n.dispatchEvent(new Event('change', { bubbles: true })); }),
  job: (page) => page.click('.path-tile[data-path=new]'),
  connect: (page) => page.click('#connect'),
};

test('Mana Station page: late answers', { timeout: 10 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/`;

  async function open({ set = {}, slow = {}, query = '', wallet = OWNER } = {}) {
    const page = await browser.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript((x) => Object.assign(window, { sent: [], upgraded: [], ...x }), { set, slow });
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (!url.startsWith(base)) {
        const ask = JSON.parse(route.request().postData() || '{}');
        if (!NODE[ask.method]) return route.abort();
        return route.fulfill({ json: { jsonrpc: '2.0', id: ask.id, result: NODE[ask.method] }, headers: { 'access-control-allow-origin': '*' } });
      }
      const js = (body) => route.fulfill({ body, contentType: 'text/javascript' });
      const standin = STANDINS.find(([path]) => url.endsWith(path));
      return standin ? js(standin[1]) : route.continue();
    });
    await page.goto(`${base}mana-sponsor/${query}`);
    await ready(page);
    await page.click('#connect');
    await page.waitForFunction(() => document.getElementById('wallet').value);
    await page.selectOption('#wallet', wallet);
    await ready(page);
    return page;
  }
  const ready = async (page) => {
    await page.waitForTimeout(150);
    await page.waitForFunction(() => /Station read/.test(document.getElementById('look-status').textContent));
  };
  const box = (page) => page.evaluate(() => ({
    shown: !document.getElementById('review-box').hidden, canSign: !document.getElementById('sign').disabled, words: document.getElementById('review-lines').textContent,
  }));
  const slowAll = { quote: 500, build: 500, sender: 500, token: 500 };

  for (const [name, ask] of Object.entries(ASKS)) {
    await t.test(`${name}: the answer fills the box, but not after another station, wallet, network or job, or a new connect`, async () => {
      const set = { [A]: { offered: OWNER } };
      const plain = await open({ set });
      await ask(plain);
      await plain.waitForFunction(() => !document.getElementById('sign').disabled);
      await plain.evaluate(() => { window.slow.send = 300; });
      await press(plain, 'sign');
      await plain.evaluate(() => { document.getElementById('sign').disabled = false; });
      await press(plain, 'sign');
      await plain.waitForFunction(() => window.sent.length > 0);
      await plain.waitForTimeout(500);
      assert.deepEqual(await plain.evaluate(() => window.sent), [{ by: OWNER, station: A }], 'pressing Sign twice sends once');
      assert.deepEqual(plain.errors, []);
      await plain.close();
      for (const [what, change] of Object.entries(CHANGES)) {
        const page = await open({ set });
        await page.evaluate((s) => Object.assign(window.slow, s), slowAll);
        await ask(page);
        await page.waitForTimeout(60);
        await change(page);
        await page.waitForTimeout(1500);
        const b = await box(page);
        assert.deepEqual([b.shown, b.canSign], [false, false], `${name}, then another ${what}: ${b.words}`);
        assert.deepEqual(page.errors, []);
        await page.close();
      }
    });
  }

  await t.test('sent but not confirmed, or refused by the block: the box goes, so the same purchase is never signed twice; a refusal before sending keeps it', async () => {
    for (const [fails, gone] of [[{ unconfirmed: true, words: 'It was sent, but the result is not confirmed.' }, true], [{ revertedInBlock: true, words: 'The block refused it.' }, true], [{ words: 'You said no in the wallet.' }, false]]) {
      const page = await open({ set: { sendFails: fails } });
      await ASKS.plan(page);
      await page.waitForFunction(() => !document.getElementById('sign').disabled);
      await press(page, 'sign');
      await page.waitForFunction((w) => document.getElementById('status').textContent.includes(w), fails.words);
      assert.deepEqual((({ shown, canSign }) => [shown, canSign])(await box(page)), [!gone, !gone], fails.words);
      await press(page, 'sign');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => window.sent.length), gone ? 1 : 2, fails.words);
      await page.close();
    }
  });

  await t.test('a slow read of the last station never fills the page of the one picked after it', async () => {
    const page = await open({ query: `?station=${B}` });
    await page.evaluate((a) => { window.slow[`read ${a}`] = 700; }, A);
    await fill(page, { station: A });
    await press(page, 'look');
    await page.waitForTimeout(60);
    await openB(page);
    await ready(page);
    await page.waitForTimeout(900);
    assert.match(await page.textContent('#station-name'), new RegExp(B.slice(-4)));
    await ASKS.plan(page);
    await page.waitForFunction(() => !document.getElementById('sign').disabled);
    await press(page, 'sign');
    await page.waitForFunction(() => window.sent.length > 0);
    assert.deepEqual(await page.evaluate(() => window.sent), [{ by: OWNER, station: B }]);
    await page.close();
  });

  await t.test('a late error says nothing after another station was opened', async () => {
    const page = await open({ set: { refuse: true } });
    await page.evaluate(() => { window.slow.quote = 500; });
    await ASKS.plan(page);
    await openB(page);
    await page.waitForTimeout(900);
    assert.equal(await page.textContent('#buy-status'), '');
    await page.close();
  });

  await t.test('a read that could not check the permissions: the notice shows, no offer, and a price asked before it can not be signed', async () => {
    for (const early of [true, false]) { // the price comes after the new read, or before it
      const page = await open({ set: { [A]: { open: true } } });
      await page.evaluate((e) => { window.slow.quote = e ? 0 : 700; }, early);
      await ASKS.plan(page);
      if (early) await page.waitForFunction(() => !document.getElementById('sign').disabled);
      await page.evaluate(() => { window.set.warn = true; });
      await press(page, 'look');
      await page.waitForFunction(() => !document.getElementById('station-notices').hidden);
      await page.waitForTimeout(900);
      assert.match(await page.textContent('#station-notices'), /Don't buy a plan/);
      assert.ok(await page.isVisible('#station-notices'));
      assert.deepEqual((({ shown, canSign }) => [shown, canSign])(await box(page)), [false, false]);
      await page.evaluate(() => { document.getElementById('sign').disabled = false; document.getElementById('sign').click(); });
      assert.deepEqual(await page.evaluate(() => window.sent), []);
      assert.equal(await page.textContent('#offer'), '', 'nothing is offered at such a station');
      await page.close();
    }
  });

  await t.test('no node answers: one plain line, no form that cannot work, and Try again opens it', async () => {
    const page = await open();
    const down = (route) => route.abort('internetdisconnected');
    await page.route(/api\.koinos/, down);
    await openB(page);
    await page.waitForFunction((words) => document.getElementById('look-status').textContent === words, OFFLINE);
    assert.match(await page.textContent('#station-empty'), /did not open/);
    assert.doesNotMatch(await page.textContent('#station-empty'), /Pick a station/);
    const formOff = () => page.evaluate(() => document.getElementById('order').hidden); // its own switch, whichever job is open
    assert.ok(await formOff() && await page.isVisible('#open-again'));
    await page.unroute(/api\.koinos/, down);
    await page.click('#open-again');
    await ready(page);
    assert.equal(await formOff(), false);
    assert.ok(await page.isHidden('#station-empty'));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test('free play is never "Yes" under a line that says no', async () => {
    for (const [set, words] of [
      [{ [A]: { open: true, paused: true } }, /paused/], [{ blocked: true, [A]: { open: true } }, /stopped free Mana/], [{ [A]: { open: true, usedUp: true } }, /used up/],
    ]) {
      const page = await open({ set, wallet: OTHER });
      assert.match(await page.textContent('#offer'), words);
      assert.match(await page.textContent('#ways > :first-child'), words);
      assert.doesNotMatch(await page.textContent('#ways > :first-child'), /Any wallet gets/);
      await page.close();
    }
    const own = await open({ set: { plan: { mana_per_day: String(5e8), until: '0' }, [A]: { open: true, paused: true } }, wallet: OTHER });
    assert.match(await own.textContent('#ways'), /Not while this station is paused/);
    await own.evaluate((a) => { window.set[a] = { open: true }; }, A);
    await press(own, 'look');
    await ready(own);
    assert.match(await own.textContent('#offer'), /^Your wallet has 5 Mana a day here/);
    assert.match(await own.textContent('#ways > :first-child'), /its own Mana here, 5 Mana a day/);
    await own.evaluate((a) => { window.set[a] = { open: true, freeGone: true }; }, A);
    await press(own, 'look');
    await ready(own);
    assert.match(await own.textContent('#offer'), /nothing is left for your wallet right now/);
    await own.close();
    const page = await open({ set: { [A]: { open: true } }, wallet: OTHER });
    assert.match(await page.textContent('#ways > :first-child'), /Any wallet gets 60 Mana a day free/);
    await page.close();
  });

  await t.test('another network: the same token address is read again, so a price keeps its real decimals', async () => {
    const page = await open({ query: `?network=local&station=${A}` });
    await ASKS.plan(page);
    await page.waitForFunction(() => !document.getElementById('sign').disabled);
    assert.match((await box(page)).words, /200,?000 TOK/, 'two decimals there');
    await page.evaluate(() => { const n = document.getElementById('network'); n.value = 'mainnet'; n.dispatchEvent(new Event('change', { bubbles: true })); });
    await ready(page);
    await ASKS.plan(page);
    await page.waitForFunction(() => !document.getElementById('sign').disabled);
    assert.match((await box(page)).words, /\b0\.2 TOK/);
    await page.close();
  });

  await t.test('while another station loads, nothing of the last one stays; its late wallet list is dropped', async () => {
    const page = await open();
    await page.waitForFunction(() => /\(1\)/.test(document.getElementById('senders-title').textContent));
    await fill(page, { 'plan-mana': '10' });
    await page.evaluate(({ a, b }) => { document.getElementById('plan-mana').dispatchEvent(new Event('input')); window.slow[`read ${b}`] = 700; window.slow[`list ${a}`] = 1200; }, { a: A, b: B });
    await page.waitForFunction(() => /TOK/.test(document.getElementById('plan-total').textContent));
    await press(page, 'look');
    await page.waitForTimeout(150);
    await openB(page);
    await page.waitForTimeout(200);
    assert.equal(await page.textContent('#plan-total'), '-');
    assert.ok(await page.isHidden('#owner-tools'));
    assert.equal(await page.textContent('#senders'), '');
    assert.doesNotMatch(await page.textContent('#app-prompt'), new RegExp(A));
    await page.waitForTimeout(1600);
    assert.match(await page.textContent('#senders-title'), /\(0\)/);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test('the Upgrades box is about the open station, never an address that is only typed; a late read is dropped', async () => {
    const page = await open();
    await page.waitForFunction((a) => document.getElementById('upgrade-panel').textContent.includes(`Upgrades of ${a}`), A);
    await fill(page, { station: B });
    await page.evaluate(() => {
      const panel = document.getElementById('upgrade-panel');
      panel.querySelector('input[placeholder="type SEAL"]').value = 'SEAL';
      panel.querySelector('[data-upgrade-action=seal]').click();
    });
    await page.waitForFunction(() => window.upgraded.length > 0);
    assert.deepEqual(await page.evaluate(() => window.upgraded), [`${A} mainnet`]);
    // Another station and network picked while the build file loads: the action stays with the station it was pressed for.
    await fill(page, { station: A });
    await press(page, 'look');
    await page.waitForTimeout(300);
    await page.route('**/mana-sponsor.wasm', async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.continue(); });
    await page.evaluate(() => { window.upgraded = []; document.querySelector('[data-upgrade-action=announce]').click(); });
    await page.waitForTimeout(100);
    await CHANGES.network(page);
    await page.waitForFunction(() => window.upgraded.length > 0);
    assert.deepEqual(await page.evaluate(() => window.upgraded), [`${A} mainnet`]);
    await page.evaluate(() => { const n = document.getElementById('network'); n.value = 'mainnet'; n.dispatchEvent(new Event('change', { bubbles: true })); });
    await ready(page);
    await page.evaluate(() => { document.querySelector('#upgrade-panel input[placeholder="type SEAL"]').value = 'SEAL'; });
    await openB(page);
    await page.waitForFunction((b) => document.getElementById('upgrade-panel').textContent.includes(`Upgrades of ${b}`), B);
    assert.equal(await page.inputValue('#upgrade-panel input[placeholder="type SEAL"]'), '', 'SEAL typed for one station never counts for the next');
    assert.doesNotMatch(await page.textContent('#upgrade-panel'), /Done/);
    await page.evaluate((a) => { window.slow[`upgrade ${a}`] = 900; }, A);
    await fill(page, { station: A });
    await press(page, 'look');
    await page.waitForTimeout(150);
    await openB(page);
    await page.waitForTimeout(1300);
    assert.match(await page.textContent('#upgrade-panel'), new RegExp(`Upgrades of ${B}`));
    await page.close();
  });
});
