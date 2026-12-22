// The token list's chain reader on a real local chain in Docker, then the web page in a real browser.
// Never touches mainnet: in the browser test, the page's calls to the mainnet node are answered by
// the local chain instead. Not part of "npm test". Run it with:  npm run test:token-list  (needs Docker)
// Read only: nothing here signs or sends a transaction.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { STANDARD, checkToken, readChainId, readTokenInfo, validateList } from '../src/token-list.js';
import { recheck } from '../src/recheck.js';
import { readOnlyRpc, scan } from '../src/chain-scan.js';

const PROJECT = 'koinos-tools-token-list-test';
const RPC_PORT = 8320;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const SRC = [{ name: 'Local test chain', url: 'https://github.com/bawcejawn/Koinos-Tools' }];

test('token list on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'token-list-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const { koin, testToken } = info;

  // A list for the local chain: KOIN and the kit's test token, both verified.
  const localList = () => ({
    name: 'Local test list',
    standard: STANDARD,
    version: { major: 1, minor: 0, patch: 0 },
    updated: '2026-12-05',
    network: 'local',
    chainId: info.chainId,
    tokens: [
      { address: koin.address, symbol: koin.symbol, name: koin.name, decimals: koin.decimals, sources: SRC, checked: '2026-12-05' },
      { address: testToken.address, symbol: testToken.symbol, name: testToken.name, decimals: testToken.decimals, sources: SRC, checked: '2026-12-05' },
    ],
    lookalikes: [],
  });

  await t.test('reads symbol, name and decimals exactly as koilib does', async () => {
    assert.equal(await readChainId(url), info.chainId);
    for (const token of [koin, testToken]) {
      const read = await readTokenInfo(url, token.address);
      assert.deepEqual(read, { symbol: token.symbol, name: token.name, decimals: token.decimals });
    }
  });

  await t.test('a contract that is not a token is an error, not a blank token', async () => {
    const someone = await chain.newAccount({ koin: '1' });
    await assert.rejects(readTokenInfo(url, someone.getAddress()));
  });

  await t.test('recheck() passes on a correct list and catches wrong decimals and symbols', async () => {
    const quiet = () => {};
    const list = localList();
    assert.deepEqual(validateList(list), []);
    const good = await recheck({ list, nodes: [url], log: quiet });
    assert.equal(good.ok, true, good.problems.join('\n'));
    const wrong = localList();
    wrong.tokens[1].decimals = testToken.decimals + 1;
    wrong.tokens[0].symbol = 'NOTKOIN';
    const bad = await recheck({ list: wrong, nodes: [url], log: quiet });
    assert.equal(bad.problems.length, 2, bad.problems.join('\n'));
    // A list for another chain is never checked against this one.
    await assert.rejects(recheck({ list: { ...localList(), chainId: 'other-chain' }, nodes: [url], log: quiet }), /no node/);
  });

  await t.test('checkToken() flags a token that copies a verified name', async () => {
    // The list says the real test token lives elsewhere: the kit's test token is then a copy.
    const list = localList();
    list.tokens[1].address = koin.address.slice(0, -1) + (koin.address.endsWith('a') ? 'b' : 'a');
    const read = await readTokenInfo(url, testToken.address);
    const result = checkToken(list, { address: testToken.address, symbol: read.symbol });
    assert.equal(result.status, 'lookalike');
  });

  await t.test('the whole-chain scan finds the kit\'s contracts, read only', async () => {
    const out = mkdtempSync(join(tmpdir(), 'contract-scan-'));
    try {
      const methods = new Set();
      const guarded = readOnlyRpc(url);
      const call = (method, params) => { methods.add(method); return guarded(method, params); };
      const { index } = await scan({ out, call, expectChainId: info.chainId, batch: 50, parallel: 2, log: (m) => t.diagnostic(m) });
      const byAddress = new Map(index.contracts.map((c) => [c.address, c]));
      // The kit uploads its test token in a block; KOIN may come with the chain's genesis instead.
      for (const token of [testToken, koin]) {
        const found = byAddress.get(token.address);
        if (token === koin && !found) { t.diagnostic('KOIN was not uploaded in a block on this chain'); continue; }
        assert.ok(found, `${token.symbol} not found by the scan`);
        assert.deepEqual(found.token, { symbol: token.symbol, name: token.name, decimals: token.decimals });
        assert.match(found.codeSha256, /^[0-9a-f]{64}$/);
      }
      assert.ok([...methods].every((m) => !/submit|mempool/.test(m)), [...methods].join(','));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  await t.test('the web page, in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'localhost', 'api.koinos.io'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // The page's mainnet node is answered by the local chain: nothing reaches mainnet.
    await page.route('https://api.koinos.io/**', async (route) => {
      const body = route.request().postData();
      nodeCalls.push(JSON.parse(body).method);
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      await route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/token-list/`);
    // The real shipped list loads and shows every token, with a Copy button each.
    const { tokens, lookalikes } = (await (await fetch(`${base}/token-list/mainnet.json`)).json());
    const tier = (name) => tokens.filter((t) => (t.tier ?? 'verified') === name).length;
    await page.waitForSelector('#tokens li:nth-child(2)');
    assert.equal(await page.locator('#tokens li.token-card').count(), tier('verified'));
    assert.equal(await page.locator('#tokens-known tr').count(), tier('known-code'));
    assert.equal(await page.locator('#tokens-unreviewed tr').count(), tier('unreviewed'));
    assert.equal(await page.locator('#lookalikes tr').count(), lookalikes.length);
    assert.equal(await page.locator('#tokens [data-copy-text]').count(), tier('verified'));
    // An unverified token is answered in amber, never as "Real".
    const unreviewed = tokens.find((t) => t.tier === 'unreviewed');
    await page.fill('#query', unreviewed.address);
    await page.click('#check');
    await page.waitForSelector('#answer .answer.unsure');
    assert.doesNotMatch(await page.textContent('#answer'), /Real/);
    assert.match(await page.textContent('#answer'), /not reviewed/);

    // Demo buttons.
    await page.click('[data-demo="KOIN"]');
    await page.waitForSelector('#answer .answer.good');
    assert.match(await page.textContent('#answer'), /Real KOIN/);
    await page.click('#demos button:nth-of-type(2)');
    await page.waitForSelector('#answer .answer.danger');
    assert.match(await page.textContent('#answer'), /not plain text/);
    await page.click('#demos button:nth-of-type(3)');
    await page.waitForSelector('#answer .answer.danger');
    assert.match(await page.textContent('#answer'), /known look-alike/);
    assert.match(await page.textContent('#answer'), /Real vUSDT/);

    // The answer ends with a next step: the real token's report card, and a swap where A Few Pools lists it.
    assert.match(await page.getAttribute('#answer .next-actions a', 'href'), /^https:\/\/afewpools\.com\/swap\.html\?from=KOIN&to=vUSDT/);

    // The long list opens on a tap.
    assert.equal(await page.locator('#tokens li:visible').count(), 8);
    await page.click('#show-all');
    assert.equal(await page.locator('#tokens li:visible').count(), tier('verified'));

    // Copy puts the exact address on the clipboard.
    await page.click('#answer [data-copy-text]');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh');

    // Same name, different token (item 63): one chip per shared name; a chip answers with every address.
    const same = await (await fetch(`${base}/token-list/same-names.json`)).json();
    await page.waitForSelector('#same-names:not([hidden])');
    assert.equal(await page.locator('#same-grid .same-chip').count(), same.names.length);
    await page.click('#same-grid .same-chip[data-name="BTC"]');
    await page.waitForFunction(() => /call themselves BTC/.test(document.querySelector('#answer')?.textContent ?? ''));
    assert.match(await page.textContent('#answer'), /4 tokens on Koinos call themselves BTC\. None of them is on our verified list\. BTC is also the name of Bitcoin/);
    assert.equal(await page.locator('#answer .same-list a').count(), 4);
    assert.ok(nodeCalls.every((m) => m !== 'chain.submit_transaction'));
    // A token in the link is checked right away (the wallet scanner sends people here with ?q=).
    const linked = await page.context().newPage();
    await linked.goto(`${base}/token-list/?q=19WrWze3XAoMa3Mwqys4rJMP6emZX2wfpH`);
    await linked.waitForSelector('#answer .answer.danger');
    assert.match(await linked.textContent('#answer'), /known look-alike/);
    await linked.close();
    // A damaged same-names file is left out; the page still works.
    await page.route('**/token-list/same-names.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...same, names: [{ look: '<b>', tokens: [], count: 0 }] }) }));
    await page.reload();
    await page.waitForSelector('#tokens li:nth-child(2)');
    assert.equal(await page.isHidden('#same-names'), true);
    await page.unroute('**/token-list/same-names.json');

    // An address that is on no list: the page reads its symbol from the (local) chain.
    await page.fill('#query', testToken.address);
    await page.click('#check');
    await page.waitForFunction(() => /calls itself/.test(document.querySelector('#answer')?.textContent ?? ''));
    assert.match(await page.textContent('#answer'), new RegExp(`calls itself “${testToken.symbol}”`));
    assert.ok(nodeCalls.includes('chain.read_contract'));

    // Same address, but the list says a token with that symbol lives elsewhere: a look-alike.
    const fake = JSON.parse(JSON.stringify(await (await fetch(`${base}/token-list/mainnet.json`)).json()));
    fake.tokens.push({ address: koin.address, symbol: testToken.symbol, name: 'The real one', decimals: 8, sources: SRC, checked: '2026-12-05' });
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(fake) }));
    await page.reload();
    await page.waitForSelector('#tokens li:nth-child(2)');
    await page.fill('#query', testToken.address);
    await page.press('#query', 'Enter');
    await page.waitForSelector('#answer .answer.danger');
    assert.match(await page.textContent('#answer'), new RegExp(`NOT the real ${testToken.symbol}`));

    // Text from the list is never run as HTML.
    const evil = JSON.parse(JSON.stringify(fake));
    evil.tokens[0].name = '<img src=x onerror="window.pwned=1">';
    evil.tokens[0].note = '<b>bold</b>';
    await page.unroute('**/token-list/mainnet.json');
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(evil) }));
    await page.reload();
    await page.waitForSelector('#tokens li:nth-child(2)');
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await page.locator('#tokens img, #tokens b').count(), 0);
    assert.match(await page.textContent('#tokens'), /<img src=x/);

    // A token on the checked scam reports is a red answer, whatever the list says about it.
    const bad = fake.tokens[0].address;
    await page.route('**/report-scam/reports.json', (route) => route.fulfill({ json: { standard: 'koinos-scam-reports/1', reports: [{ kind: 'token', target: bad, reason: 'rug-pull', issue: 9, reported: null }] } }));
    await page.reload();
    await page.waitForSelector('#tokens li:nth-child(2)');
    await page.fill('#query', bad);
    await page.press('#query', 'Enter');
    await page.waitForSelector('#answer .answer.danger');
    assert.match(await page.textContent('#answer'), /Reported as a scam: a rug pull.*#9/);

    // A broken list is reported, not shown.
    await page.unroute('**/token-list/mainnet.json');
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...evil, standard: 'nope' }) }));
    await page.reload();
    await page.waitForFunction(() => /has a problem/.test(document.querySelector('#tokens')?.textContent ?? ''));

    assert.deepEqual(problems, []);
  });
});
