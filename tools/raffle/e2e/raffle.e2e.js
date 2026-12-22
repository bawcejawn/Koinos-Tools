// The raffle with real blocks of a local chain in Docker: lock, wait for the deciding blocks to be final,
// draw, on the command line and in the page in a real browser. Read only: nothing is ever sent by the tool.
// Not part of "npm test". Run it with:  npm run test:raffle  (needs Docker and Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { draw, hashEntries, startHeight } from '../src/draw.js';
import { readDecidingBlocks, readHead } from '../src/chain.js';
import { run } from '../src/cli.js';

const PROJECT = 'koinos-tools-raffle-test';
const RPC_PORT = 8510;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ENTRIES = Array.from({ length: 40 }, (_, i) => `entrant-${String(i + 1).padStart(2, '0')}`);

test('raffle on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'raffle-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const nodeUrl = chain.rpcUrl;
  const listFile = join(runDir, 'entries.txt');
  writeFileSync(listFile, `${[...ENTRIES].reverse().join('\r\n')}\r\n\r\n`);
  const { hashHex } = await hashEntries(ENTRIES);

  // Makes blocks until `height` is irreversible.
  const finalUpTo = async (height) => {
    for (let i = 0; i < 100; i += 1) {
      const head = await readHead(nodeUrl);
      if (head.irreversible >= height) return head;
      await chain.advanceBlocks(Math.min(50, height - head.irreversible + 1));
    }
    throw new Error('the chain did not make blocks final');
  };

  let start;
  await t.test('command line: lock gives the fingerprint and a start block 200 blocks ahead', async () => {
    const before = await readHead(nodeUrl);
    t.diagnostic(`head ${before.height}, irreversible ${before.irreversible}`);
    const text = await run(['lock', '--list', listFile, '--winners', '3', '--node', nodeUrl]);
    assert.match(text, new RegExp(`Entries: ${ENTRIES.length}`));
    assert.match(text, new RegExp(hashHex));
    start = Number(text.match(/from height (\d+)/)[1]);
    const after = await readHead(nodeUrl);
    assert.ok(start >= startHeight(before.height) && start <= startHeight(after.height));
    assert.match(text, /Winners: 3, plus 2 alternates/);
  });

  await t.test('command line: the draw waits until the deciding blocks are final, then picks', async () => {
    assert.match(await run(['draw', '--list', listFile, '--start', String(start), '--hash', hashHex, '--winners', '3', '--node', nodeUrl]), /Not yet/);
    await finalUpTo(start + 4);
    const text = await run(['draw', '--list', listFile, '--start', String(start), '--hash', hashHex, '--winners', '3', '--node', nodeUrl]);
    // read the blocks independently, through the node's own block store, and draw again
    const head = await readHead(nodeUrl);
    const raw = await chain.provider.call('block_store.get_blocks_by_height', { head_block_id: head.id, ancestor_start_height: String(start), num_blocks: 5, return_block: false, return_receipt: false });
    const ids = raw.block_items.map((b) => b.block_id);
    assert.deepEqual(raw.block_items.map((b) => Number(b.block_height)), [0, 1, 2, 3, 4].map((i) => start + i));
    const r = await draw({ ids: ENTRIES, blockIds: ids, publishedHash: hashHex, winners: 3 });
    assert.equal(r.picks.length, 5);
    assert.equal(new Set(r.picks).size, 5);
    for (const [i, w] of r.winners.entries()) assert.match(text, new RegExp(`Winner ${i + 1}: ${w}\\n`));
    for (const [i, a] of r.alternates.entries()) assert.match(text, new RegExp(`Alternate ${i + 1}: ${a}`));
    for (const id of ids) assert.match(text, new RegExp(id));
    // the same result however often it is drawn, and blocks that are now old don't change
    const again = await readDecidingBlocks(nodeUrl, start);
    assert.deepEqual(again.blocks.map((b) => b.id), ids);
    // a different list is refused
    writeFileSync(join(runDir, 'other.txt'), `${ENTRIES.slice(1).join('\n')}\nsomeone-else\n`);
    await assert.rejects(run(['draw', '--list', join(runDir, 'other.txt'), '--start', String(start), '--hash', hashHex, '--node', nodeUrl]), /does not match/);
  });

  await t.test('the web page: lock, wait, draw by itself; then a checker gets the same result from the link', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('Playwright is not installed');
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
    const open = async (url) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      // nothing on the internet: the page must only talk to the local chain
      await page.route('**/*', (route) => (route.request().url().startsWith('http://127.0.0.1') ? route.continue() : route.abort('internetdisconnected')));
      const u = new URL(url); // the list rides after "#", so steps=all goes in the query
      u.searchParams.set('steps', 'all');
      await page.goto(u.href);
      return { page, errors };
    };
    const waitFor = (page, id, re, timeout = 120_000) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout });

    // AB-045: a node named in a link is never picked by itself; the host picks "Another node" for this test chain
    const host = await open(`${base}/raffle/?rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await host.page.inputValue('#network'), 'mainnet');
    await host.page.selectOption('#network', 'custom');
    assert.equal(await host.page.inputValue('#custom-url'), nodeUrl);
    // the sample draw: made-up names, blocks that are already final, and it says it proves nothing
    await host.page.click('#sample-draw');
    await host.page.waitForSelector('#sample-box:visible', { timeout: 60_000 });
    assert.equal(await host.page.locator('#sample-picks tr').count(), 4, '2 winners and 2 alternates');
    assert.match(await host.page.textContent('#sample-box'), /Example, not a real draw/);
    for (const id of ['entries', 'hash', 'start']) assert.equal(await host.page.inputValue(`#${id}`), '', `the sample never fills ${id}`);
    assert.equal(await host.page.inputValue('#winners'), '1');
    assert.equal(await host.page.isVisible('#result-box'), false, 'no result to post by mistake');
    assert.match(await host.page.textContent('#where'), /not the official Koinos mainnet/);
    await host.page.fill('#entries', ENTRIES.join('\n'));
    await waitFor(host.page, 'entries-status', /40 entries/);
    await host.page.fill('#winners', '2');
    // A free giveaway needs its plain rules first; the sample fills them and ticks "Entry is free".
    await host.page.click('#lock');
    await waitFor(host.page, 'lock-status', /Entry is free/);
    await host.page.click('#sample-rules');
    await waitFor(host.page, 'rules-status', /Rules ready/);
    await host.page.click('#lock');
    await waitFor(host.page, 'lock-status', /Locked: 40 entries/);
    const announce = await host.page.textContent('#announce');
    assert.match(announce, new RegExp(hashHex));
    assert.match(announce, /Official rules \(plain words\)/);
    assert.match(announce, /Entry is free/);
    const pageStart = Number(announce.match(/from height (\d+)/)[1]);
    const link = announce.match(/Check it yourself: (\S+)/)[1];
    assert.equal(await host.page.inputValue('#hash'), hashHex);
    assert.equal(await host.page.inputValue('#start'), String(pageStart));
    // the list file the host downloads is the sorted list
    const [download] = await Promise.all([host.page.waitForEvent('download'), host.page.click('#download')]);
    const listPath = join(runDir, 'downloaded.txt');
    await download.saveAs(listPath);
    assert.equal((await hashEntries(ENTRIES)).canonical, (await import('node:fs')).readFileSync(listPath, 'utf8'));

    await host.page.click('#draw');
    await waitFor(host.page, 'draw-status', /Waiting for the deciding blocks/);
    await finalUpTo(pageStart + 4);
    await waitFor(host.page, 'draw-status', /Done: picked from 40 entries/, 60_000); // checks again by itself
    const blocks = await readDecidingBlocks(nodeUrl, pageStart);
    const want = await draw({ ids: ENTRIES, blockIds: blocks.blocks.map((b) => b.id), winners: 2 });
    const rows = await host.page.$$eval('#picks tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    assert.deepEqual(rows, [['Winner 1', want.winners[0]], ['Winner 2', want.winners[1]], ['Alternate 1', want.alternates[0]], ['Alternate 2', want.alternates[1]]]);
    assert.match(await host.page.textContent('#result'), new RegExp(`Seed: ${want.seedHex}`));
    assert.deepEqual(host.errors, []);

    // someone checking opens the link, loads the posted list file and draws: the same result
    const checker = await open(link);
    assert.equal(await checker.page.inputValue('#network'), 'mainnet', 'the link\'s node is not picked by itself');
    assert.match(await checker.page.textContent('#draw-status'), /This link names its own node .* could send made-up blocks/);
    await checker.page.selectOption('#network', 'custom');
    assert.equal(await checker.page.inputValue('#hash'), hashHex);
    assert.equal(await checker.page.inputValue('#winners'), '2');
    // item 157: the link carries the list (after "#"), so the checker needs no file
    assert.match(link, /#list=[A-Za-z0-9_-]+$/);
    assert.match(await host.page.textContent('#link-note'), /The link has the list inside/);
    await waitFor(checker.page, 'entries-status', /40 entries/);
    await checker.page.click('#draw');
    await waitFor(checker.page, 'draw-status', /Done/);
    assert.deepEqual(await checker.page.$$eval('#picks tr', (trs) => trs.map((tr) => tr.children[1].textContent)), want.picks);
    // a damaged list in a link says so in plain words
    const damaged = await open(link.replace(/#list=.*$/, '#list=AAAA'));
    await waitFor(damaged.page, 'draw-status', /The list in this link is damaged/);
    await damaged.page.close();
    await checker.page.setInputFiles('#entries-file', listPath);
    await waitFor(checker.page, 'entries-status', /40 entries/);
    await checker.page.click('#draw');
    await waitFor(checker.page, 'draw-status', /Done/);
    assert.deepEqual(await checker.page.$$eval('#picks tr', (trs) => trs.map((tr) => tr.children[1].textContent)), want.picks);
    // a node that says it is mainnet, but is not the official one, is refused before any block is read
    await checker.page.route('http://127.0.0.1:9/**', (route) => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' } }) }));
    await checker.page.fill('#custom-url', 'http://127.0.0.1:9/lying');
    await checker.page.click('#draw');
    await waitFor(checker.page, 'draw-status', /says it is Koinos mainnet, but it is not the official node/);
    await checker.page.unroute('http://127.0.0.1:9/**');
    await checker.page.fill('#custom-url', nodeUrl);
    // a list with one entry swapped is caught, and shows no winners
    await checker.page.fill('#entries', [...ENTRIES.slice(0, -1), 'sneaky-friend'].join('\n'));
    await checker.page.click('#draw');
    await waitFor(checker.page, 'draw-status', /does not match the fingerprint/);
    assert.equal(await checker.page.isHidden('#result-box'), true);
    assert.deepEqual(checker.errors, []);
  });
});
