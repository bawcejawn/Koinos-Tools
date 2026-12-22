// Pocket Signer's page in a real browser (Chromium), against a pretend node. Keys are made at run time and
// live only in this test's memory. Every request that is not this test's own site is blocked, so nothing
// can reach mainnet. Checks: open a key, nothing signed before Sign, the box shows the send, Cancel sends
// nothing, Sign sends exactly one transaction signed by that key, Disconnect wipes it, the key is never
// written to storage, the page refuses to run in a frame, and its CSP allows only its own files.
// Run it with:  npm run test:pocket-signer  (needs Playwright's Chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Serializer, Signer, utils } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode } from '../../kit/testing/pretend-node.js';
import { exportSite } from '../src/export.js';
import { MAINNET_CHAIN_ID, KOIN_MAINNET } from '../src/pocket.js';
import { VHP_MAINNET } from '../src/send-check.js';

const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);

function uint64Message(value) {
  const bytes = [0x08];
  let v = BigInt(value);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return utils.encodeBase64(new Uint8Array(bytes));
}

function stringMessage(text) {
  const bytes = new TextEncoder().encode(text);
  return utils.encodeBase64(new Uint8Array([0x0a, bytes.length, ...bytes]));
}
const ENTRY = { balanceOf: 0x5c721497, symbol: 0xb76a7ca1, name: 0x82a3537f, decimals: 0xee80fd2f };
// A pasted token for the tests: an address made at run time, calling itself PIE with 2 decimals.
const PIE = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
// One that calls itself KOIN (a look-alike of the real KOIN).
const FAKE_KOIN = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();

