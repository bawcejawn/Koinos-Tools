// Address book and address check on a real local chain in Docker, then its web page in a real
// browser: check addresses, save them, reload (the book stays), refresh the watch list, save the
// book to a file and load it back. Never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:address-book  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.
// The address book itself only reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { checkAddress, emptyBook, makeKnowledge, saveEntry } from '../src/address-book.js';

const PROJECT = 'koinos-tools-address-book-test';
const RPC_PORT = 8410;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));

test('address book on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'address-book-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const TKN = info.testToken.address;
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  const A = alice.getAddress();
  const NOBODY = addr('address-book-e2e-nobody');
  const tokenList = {
    ...read('site/token-list/mainnet.json'), network: 'local', chainId: info.chainId, codeTemplates: [], lookalikes: [],
    tokens: [{ address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, sources: [{ name: 'Local chain kit', url: 'https://github.com/bawcejawn/Koinos-Tools' }], checked: '2026-12-05' }],
  };
  const knowledge = makeKnowledge({ chainId: info.chainId, files: { tokenList } });

  await t.test('a used wallet in the book is fine; an unused address is amber; the token is known', async () => {
    const book = await saveEntry(emptyBook(), { address: A, label: 'Alice' });
    let r;
    for (let i = 0; i < 30; i += 1) { // account_history indexes a block a moment after the chain accepts it
      r = await checkAddress(A, { url, chainId: info.chainId, book, knowledge });
      if (r.facts.age?.entries > 0) break;
      await new Promise((res) => setTimeout(res, 1000));
    }
    // A wallet made minutes ago is "brand new" (item 73): the only amber note.
    assert.equal(r.verdict.level, 'warning', JSON.stringify(r.findings));
    assert.deepEqual(r.findings.filter((f) => f.level === 'warning' || f.level === 'danger').map((f) => f.text.replace(/ago .*/, 'ago')), ['First seen on Koinos less than a day ago']);
    assert.ok(r.facts.age.first > Date.now() - 3600_000 && r.facts.age.last >= r.facts.age.first, JSON.stringify(r.facts.age));
    assert.ok(r.findings.some((f) => f.level === 'info' && f.text.startsWith('Saved in your address book on this browser as "Alice".')));
    assert.ok(r.findings.some((f) => /plain wallet/.test(f.text)));

    const n = await checkAddress(NOBODY, { url, chainId: info.chainId, knowledge });
    assert.equal(n.verdict.level, 'warning');
    assert.ok(n.findings.some((f) => /Nobody has ever used this address/.test(f.text)));

    const tk = await checkAddress(TKN, { url, chainId: info.chainId, knowledge });
    assert.ok(tk.findings.some((f) => /token contract \(verified\)/.test(f.text)), JSON.stringify(tk.findings));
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
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const problems = [];
    const calls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (r.method() === 'POST') calls.push(JSON.parse(r.postData() ?? '{}').method);
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
    });
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(tokenList) }));
    const useNode = async () => {
      await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
      await page.fill('#custom-url', url);
    };
    const check = async () => {
      await page.click('#check');
      await page.waitForFunction(() => /Checked:|Could not|must/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    };

    // An address in the link is checked by itself, on its own page (reads only).
    const linked = await page.context().newPage();
    await linked.route('http://127.0.0.1:8280/**', (route) => route.continue({ url: route.request().url().replace('http://127.0.0.1:8280', url.replace(/\/$/, '')) }));
    await linked.goto(`${base}/address-book/?address=${A}&network=local`);
    await linked.waitForFunction(() => /Checked:/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await linked.textContent('#findings'), /plain wallet/);
    await linked.close();
    await page.goto(`${base}/address-book/`);
    assert.equal(calls.length, 0, 'nothing is read on a plain visit');
    await page.fill('#target', A);
    assert.match(await page.textContent('#entries'), /No addresses saved yet/);

    await useNode();
    await check();
    assert.match(await page.textContent('#verdict'), /.+/);
    assert.match(await page.textContent('#findings'), /plain wallet/);
    assert.match(await page.textContent('#deal-list'), /Wallet age\s*less than a day \(since \d{4}-\d\d-\d\d\)\s*Last active\s*\d{4}-\d\d-\d\d\s*Scam reports\s*none on our checked list/);
    assert.equal(await page.inputValue('#entry-address'), A, 'the checked address is ready to save');

    assert.equal(await page.isVisible('#entry-label'), false, 'one job at a time');
    await page.click('#keep');
    await page.fill('#entry-label', 'Alice <b>x</b>');
    await page.check('#entry-watch');
    await page.click('#save');
    assert.match(await page.textContent('#book-status'), /Saved "Alice <b>x<\/b>"/);
    assert.equal(await page.locator('#entries b').count(), 0, 'names are shown as text');

    assert.equal(await page.textContent('#book-count'), '1 saved');
    await page.click('#jobs [data-pane="check"]');
    await page.fill('#target', NOBODY);
    await check();
    assert.match(await page.textContent('#findings'), /Nobody has ever used this address/);

    // The book stays after a reload; the watch list shows Alice's latest activity.
    await page.reload();
    assert.match(await page.textContent('#entries'), new RegExp(`Alice <b>x</b>[\\s\\S]*${A}`));
    await useNode();
    await page.click('#jobs [data-pane="book"]');
    await page.click('#refresh');
    await page.waitForFunction(() => /Watch list read:|Could not/.test(document.querySelector('#book-status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#book-status'), /Watch list read:/);
    assert.match(await page.textContent('#entries'), /Received/);
    assert.equal(await page.getAttribute('#entries a:has-text("History")', 'href'), `${base}/wallet-history/?address=${A}`);

    // Save the book to a file, remove the entry, load the file back.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    const file = join(runDir, 'book.json');
    await download.saveAs(file);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.standard, 'koinos-address-book/1');
    assert.deepEqual(saved.entries.map((e) => e.address), [A]);
    await page.click('#entries button:has-text("Remove")');
    assert.match(await page.textContent('#entries'), /No addresses saved yet/);
    await page.click('#book-status button:has-text("Undo")');
    await page.waitForFunction(() => /is back/.test(document.querySelector('#book-status').textContent));
    assert.match(await page.textContent('#entries'), /Alice/, 'a slip is undone');
    await page.click('#entries button:has-text("Remove")');
    await page.setInputFiles('#import', file);
    await page.waitForFunction(() => /Added 1 address/.test(document.querySelector('#book-status')?.textContent ?? ''));
    assert.match(await page.textContent('#entries'), /Alice/);

    const reads = new Set([...SCANNER_READS, 'chain.get_chain_id', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id', 'chain.read_contract', 'chain.invoke_system_call']);
    for (const m of calls) assert.ok(reads.has(m), `not a read: ${m}`);
    assert.deepEqual(problems.filter((p) => !/Failed to load resource/.test(p)), []);
  });
});
