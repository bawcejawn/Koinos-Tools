// Token holders on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: every call the page makes to a mainnet node is answered by the local chain.
// Not part of "npm test". Run it with:  npm run test:token-holders  (needs Docker).
// The test itself mints and moves test tokens on the local chain (test keys made at run time);
// the tool under test only reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { entriesRead, isComplete, newProgress, readMore, readToken, summarize, validateFile } from '../src/holders.js';
import { run } from '../src/cli.js';

const PROJECT = 'koinos-tools-token-holders-test';
const RPC_PORT = 8370;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const HOLDERS = 24;

test('token holders on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'token-holders-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const TKN = info.testToken.address;
  const KOIN_CONTRACT = info.koin.address;

  // Many holders: test tokens minted to fresh random accounts (and to a contract), 8 per transaction.
  const accounts = Array.from({ length: HOLDERS }, () => Signer.fromSeed(utils.toHexString(crypto.getRandomValues(new Uint8Array(32)))).getAddress());
  const targets = [...accounts, KOIN_CONTRACT];
  for (let i = 0; i < targets.length; i += 8) {
    const ops = [];
    for (const [j, to] of targets.slice(i, i + 8).entries()) {
      const value = String(BigInt(i + j + 1) * 100_000_000n);
      ops.push((await chain.token.functions.mint({ to, value }, { onlyOperation: true })).operation);
    }
    await chain.send(ops, [chain.token.signer, chain.genesis]);
  }
  // A holder who sends everything away (drops out) and one who receives (grows).
  const alice = await chain.newAccount({ koin: '10', token: '7' });
  const bob = accounts[0];
  const tokenAs = (signer) => new Contract({ id: TKN, abi: utils.tokenAbi, provider: chain.provider, signer });
  const { transaction } = await tokenAs(alice).functions.transfer({ from: alice.getAddress(), to: bob, value: '700000000' });
  await transaction.wait('byBlock', 60_000);

  // account_history indexes a block a moment after the chain accepts it: wait until it has everything.
  const expected = async () => {
    const out = {};
    for (const a of [...targets, alice.getAddress()]) {
      const b = await chain.balanceOf(chain.token, a);
      if (b > 0n) out[a] = b.toString();
    }
    return out;
  };
  const want = await expected();
  assert.equal(want[alice.getAddress()], undefined);
  assert.equal(want[bob], String(100_000_000n + 700_000_000n));

  let full;
  await t.test('reads every holder with exact balances, and the supply adds up', async () => {
    const tokenInfo = await readToken(url, TKN);
    assert.equal(tokenInfo.symbol, info.testToken.symbol);
    for (let tries = 0; ; tries += 1) {
      const p = newProgress(TKN, info.chainId);
      await readMore(url, p);
      full = summarize(p, tokenInfo);
      if (Object.keys(want).every((a) => p.balances[a] === want[a]) || tries > 20) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal(full.complete, true);
    for (const [a, b] of Object.entries(want)) assert.equal(full.holders.find((h) => h.address === a)?.balance, b, a);
    assert.ok(!full.holders.some((h) => h.address === alice.getAddress()), 'an emptied account is not a holder');
    // Every token minted is held by someone found: the whole supply is accounted for.
    assert.equal(full.heldTotal, full.totalSupply);
    assert.equal(full.heldShare, 1);
  });

  await t.test('a part at a time gives the same answer', async () => {
    const p = newProgress(TKN, info.chainId);
    await readMore(url, p, { maxEntries: 5 });
    assert.equal(isComplete(p), false);
    assert.ok(entriesRead(p) >= 5);
    const saved = JSON.parse(JSON.stringify(p));
    await readMore(url, saved);
    const s = summarize(saved, await readToken(url, TKN));
    assert.equal(s.complete, true);
    assert.deepEqual(s.holders, full.holders);
  });

  await t.test('the command line writes a valid file', async () => {
    const out = mkdtempSync(join(tmpdir(), 'token-holders-cli-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const r = await run({ token: TKN, node: url, out, log: (l) => t.diagnostic(l) });
    const file = JSON.parse(readFileSync(r.outFile, 'utf8'));
    assert.deepEqual(validateFile(file), []);
    assert.equal(file.chainId, info.chainId);
    assert.equal(file.holderCount, full.holderCount);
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
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // api.koinos.io is answered by the local chain.
    await page.route('https://api.koinos.io/**', async (route) => {
      const body = route.request().postData();
      nodeCalls.push(JSON.parse(body).method);
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    const base = `http://127.0.0.1:${server.address().port}`;

    // A link with ?token= reads by itself, from the default public node.
    await page.goto(`${base}/token-holders/?token=${TKN}`);
    await page.waitForSelector('#results:not([hidden])');
    await page.waitForFunction(() => /Done/.test(document.querySelector('#status')?.textContent ?? ''));
    const rows = page.locator('#holders tr[data-address]');
    assert.equal(await rows.count(), full.holderCount);
    if (full.holderCount > 10) {
      assert.equal(await page.locator('#holders tr[data-address]:visible').count(), 10, 'the ten largest first');
      await page.click('#all-holders');
    }
    assert.equal(await page.locator('#holders tr[data-address]:visible').count(), full.holderCount);
    assert.equal(await page.getAttribute('#holders tr:first-child', 'data-address'), full.holders[0].address);
    assert.match(await page.textContent('#coverage'), /whole history was read/);
    assert.match(await page.textContent('#stats'), new RegExp(`${full.holderCount}`));
    // Who holds the supply, as one bar of four parts that add up to the whole.
    await page.waitForSelector('#share-bar:not([hidden]) .sb-track');
    assert.equal(await page.locator('#share-bar .sb-seg').count(), 4);
    assert.match(await page.getAttribute('#share-bar .sb-track', 'aria-label'), /^Largest holder .*Everyone else /);
    // The KOIN contract holds some: it is marked as a contract; a person's account is not.
    await page.waitForSelector(`tr[data-address="${KOIN_CONTRACT}"] .tag`);
    assert.equal(await page.locator(`tr[data-address="${bob}"] .tag`).count(), 0);
    // Upgrade pass: where a wallet ranks among the holders.
    await page.fill('#mine', full.holders[1].address);
    await page.click('#find-me');
    assert.match(await page.textContent('#mine-status'), new RegExp(`^Number 2 of ${full.holderCount} holders: `));
    await page.fill('#mine', '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ');
    await page.click('#find-me');
    assert.match(await page.textContent('#mine-status'), /holds no /);
    assert.ok(nodeCalls.every((m) => ['chain.get_chain_id', 'chain.read_contract', 'account_history.get_account_history', 'chain.invoke_system_call', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id'].includes(m)), nodeCalls.join());
    // Not mainnet, so no verified-list verdict is shown.
    assert.equal((await page.textContent('#check')).trim(), '');

    // Save as file: a valid holders file.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert.deepEqual(validateFile(saved), []);
    assert.equal(saved.holderCount, full.holderCount);

    // A bad address is refused in plain words.
    await page.fill('#token', '1notanaddress');
    await page.click('#read');
    assert.match(await page.textContent('#status'), /does not look right/);
    // A plain wallet (not a token) is refused too.
    await page.fill('#token', bob);
    await page.click('#read');
    await page.waitForFunction(() => /Could not read this token/.test(document.querySelector('#status')?.textContent ?? ''));

    // A link that names another node fills the form but does not read until you press the button.
    nodeCalls.length = 0;
    await page.goto(`${base}/token-holders/?token=${TKN}&node=${encodeURIComponent(url)}`);
    await page.waitForFunction(() => /press Read holders/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(await page.inputValue('#own-node'), url);
    assert.equal(await page.isHidden('#results'), true);
    await page.click('#read');
    await page.waitForFunction(() => /Done/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(await rows.count(), full.holderCount);
    assert.deepEqual(nodeCalls, [], 'read from your own node, not the public one');

    // An http:// node that is not on this computer is refused.
    await page.fill('#own-node', 'http://example.com');
    await page.click('#read');
    assert.match(await page.textContent('#status'), /https/);

    assert.deepEqual(problems, []);
  });
});