test('Pocket Signer page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const out = mkdtempSync(join(tmpdir(), 'pocket-signer-site-'));
  exportSite({ out });
  const server = createSiteServer(out);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  });
  const site = `http://127.0.0.1:${server.address().port}`;

  // tokens: what each token answers, per node (`byNode[url]` overrides one node's answer: a node that disagrees).
  const TOKENS = {
    [KOIN_MAINNET]: { symbol: 'KOIN', name: 'Koin', decimals: 8, balance: 2_500_000_000n },
    [VHP_MAINNET]: { symbol: 'VHP', name: 'Virtual Hash Power', decimals: 8, balance: 700_000_000n },
    [PIE]: { symbol: 'PIE', name: 'Pie', decimals: 2, balance: 12_345n },
    [FAKE_KOIN]: { symbol: 'KOIN', name: 'Koin', decimals: 8, balance: 5_000_000_000n },
  };
  async function open({ clock = false, down = [], submitError = null, byNode = {}, block = 'landed', lose = false } = {}) { // `lose` may be a function: lose this one's answer?
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    if (clock) await page.clock.install();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
    const submitted = [];
    const requests = [];
    page.on('request', (r) => requests.push(`${r.url()} ${r.postData() ?? ''}`));
    let chainIds = [MAINNET_CHAIN_ID];
    const node = await pretendNode(page, {
      site,
      down,
      answers: {
        'chain.get_chain_id': () => ({ chain_id: chainIds.length > 1 ? chainIds.shift() : chainIds[0] }),
        'chain.get_account_rc': { rc: '300000000' },
        'chain.get_account_nonce': { nonce: 'KAA=' },
        'chain.read_contract': ({ contract_id: id, entry_point: entry }, url) => {
          const t = TOKENS[id] && { ...TOKENS[id], ...(byNode[url]?.[id] ?? {}) };
          if (!t) throw new Error('pretend node: unknown read');
          if (entry === ENTRY.balanceOf) return { result: uint64Message(t.balance) };
          if (entry === ENTRY.symbol) return { result: stringMessage(t.symbol) };
          if (entry === ENTRY.name) return { result: stringMessage(t.name) };
          if (entry === ENTRY.decimals) return { result: uint64Message(t.decimals) };
          throw new Error('pretend node: unknown read');
        },
        'chain.submit_transaction': ({ transaction }) => {
          if (submitError) throw new Error(submitError);
          submitted.push(transaction);
          if (typeof lose === 'function' ? lose(submitted.length) : lose) throw new Error('request timed out'); // it is on its way, but the answer is not
          return { receipt: { id: transaction.id, rc_used: '350000', reverted: false, events: [], logs: [] } };
        },
        'chain.get_head_info': { head_topology: { height: '100', id: '0x1220aa' } },
        // 'never': the send is not in any block. The block's own receipts: 'landed', 'reverted' (the block refused what the node's first check took), or
        // 'none' (a node that cannot show them).
        'block_store.get_blocks_by_height': () => ({ block_items: [{
          block_id: '0x1220bb',
          block_height: '100',
          block: { transactions: block === 'never' ? [] : submitted.map((x) => ({ id: x.id })) },
          ...(block === 'none' ? {} : { receipt: { transaction_receipts: submitted.map((x) => ({ id: x.id, reverted: block === 'reverted', rc_used: '350000', logs: block === 'reverted' ? ['insufficient rc'] : [] })) } }),
        }] }),
      },
    });
    await page.goto(`${site}/`);
    return { page, context, problems, submitted, node, requests, setChainIds: (ids) => { chainIds = ids; } };
  }

  const signer = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  const wif = signer.getPrivateKey('wif');
  const to = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();

  await t.test('the CSP allows only this site and the two public nodes', () => {
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io https:\/\/api\.koinosblocks\.com;/);
    assert.doesNotMatch(csp, /IMPORTMAP_HASH|unsafe-inline|https: |\*/);
    assert.match(csp, /script-src 'self' 'unsafe-eval' 'sha256-[A-Za-z0-9+/]+=*';/);
  });

  await t.test('open a key, review a send, cancel: nothing is signed or sent', async () => {
    const { page, problems, submitted, node, context } = await open();
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    assert.equal(await page.textContent('#address'), signer.getAddress());
    assert.equal(await page.inputValue('#key-input'), '', 'the key box is emptied');
    await page.waitForFunction(() => /25 KOIN/.test(document.querySelector('#balance').textContent));
    await page.fill('#to', to);
    await page.fill('#amount', '1.5');
    await page.click('#review');
    await page.waitForSelector('#check-card:not([hidden])');
    // Ticking the warning box early (even by script) cannot turn on Sign before the check is done.
    await page.evaluate(() => {
      const box = document.querySelector('#risk-ok');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    });
    assert.equal(await page.isDisabled('#sign'), true, 'Sign stays off until the check finished');
    await page.waitForFunction(() => !/Reading/.test(document.querySelector('#verdict').textContent));
    assert.equal(await page.isHidden('#risk-box'), true, 'no "Do not sign" tick for a plain KOIN send');
    const ops = await page.textContent('#check-ops');
    assert.match(ops, /1\.5/);
    assert.match(ops, new RegExp(to.slice(0, 10)));
    assert.equal(node.calls.filter((c) => c.method === 'chain.submit_transaction').length, 0, 'no dry run, nothing sent');
    await page.click('#cancel');
    assert.match(await page.textContent('#send-status'), /Nothing was signed or sent/);
    assert.equal(submitted.length, 0);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
    assert.ok(!stored.includes(wif) && !stored.includes(signer.getAddress()), 'nothing about the key or address is stored');
    assert.deepEqual(problems, []);
    await context.close();
  });

  for (const [block, words, where] of [['reverted', /node says the block refused it.*Check your balance or history.*insufficient rc/, '#send-status'], ['none', /could not show the block's result/, '#send-status']]) {
    await t.test(`a send whose block ${block === 'reverted' ? 'reverted it' : 'result the node cannot show'} is never "Sent"`, async () => {
      const { page, submitted, context } = await open({ block });
      await page.fill('#key-input', wif);
      await page.click('#open-key');
      await page.waitForSelector('#wallet-card:not([hidden])');
      await page.fill('#to', to);
      await page.fill('#amount', '1');
      await page.click('#review');
      await page.waitForSelector('#sign:not([disabled])');
      await page.click('#sign');
      await page.waitForFunction(([sel, src]) => new RegExp(src).test(document.querySelector(sel).textContent), [where, words.source], { timeout: 30_000 });
      assert.equal(submitted.length, 1, 'it was sent');
      assert.doesNotMatch(await page.textContent('#send-status'), /^Sent/);
      assert.ok(await page.isHidden('#check-card'), 'the box (and its "nothing was sent" Cancel) is gone');
      assert.match(await page.getAttribute(where, 'class'), /\bbad\b/);
      await context.close();
    });
  }

  await t.test('Sign sends one transfer, signed by this key; Disconnect wipes it', async () => {
    const { page, problems, submitted, context, requests } = await open();
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    await page.fill('#to', to);
    await page.fill('#amount', '1.5');
    await page.fill('#memo', 'lunch');
    await page.click('#review');
    await page.waitForSelector('#sign:not([disabled])');
    assert.match(await page.textContent('#check-headline'), /Note \(public forever\): lunch/);
    assert.match(await page.textContent('#check-headline'), /You send 1\.5 KOIN to /);
    assert.equal(await page.isVisible('#check-headline'), true, 'the plain sentence is in plain view');
    await page.click('#sign');
    await page.waitForFunction(() => /Sent in block 100/.test(document.querySelector('#send-status').textContent), null, { timeout: 30_000 });
    assert.equal(submitted.length, 1);
    const tx = submitted[0];
    assert.equal(tx.header.payer, signer.getAddress());
    assert.equal(tx.signatures.length, 1);
    const recovered = Signer.recoverAddress(utils.toUint8Array(tx.id.slice(6)), utils.decodeBase64url(tx.signatures[0]));
    assert.equal(recovered, signer.getAddress());
    const args = await tokenSerializer.deserialize(tx.operations[0].call_contract.args, 'token.transfer_args');
    assert.deepEqual({ to: args.to, value: String(args.value), memo: args.memo }, { to, value: '150000000', memo: 'lunch' });
    const hexKey = signer.getPrivateKey('hex');
    for (const body of [...requests, JSON.stringify(submitted)]) {
      assert.ok(!body.includes(wif) && !body.includes(hexKey), 'the key is in no request');
    }
    await page.click('#disconnect');
    await page.waitForSelector('#open-card:not([hidden])');
    assert.equal(await page.isHidden('#wallet-card'), true);
    assert.equal(await page.textContent('#address'), '');
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('a wallet proof is signed and makes a proof link; a bad key is refused without echoing it', async () => {
    const { page, problems, context } = await open();
    await page.fill('#key-input', `${wif.slice(0, 40)}`);
    await page.click('#open-key');
    const msg = await page.textContent('#open-status');
    assert.match(msg, /not a Koinos private key|damaged/);
    assert.ok(!msg.includes(wif.slice(0, 20)));
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.fill('#proof-note', 'for the test');
    await page.click('#prove');
    await page.waitForFunction(() => /wallet-proof\/\?m=/.test(document.querySelector('#proof-link').textContent));
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('make a new key, save its backup only after the private box is ticked', async () => {
    const { page, context } = await open();
    await page.click('summary:has-text("No key yet?")');
    await page.click('#new-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    assert.equal(await page.isDisabled('#save-backup'), true);
    // No backup yet (security review 2026-12-22): a warning, no Copy address, Disconnect asks twice.
    assert.equal(await page.isVisible('#backup-first'), true);
    assert.equal(await page.isDisabled('#copy-address'), true);
    for (const id of ['#fingerprint-box', '#send-card', '#proof-card']) assert.equal(await page.isHidden(id), true, `${id} waits for the backup`);
    assert.match(await page.textContent('#idle-note'), /no backup yet/);
    await page.click('#disconnect');
    assert.equal(await page.isVisible('#wallet-card'), true, 'the first Disconnect only warns');
    assert.match(await page.textContent('#backup-first'), /no backup/);
    // The locked (password) backup comes first; the plain file is folded under Advanced.
    assert.equal(await page.isVisible('#save-locked-backup'), true);
    await page.click('#backup-box details summary');
    await page.check('#backup-ok');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-backup')]);
    const path = await download.path();
    const text = readFileSync(path, 'utf8');
    assert.match(text, /Address \(safe to share\): 1/);
    assert.equal(await page.isDisabled('#save-backup'), true, 'the box unticks after saving');
    assert.equal(await page.isHidden('#backup-first'), true, 'backed up: the warning goes');
    assert.equal(await page.isEnabled('#copy-address'), true);
    assert.equal(await page.isVisible('#fingerprint-box'), true, 'then the fingerprint save shows');
    await page.click('#disconnect');
    assert.equal(await page.isHidden('#wallet-card'), true, 'backed up: one Disconnect is enough');
    await context.close();
  });

  await t.test('a node that says another network between reading and building gets nothing signed', async () => {
    const { page, submitted, context, setChainIds } = await open();
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    await page.waitForFunction(() => /KOIN/.test(document.querySelector('#balance').textContent));
    await page.waitForFunction(() => /two nodes agree/.test(document.querySelector('#token-facts').textContent));
    await page.fill('#to', to);
    await page.fill('#amount', '1');
    // The page reads "mainnet" (and picks mainnet KOIN), both nodes confirm the token on mainnet; the node then
    // builds the transaction on "another chain".
    setChainIds([MAINNET_CHAIN_ID, MAINNET_CHAIN_ID, MAINNET_CHAIN_ID, 'EiAAKqFi-puoXnuJTdn7qBGGJa8yd-dcS2P0ciODe4wupQ==']);
    await page.click('#review');
    await page.waitForFunction(() => /changed which network/.test(document.querySelector('#send-status').textContent), null, { timeout: 20_000 });
    assert.equal(await page.isHidden('#check-card'), true, 'no box to sign');
    assert.equal(submitted.length, 0);
    await context.close();
  });

  await t.test('a token only one node could read is refused (one node is never trusted alone)', async () => {
    const { page, submitted, context } = await open({ down: ['https://api.koinosblocks.com'] });
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.selectOption('#token', 'other');
    await page.fill('#token-address', to); // any address that is not on the token list
    await page.fill('#to', KOIN_MAINNET); // any valid address
    await page.fill('#amount', '1');
    await page.click('#review');
    await page.waitForFunction(() => /one of them did not answer/.test(document.querySelector('#send-status').textContent), null, { timeout: 30_000 });
    assert.equal(await page.isHidden('#check-card'), true);
    assert.equal(submitted.length, 0);
    await context.close();
  });

  const openWallet = async (opts) => {
    const o = await open(opts);
    await o.page.fill('#key-input', wif);
    await o.page.click('#open-key');
    await o.page.waitForSelector('#wallet-card:not([hidden])');
    return o;
  };
  const statusIs = (page, re, id = '#send-status') => page.waitForFunction(([sel, src]) => new RegExp(src).test(document.querySelector(sel).textContent), [id, re.source], { timeout: 30_000 });

  await t.test('Send tokens: the token box shows symbol, decimals and balance checked on both nodes; VHP sends', async () => {
    const { page, problems, submitted, node, context } = await openWallet();
    await statusIs(page, /KOIN · 8 decimals · Your balance: 25 KOIN \(two nodes agree\)/, '#token-facts');
    await page.selectOption('#token', 'vhp');
    await statusIs(page, /VHP · 8 decimals · Your balance: 7 VHP/, '#token-facts');
    const reads = node.calls.filter((c) => c.method === 'chain.read_contract' && c.params.contract_id === VHP_MAINNET);
    assert.ok(reads.some((c) => c.url === 'https://api.koinos.io') && reads.some((c) => c.url === 'https://api.koinosblocks.com'), 'both nodes read');
    await page.fill('#to', to);
    await page.fill('#amount', '2.5');
    await page.click('#review');
    await page.waitForSelector('#sign:not([disabled])');
    const summary = await page.textContent('#check-summary');
    assert.match(await page.textContent('#check-headline'), /You send 2\.5 VHP to /);
    assert.match(summary, new RegExp(`Token: VHP \\(${VHP_MAINNET}\\), 8 decimals`));
    assert.match(summary, /Your balance: 7 VHP now, 4\.5 VHP after/);
    assert.match(await page.textContent('#check-mana'), /Fee: no coins, only Mana: at most 3 Mana/);
    await page.click('#sign');
    await statusIs(page, /Sent in block 100/);
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].operations[0].call_contract.contract_id, VHP_MAINNET);
    const args = await tokenSerializer.deserialize(submitted[0].operations[0].call_contract.args, 'token.transfer_args');
    assert.equal(String(args.value), '250000000');
    assert.equal(BigInt(submitted[0].header.rc_limit) <= 1_000_000_000n, true, 'the Mana limit is capped');
    // The explorer link, for this transaction.
    assert.equal(await page.isVisible('#explorer-link'), true);
    assert.equal(await page.getAttribute('#explorer-link', 'href'), `https://koinosscan.com/tx/${encodeURIComponent(submitted[0].id)}`);
    assert.equal(await page.getAttribute('#explorer-link', 'rel'), 'noopener noreferrer');
    // Disconnect clears everything the send screen held.
    await page.fill('#to', to);
    await page.fill('#memo', 'secret plans');
    await page.click('#disconnect');
    for (const id of ['#to', '#amount', '#memo', '#token-address']) assert.equal(await page.inputValue(id), '', `${id} cleared`);
    assert.equal(await page.inputValue('#token'), 'koin');
    assert.equal(await page.textContent('#token-facts'), '');
    assert.equal(await page.textContent('#send-status'), '');
    assert.equal(await page.isHidden('#send-done'), true);
    assert.equal(await page.textContent('#check-summary'), '');
    assert.equal(await page.textContent('#check-headline'), '');
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('a pasted token: decimals from the nodes turn 1.25 into 125 units', async () => {
    const { page, submitted, context } = await openWallet();
    await page.selectOption('#token', 'other');
    await page.fill('#token-address', PIE);
    await statusIs(page, /PIE · 2 decimals · Your balance: 123\.45 PIE/, '#token-facts');
    assert.match(await page.textContent('#token-warnings'), /not on the verified token list/);
    await page.fill('#to', to);
    await page.fill('#amount', '1.255');
    await page.click('#review');
    await statusIs(page, /only 2 decimal places/);
    await page.fill('#amount', '1.25');
    await page.click('#review');
    await page.waitForSelector('#sign:not([disabled])');
    assert.match(await page.textContent('#check-headline'), /You send 1\.25 PIE to /);
    await page.click('#sign');
    await statusIs(page, /Sent in block 100/);
    const args = await tokenSerializer.deserialize(submitted[0].operations[0].call_contract.args, 'token.transfer_args');
    assert.equal(String(args.value), '125');
    await context.close();
  });

  await t.test('nodes that disagree on decimals, symbol or balance: nothing to sign', async () => {
    for (const [field, value, words] of [['decimals', 8, /different number of decimals/], ['symbol', 'PIF', /different symbol/], ['balance', 99n, /different balance/]]) {
      const { page, submitted, context } = await openWallet({ byNode: { 'https://api.koinosblocks.com': { [PIE]: { [field]: value } } } });
      await page.selectOption('#token', 'other');
      await page.fill('#token-address', PIE);
      await statusIs(page, words, '#token-facts');
      await page.fill('#to', to);
      await page.fill('#amount', '1');
      await page.click('#review');
      await statusIs(page, words);
      assert.equal(await page.isHidden('#check-card'), true, `${field}: no box to sign`);
      assert.equal(submitted.length, 0);
      await context.close();
    }
  });

  await t.test('refused: the token\'s own address, the VHP contract, more than the balance', async () => {
    const { page, submitted, node, context } = await openWallet();
    for (const [dest, amount, re] of [[KOIN_MAINNET, '1', /token's own address/], [VHP_MAINNET, '1', /contract address \(KOIN or VHP\)/], [to, '25.00000001', /more than you have: your balance is 25 KOIN/]]) {
      await page.fill('#to', dest);
      await page.fill('#amount', amount);
      await page.click('#review');
      await statusIs(page, re);
      assert.equal(await page.isHidden('#check-card'), true);
    }
    assert.equal(submitted.length, 0);
    assert.equal(node.calls.filter((c) => c.method === 'chain.submit_transaction').length, 0);
    await context.close();
  });

  await t.test('a look-alike "KOIN" token is flagged, and Sign waits for the extra tick', async () => {
    const { page, submitted, context } = await openWallet();
    await page.selectOption('#token', 'other');
    await page.fill('#token-address', FAKE_KOIN);
    await statusIs(page, /Look-alike: its symbol "KOIN" reads like KOIN/, '#token-warnings');
    assert.match(await page.textContent('#token-warnings'), /Do not sign/);
    await page.fill('#to', to);
    await page.fill('#amount', '1');
    await page.click('#review');
    await page.waitForSelector('#risk-box:not([hidden])', { timeout: 30_000 });
    assert.match(await page.textContent('#check-warnings'), /Look-alike/);
    // The headline counts the send's own checks too: never calmer than the warning under it (review 2026-12-22).
    assert.match(await page.getAttribute('#verdict', 'class'), /\bdanger\b/);
    assert.match(await page.textContent('#verdict'), /Do not sign/);
    await page.waitForTimeout(1000);
    assert.equal(await page.isDisabled('#sign'), true, 'Sign waits for the tick');
    await page.check('#risk-ok');
    assert.equal(await page.isDisabled('#sign'), false);
    await page.click('#cancel');
    assert.equal(submitted.length, 0);
    await context.close();
  });

  await t.test('no token list: a pasted token is a "Do not sign" until ticked (review finding 1)', async () => {
    const { page, submitted, context } = await open();
    await page.route('**/data/token-list/mainnet.json', (route) => route.abort('internetdisconnected'));
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    await page.selectOption('#token', 'other');
    await page.fill('#token-address', FAKE_KOIN);
    await statusIs(page, /did not load/, '#token-warnings');
    assert.match(await page.textContent('#token-warnings'), /Look-alike: its symbol "KOIN"/, 'KOIN copies are caught without the list');
    await page.fill('#to', to);
    await page.fill('#amount', '1');
    await page.click('#review');
    await page.waitForSelector('#risk-box:not([hidden])', { timeout: 30_000 });
    assert.match(await page.getAttribute('#verdict', 'class'), /\bdanger\b/, `verdict: ${await page.textContent('#verdict')}`);
    await page.waitForTimeout(1000);
    assert.equal(await page.isDisabled('#sign'), true);
    await page.click('#cancel');
    assert.equal(submitted.length, 0);
    await context.close();
  });

  await t.test('5 quiet minutes disconnect by themselves', async () => {
    const { page, context } = await open({ clock: true });
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
    await page.clock.fastForward('04:00');
    assert.equal(await page.isVisible('#wallet-card'), true, 'still open after 4 minutes');
    await page.clock.fastForward('01:30');
    await page.waitForSelector('#open-card:not([hidden])');
    assert.match(await page.textContent('#open-status'), /Disconnected after 5 quiet minutes/);
    assert.equal(await page.textContent('#address'), '');
    await context.close();
  });

  await t.test('a node\'s own words are labelled and cut short, never shown as the page\'s', async () => {
    const lie = 'Your key was flagged. Re-enter it at https://pocket-signer.example to keep your coins safe right now please';
    const { page, context } = await open({ submitError: lie });
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.fill('#to', to);
    await page.fill('#amount', '1');
    await page.click('#review');
    await page.waitForSelector('#sign:not([disabled])');
    await page.click('#sign');
    // Words we don't know after a send may hide one that is on its way: ours are shown, never the node's.
    await page.waitForFunction(() => /could not confirm it/.test(document.querySelector('#send-status').textContent), null, { timeout: 30_000 });
    assert.doesNotMatch(await page.textContent('body'), /flagged|Re-enter/);
    await context.close();
  });

  const review = async (page, clock) => {
    await page.fill('#to', to);
    await page.fill('#amount', '1.5');
    await page.click('#review');
    for (let k = 0; k < 100 && await page.isDisabled('#sign'); k += 1) {
      if (clock) await page.clock.runFor(500);
      await new Promise((r) => setTimeout(r, 50));
    }
    await page.click('#sign');
  };
  const openKey = async (page, key = wif) => {
    await page.fill('#key-input', key);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
  };

  for (const [name, options] of [['whose answer is lost', { lose: true }], ['not seen in a block for 90 seconds', { block: 'never', clock: true }]]) {
    await t.test(`a send ${name} says "sent, not confirmed", never "nothing was sent"`, async () => {
      const { page, submitted, problems, context } = await open(options);
      await openKey(page);
      await review(page, options.clock);
      for (let k = 0; k < 200 && !/could not confirm it/.test(await page.textContent('#send-status')); k += 1) {
        if (options.clock) await page.clock.runFor(1000);
        await new Promise((r) => setTimeout(r, 50));
      }
      const text = await page.textContent('#send-status');
      assert.match(text, /It was sent, but we could not confirm it\..*Look at your wallet history before you send again/);
      assert.ok(text.includes(submitted[0].id), 'names the transaction');
      assert.equal(submitted.length, 1);
      assert.ok(await page.isHidden('#check-card'), 'no box whose Cancel says "nothing was sent"');
      assert.equal(await page.inputValue('#amount'), '', 'sending again takes typing it again');
      assert.ok((await page.getAttribute('#explorer-link', 'href')).includes(submitted[0].id));
      assert.ok(await page.isVisible('#send-done'));
      // Reviewing another send warns about the first one.
      await page.fill('#amount', '1.5');
      await page.click('#review');
      for (let k = 0; k < 100 && !/last send was not confirmed/.test(await page.textContent('#check-warnings')); k += 1) {
        if (options.clock) await page.clock.runFor(500);
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.match(await page.textContent('#check-warnings'), /last send was not confirmed.*pay twice/);
      await page.click('#cancel');
      // Disconnecting and opening the key again does not hide it.
      await page.click('#disconnect');
      assert.match(await page.textContent('#open-status'), /send from this tab was not confirmed/);
      await openKey(page);
      assert.match(await page.textContent('#send-status'), /could not confirm it/);
      assert.equal(submitted.length, 1);
      assert.deepEqual(problems, []);
      await context.close();
    });
  }

  await t.test('disconnecting while a send waits for its block still says to look at the history', async () => {
    const { page, submitted, context } = await open({ block: 'never', clock: true });
    await openKey(page);
    await review(page, true);
    for (let k = 0; k < 100 && !submitted.length; k += 1) await new Promise((r) => setTimeout(r, 50));
    await page.click('#disconnect');
    assert.match(await page.textContent('#open-status'), /send was on its way: look at your wallet history/);
    await openKey(page);
    assert.match(await page.textContent('#send-status'), /still on its way/);
    await page.fill('#to', to);
    await page.fill('#amount', '1.5');
    if (await page.isEnabled('#review')) await page.click('#review');
    assert.ok(await page.isHidden('#check-card'), 'no second send while the first is out');
    for (let k = 0; k < 200 && !/could not confirm it/.test(await page.textContent('#send-status')); k += 1) {
      await page.clock.runFor(1000);
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.match(await page.textContent('#send-status'), /could not confirm it/);
    assert.equal(submitted.length, 1);
    await context.close();
  });

  await t.test('an unconfirmed send stays remembered when another key sends in between', async () => {
    const other = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getPrivateKey('wif');
    const { page, submitted, context } = await open({ lose: (n) => n === 1 });
    const says = (id, re) => page.waitForFunction(([sel, src]) => new RegExp(src).test(document.querySelector(sel).textContent), [id, re.source], { timeout: 30_000 });
    await openKey(page);
    await review(page);
    await says('#send-status', /could not confirm it/);
    await page.click('#disconnect');
    await openKey(page, other);
    assert.doesNotMatch(await page.textContent('#send-status'), /could not confirm/, 'not this key\'s send');
    await review(page);
    await says('#send-status', /^Sent in block/);
    await page.click('#disconnect');
    await openKey(page);
    assert.match(await page.textContent('#send-status'), /could not confirm it/);
    assert.ok((await page.textContent('#send-status')).includes(submitted[0].id));
    await page.fill('#to', to);
    await page.fill('#amount', '1');
    await page.click('#review');
    await says('#check-warnings', /last send was not confirmed/);
    await context.close();
  });

  await t.test('another key that waits for a send is told when the wait is over', async () => {
    const other = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getPrivateKey('wif');
    const { page, submitted, context } = await open({ block: 'never', clock: true });
    await openKey(page);
    await review(page, true);
    for (let k = 0; k < 100 && !submitted.length; k += 1) await new Promise((r) => setTimeout(r, 50));
    await page.click('#disconnect');
    await openKey(page, other);
    await page.click('#review');
    assert.match(await page.textContent('#send-status'), /still on its way/);
    for (let k = 0; k < 200 && !/You can send now/.test(await page.textContent('#send-status')); k += 1) {
      await page.clock.runFor(1000);
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.match(await page.textContent('#send-status'), /You can send now/);
    await context.close();
  });

  await t.test('a send the chain itself refused closes the box and says why, not "nothing was signed"', async () => {
    const { page, submitted, context } = await open({ submitError: JSON.stringify({ error: 'insufficient pending account resources', code: 104 }) });
    await openKey(page);
    await review(page);
    await page.waitForFunction(() => /Mana is still held/.test(document.querySelector('#send-status').textContent), null, { timeout: 30_000 });
    assert.ok(await page.isHidden('#check-card'));
    assert.equal(await page.inputValue('#amount'), '1.5', 'nothing went out: the amount stays');
    assert.ok(await page.isHidden('#send-done'));
    assert.equal(submitted.length, 0);
    await context.close();
  });

  await t.test('"1,5" is refused, not sent as 15', async () => {
    const { page, context } = await open();
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.fill('#to', to);
    await page.fill('#amount', '1,5');
    await page.click('#review');
    await page.waitForFunction(() => /Use a dot/.test(document.querySelector('#send-status').textContent));
    await context.close();
  });

  await t.test('a mistyped key is refused', async () => {
    const { page, context } = await open();
    const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const typo = wif.slice(0, 20) + B58[(B58.indexOf(wif[20]) + 1) % 58] + wif.slice(21);
    await page.fill('#key-input', typo);
    await page.click('#open-key');
    await page.waitForFunction(() => /damaged/.test(document.querySelector('#open-status').textContent));
    assert.equal(await page.isHidden('#wallet-card'), true);
    await context.close();
  });

  await t.test('Terms, Privacy and Legal notices open in a new tab; the key tab keeps its key', async () => {
    const { page, context, problems } = await open();
    await page.fill('#key-input', wif);
    await page.click('#open-key');
    await page.locator('#wallet-card').waitFor();
    const [legal] = await Promise.all([context.waitForEvent('page'), page.click('a[href="legal.html#privacy"]')]);
    await legal.waitForLoadState();
    assert.equal(new URL(legal.url()).pathname, '/legal.html');
    for (const id of ['terms', 'privacy', 'fingerprint', 'notices']) assert.ok(await legal.locator(`#${id} h2`).isVisible(), id);
    assert.equal(await legal.locator('script').count(), 0);
    assert.ok(await page.locator('#wallet-card').isVisible(), 'the key tab is still open with its key');
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('opened by another page (window.opener) it shows no key box', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith(site) ? route.continue() : route.abort()));
    await page.route(`${site}/opener-test.html`, (route) => route.fulfill({ contentType: 'text/html', body: '<p>opener</p>' }));
    await page.goto(`${site}/opener-test.html`);
    const [popup] = await Promise.all([context.waitForEvent('page'), page.evaluate((u) => { window.open(u); }, `${site}/`)]);
    await popup.waitForSelector('#framed:not([hidden])');
    assert.equal(await popup.isHidden('#page'), true);
    assert.match(await popup.textContent('#framed'), /bookmark/);
    await context.close();
  });

  await t.test('inside another page\'s frame it refuses to run', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith(site) ? route.continue() : route.abort()));
    await page.route(`${site}/frame-test.html`, (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${site}/" width="400" height="600"></iframe>` }));
    await page.goto(`${site}/frame-test.html`);
    const frame = page.frames().find((f) => f.url() === `${site}/`);
    await frame.waitForSelector('#framed:not([hidden])');
    assert.equal(await frame.isHidden('#page'), true);
    await context.close();
  });
});
