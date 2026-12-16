// Event alert recipes on a real local chain in Docker, then the page in a real browser.
// Never touches mainnet: the page's one mainnet read is answered by the local chain, and GitHub is
// a stand-in. Not part of "npm test". Run it with:  npm run test:event-recipes  (needs Docker).
// The test itself moves test tokens on the local chain (test keys made at run time); the recipes
// under test only read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { readContractState } from '../../upgrade-transparency/src/upgrades.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { parseSettings, runRecipe } from '../src/recipes.js';
import { main } from '../src/run.js';
import { fakeGitHub, randomAddress } from '../test/fakes.js';

const PROJECT = 'koinos-tools-event-recipes-test';
const RPC_PORT = 8380;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('event recipes on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'event-recipes-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const node = chain.rpcUrl;
  const TKN = info.testToken.address;

  const watched = await chain.newAccount({ koin: '20', token: '3' }); // receives 3 TKN by mint
  const me = watched.getAddress();
  const sender = await chain.newAccount({ koin: '20', token: '50' });
  const tokenAs = (signer) => new Contract({ id: TKN, abi: utils.tokenAbi, provider: chain.provider, signer });
  const { transaction } = await tokenAs(sender).functions.transfer({ from: sender.getAddress(), to: me, value: '1200000000' }); // 12 TKN
  await transaction.wait('byBlock', 60_000);
  const settings = (raw) => parseSettings({ node, address: me, ...raw });
  const until = async (fn) => {
    for (let i = 0; ; i += 1) {
      const r = await fn();
      if (r || i > 30) return r;
      await new Promise((res) => setTimeout(res, 1000));
    }
  };

  await t.test('activity and transfers see the real transfers', async () => {
    const r = await until(async () => {
      const x = await runRecipe(await settings({ recipe: 'transfers', token: TKN, direction: 'in' }));
      return x.findings.length === 2 ? x : null;
    });
    assert.ok(r, 'two incoming TKN transfers (the mint and the transfer)');
    assert.deepEqual(r.findings.map((f) => f.title), [`Received 12 ${info.testToken.symbol}`, `Received 3 ${info.testToken.symbol}`]);
    assert.match(r.findings[0].lines[0], new RegExp(sender.getAddress()));
    assert.equal((await runRecipe(await settings({ recipe: 'transfers', token: TKN, 'min-amount': '5' }))).findings.length, 1);
    assert.equal((await runRecipe(await settings({ recipe: 'transfers', direction: 'out' }))).findings.length, 0);
    const act = await runRecipe(await settings({ recipe: 'activity' }));
    assert.ok(act.findings.length >= 2);
  });

  await t.test('approvals (item 75): a real approval the wallet gave is found, one it received is not', async () => {
    const spender = sender.getAddress();
    const { transaction: a1 } = await tokenAs(watched).functions.approve({ owner: me, spender, value: '18446744073709551615' }, { rcLimit: '20000000' });
    await a1.wait('byBlock', 60_000);
    const other = await chain.newAccount({ koin: '20', token: '1' }); // its own Mana: no back-to-back wait
    const { transaction: a2 } = await tokenAs(other).functions.approve({ owner: other.getAddress(), spender: me, value: '5' }, { rcLimit: '20000000' });
    await a2.wait('byBlock', 60_000);
    const r = await until(async () => {
      const x = await runRecipe(await settings({ recipe: 'approvals' }));
      return x.findings.length ? x : null;
    });
    assert.ok(r, 'the approval shows');
    assert.equal(r.findings.length, 1);
    assert.match(r.findings[0].lines[0], new RegExp(`Spender ${spender} may now move all of your ${info.testToken.symbol} \\(no limit\\)`));
    assert.equal((await runRecipe(await settings({ recipe: 'approvals', token: info.koin.address }))).findings.length, 0);
  });

  await t.test('balance, Mana, code and producer conditions', async () => {
    assert.equal((await runRecipe(await settings({ recipe: 'balance-below', token: TKN, below: '15' }))).findings.length, 0);
    assert.equal((await runRecipe(await settings({ recipe: 'balance-below', token: TKN, below: '15.01' }))).findings[0].key, 'low');
    assert.equal((await runRecipe(await settings({ recipe: 'mana-below', below: '1' }))).findings.length, 0);
    assert.equal((await runRecipe(await settings({ recipe: 'mana-below', below: '100000' }))).findings[0].key, 'low');
    const state = await readContractState(node, TKN);
    const code = (sha) => parseSettings({ node, recipe: 'code-changed', address: TKN, 'code-sha256': sha });
    assert.equal((await runRecipe(await code(state.codeSha256))).findings.length, 0);
    assert.equal((await runRecipe(await code('0'.repeat(64)))).findings[0].key, `code:${state.codeSha256}`);
    // The kit's one producer makes every block; a random address makes none.
    await chain.advanceBlocks(5);
    const head = await chain.provider.getHeadInfo();
    const block = await chain.provider.getBlock(Number(head.head_topology.height));
    const producer = block.block.header.signer;
    assert.equal((await runRecipe(await parseSettings({ node, recipe: 'producer-quiet', address: producer, hours: '1' }))).findings.length, 0);
    assert.equal((await runRecipe(await parseSettings({ node, recipe: 'producer-quiet', address: randomAddress(), hours: '1' }))).findings[0].key, 'quiet');
  });

  await t.test('the action reports each transfer once in an issue', async () => {
    const gh = fakeGitHub();
    const fetchFn = (url, init) => (String(url).startsWith('https://api.github.com') ? gh.fetchFn(url, init) : fetch(url, init));
    const env = { GITHUB_TOKEN: 'run-token', GITHUB_REPOSITORY: 'me/alerts' };
    const raw = { recipe: 'transfers', address: me, node, name: 'Test wallet' };
    await main({ raw, env, fetchFn, log: (l) => t.diagnostic(l) });
    assert.equal(gh.issues.length, 1);
    assert.match(gh.issues[0].body, /Received 12 /);
    await main({ raw, env, fetchFn, log: () => {} });
    assert.equal(gh.issues[0].commentList.length, 0);
    // A new transfer: one comment with just that one. (The kit's Mana rule: wait 61 blocks
    // before the same account sends again.)
    await chain.advanceBlocks(61);
    const { transaction: tx2 } = await tokenAs(sender).functions.transfer({ from: sender.getAddress(), to: me, value: '100000000' });
    await tx2.wait('byBlock', 60_000);
    await until(async () => {
      await main({ raw, env, fetchFn, log: () => {} });
      return gh.issues[0].commentList.length === 1;
    });
    assert.equal(gh.issues[0].commentList.length, 1);
    assert.match(gh.issues[0].commentList[0].body, /Received 1 /);
    assert.doesNotMatch(gh.issues[0].commentList[0].body, /Received 12 /);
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
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    await page.route('https://api.koinos.io/**', async (route) => {
      const res = await fetch(node, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
      return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/event-recipes/`);
    await page.waitForFunction(() => document.querySelectorAll('#recipe option').length === 7);
    // The alerts are paused (2026-12-10: no timers in anyone's GitHub account): the page says so and keeps the form
    // hidden. The form is tested as it is, shown by hand, for the day a new way to get alerts comes.
    assert.match(await page.textContent('main'), /Not available right now/);
    assert.equal(await page.isVisible('#recipe'), false, 'the paused form stays hidden');
    await page.evaluate(() => { document.getElementById('paused-recipes').hidden = false; });

    // Transfers in: only the fields that recipe uses are shown.
    await page.selectOption('#recipe', 'transfers');
    assert.equal(await page.isVisible('#direction'), true);
    assert.equal(await page.isVisible('#below'), false);
    await page.fill('#address', me);
    await page.selectOption('#direction', 'in');
    await page.selectOption('#token', 'other');
    await page.fill('#token-other', TKN);
    await page.fill('#min-amount', '5');
    await page.fill('#name', 'My "wallet" @you');
    await page.click('#form button[type="submit"]');
    await page.waitForSelector('#result:not([hidden])');
    const yml = await page.textContent('#workflow');
    assert.match(yml, /uses: bawcejawn\/Koinos-Tools\/tools\/event-recipes@[0-9a-f]{40}\n/);
    assert.match(yml, new RegExp(`token: '${TKN}'`));
    assert.match(yml, /direction: 'in'/);
    assert.match(yml, /name: 'My wallet you'/);
    await page.click('#result button.copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), yml);

    // Code changed: "Read it now" fills in the fingerprint the chain reports.
    await page.selectOption('#recipe', 'code-changed');
    assert.equal(await page.isHidden('#result'), true);
    await page.fill('#address', TKN);
    await page.click('#read-sha');
    const state = await readContractState(node, TKN);
    await page.waitForFunction((sha) => document.querySelector('#code-sha256').value === sha, state.codeSha256);
    await page.click('#form button[type="submit"]');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#workflow'), new RegExp(`code-sha256: '${state.codeSha256}'`));

    // A link from the allowance checker picks the approvals recipe and the address (item 75).
    await page.goto(`http://127.0.0.1:${server.address().port}/event-recipes/?recipe=approvals&address=${me}`);
    await page.waitForFunction(() => document.querySelector('#recipe').value === 'approvals');
    assert.equal(await page.isVisible('#recipe'), false, 'the paused form stays hidden');
    await page.evaluate(() => { document.getElementById('paused-recipes').hidden = false; });
    assert.equal(await page.inputValue('#address'), me);
    assert.equal(await page.isHidden('[data-input="token"]'), false);
    await page.click('#form button[type="submit"]');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#workflow'), /recipe: 'approvals'/);

    // Mistakes are explained in plain words, and no file is shown.
    await page.selectOption('#recipe', 'balance-below');
    await page.fill('#address', '1notanaddress');
    await page.click('#form button[type="submit"]');
    assert.match(await page.textContent('#status'), /Please check: address/);
    assert.equal(await page.isHidden('#result'), true);

    assert.deepEqual(problems, []);
  });
});
