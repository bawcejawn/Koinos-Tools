// The wallet safety scanner on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: the page is pointed at the local chain, and its list files are swapped for
// local ones. Not part of "npm test". Run it with:  npm run test:wallet-scanner  (needs Docker)
//
// Keys: test accounts and contracts come from the local chain kit, made at random when the test
// runs, memory only. The scanner itself only reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TOKEN_WASM } from '../../local-chain/src/assets.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { listAllowances as koilibListAllowances } from '../../allowances/src/allowances.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { validateList } from '../../token-list/src/token-list.js';
import { buildReports } from '../../report-scam/src/report-scam.js';
import { addr, approveEvent, fakeNode, hex, history, sentTx } from '../test/fake-node.js';
import {
  READ_METHODS, UNLIMITED, listAllowances, readActivity, readBalance, readTokenInfo, scanWallet,
} from '../src/scanner.js';

const PROJECT = 'koinos-tools-wallet-scanner-test';
const RPC_PORT = 8370;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));

// The smallest valid .wasm program (an "unknown contract" for the test).
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}

test('wallet safety scanner on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'wallet-scanner-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const provider = new TimeoutProvider(url, { readMs: 5000 });
  const TKN = info.testToken.address;

  // Alice holds the real TKN and a copy of it (same code, same symbol, another address).
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  alice.provider = provider;
  const A = alice.getAddress();
  const copy = await chain.deployToken(readFileSync(TOKEN_WASM));
  const COPY = copy.getId();
  const { operation: mintOp } = await copy.functions.mint({ to: A, value: '700000000' }, { onlyOperation: true });
  await chain.send([mintOp], [copy.signer, chain.genesis]);

  // Alice approves an unknown contract (no limit) and a plain wallet (1 TKN).
  const unknown = await chain.deployContract(tinyWasm('wallet-scanner-unknown'));
  const U = unknown.getId();
  const P = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const token = new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer: alice });
  const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '20000000' } });
  await tx.pushOperation((await token.functions.approve({ owner: A, spender: U, value: UNLIMITED.toString() }, { onlyOperation: true })).operation);
  await tx.pushOperation((await token.functions.approve({ owner: A, spender: P, value: '100000000' }, { onlyOperation: true })).operation);
  await tx.send();
  await tx.wait('byBlock', 30_000);

  // A token list for this chain: TKN is verified, the copy is not on it.
  const mainnetList = read('site/token-list/mainnet.json');
  const tokenList = {
    ...mainnetList, network: 'local', chainId: info.chainId, codeTemplates: [], lookalikes: [],
    tokens: [{ address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, sources: [{ name: 'Local chain kit', url: 'https://github.com/bawcejawn/Koinos-Tools' }], checked: '2026-12-05' }],
  };
  assert.deepEqual(validateList(tokenList), []);
  const files = { tokenList, sourceIndex: read('site/source-verification/records/index.json') };

  // account_history indexes a block a moment after the chain accepts it: wait until it has both.
  let activity;
  for (let i = 0; i < 30; i += 1) {
    activity = await readActivity(url, A);
    if (activity.approved.has(TKN) && activity.tokens.has(COPY)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  await t.test('history: approvals, tokens received and contracts called', () => {
    assert.equal(activity.available, true);
    assert.equal(activity.complete, true);
    assert.deepEqual([...activity.approved], [TKN]);
    assert.ok(activity.tokens.has(TKN) && activity.tokens.has(COPY), [...activity.tokens].join());
    assert.equal(activity.called.get(TKN), 2);
  });

  await t.test('plain JSON-RPC reads agree with koilib', async () => {
    const mine = await listAllowances(url, TKN, A, { pageSize: 1 });
    const theirs = await koilibListAllowances(provider, TKN, A);
    assert.equal(mine.supported, true, mine.reason);
    assert.deepEqual(mine.allowances.map((a) => [a.spender, a.value]).sort(), theirs.allowances.map((a) => [a.spender, a.value]).sort());
    assert.equal(mine.allowances.length, 2);
    assert.equal(await readBalance(url, COPY, A), 700000000n);
    assert.equal(await readBalance(url, TKN, A), await chain.balanceOf(chain.token, A));
    assert.deepEqual(await readTokenInfo(url, COPY), { symbol: 'TKN', name: 'My Token', decimals: 8 });
  });

  await t.test('the scan finds each risk', async () => {
    const r = await scanWallet({ url, owner: A, network: 'test', files });
    const find = (kind, address) => r.findings.find((x) => x.kind === kind && x.address === address);
    assert.equal(r.verdict.level, 'danger');
    assert.equal(find('allowance', U).level, 'danger');
    assert.match(find('allowance', U).title, /unknown contract may spend your TKN \(no limit\)/);
    assert.equal(find('allowance', P).level, 'warning');
    assert.match(find('allowance', P).title, /plain wallet may spend your TKN \(up to 1 TKN\)/);
    assert.equal(find('token', COPY).level, 'danger');
    assert.match(find('token', COPY).title, /You hold 7 TKN: its name reads like TKN, but it is a different token/);
    assert.ok(r.findings.some((x) => x.kind === 'tokens-verified' && /TKN/.test(x.title)));
    assert.equal(r.contracts.get(U).rule.level, 'one-key');
    assert.equal(r.contracts.get(P).isContract, false);
    assert.equal(r.findings.filter((x) => x.kind === 'failed').length, 0);
  });

  await t.test('a contract address is described as a contract', async () => {
    const r = await scanWallet({ url, owner: U, network: 'test', files });
    assert.match(r.findings.find((x) => x.kind === 'self-contract').title, /This address is a contract/);
  });

  await t.test('the mainnet setting refuses the local chain', async () => {
    await assert.rejects(scanWallet({ url, owner: A, network: 'mainnet', files }), /not on Koinos mainnet/);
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
    const page = await browser.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
      if (u.port === String(RPC_PORT)) nodeCalls.push(JSON.parse(r.postData() ?? '{}').method);
    });
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(tokenList) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/wallet-scanner/`);
    assert.equal(nodeCalls.length, 0, 'nothing runs on a plain visit');
    await page.fill('#owner', A);

    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', url);
    await page.click('#scan');
    await page.waitForFunction(() => /Scan done|Scan not finished/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#verdict'), /to fix now/);
    const findings = await page.textContent('#findings');
    assert.match(findings, /unknown contract may spend your TKN/);
    assert.match(findings, /plain wallet may spend your TKN/);
    assert.match(findings, /reads like TKN, but it is a different token/);

    // The fix link goes to this site's allowance checker, with the wallet filled in.
    const href = await page.getAttribute('#findings a[href*="/allowances/"]', 'href');
    assert.equal(new URL(href).searchParams.get('owner'), A);
    assert.equal(new URL(href).origin, base);
    // Address links go to KoinosScan, opened safely.
    assert.equal(await page.getAttribute(`#findings a[href$="${U}"]`, 'rel'), 'noopener noreferrer');
    assert.match(await page.textContent('#allowance-rows'), /Unlimited/);
    assert.match(await page.textContent('#token-rows'), /Look-alike/);

    // The two examples: said to be examples, nothing read, and the box's own example is back after them.
    const before = nodeCalls.length;
    const example = await browser.newPage();
    await example.goto(`${base}/wallet-scanner/`);
    await example.click('#example-fix');
    assert.match(await example.textContent('#status'), /Example only/);
    assert.equal(await example.textContent('#health-value'), '65');
    await example.click('#health-next button:has-text("all-clear")');
    assert.match(await example.textContent('#health-owner'), /Example only/);
    assert.equal(await example.isVisible('.sample'), false);
    await example.click('#health-next button:has-text("Scan a real wallet")');
    assert.ok(await example.isVisible('.sample'));
    await example.close();

    // A typo in the address is caught before anything is read.
    await page.fill('#owner', `${A.slice(0, -1)}${A.endsWith('a') ? 'b' : 'a'}`);
    await page.click('#scan');
    await page.waitForFunction(() => /valid Koinos wallet address/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(nodeCalls.length, before);

    for (const m of nodeCalls) assert.ok(READ_METHODS.includes(m), `the page made a call that is not a read: ${m}`);
    assert.deepEqual(problems, []);
  });
});

// The pages people use to ask "am I safe?", on a phone, with a pretend mainnet node: when part of the check is missing
// they say so, and an old answer never stays under a new address.
test('safety pages never say "all clear" about what they could not check', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium, devices } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
  const [W, OLD, APP, SPONSOR] = ['wallet', 'old-token', 'app', 'sponsor'].map(addr);
  const system = { codeSha256: hex('system'), system: true, flags: { call: true, transaction: true, upload: true } };
  const quiet = () => ({
    contracts: { [KOIN]: system, [VHP]: system },
    tokens: { [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 5 } }, [VHP]: { symbol: 'VHP', decimals: 8 } },
    history: { [W]: [] },
  });
  const issue = (number, kind, target, reason) => ({ number, labels: ['scam-confirmed'], created_at: '2026-12-08T10:00:00Z', body: `### What is it?\n\n${kind}\n\n### Address or link\n\n${target}\n\n### What kind of scam?\n\n${reason}` });
  const REPORTS = buildReports([issue(6, 'A website', 'fake-koin.com', 'Fake website')], { updated: '2026-12-08' });

  async function open(tt, path, chain = quiet(), { noReports = false } = {}) {
    const context = await browser.newContext(devices['iPhone 13']);
    tt.after(() => context.close());
    const page = await context.newPage();
    const answer = fakeNode(chain);
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (new URL(url).hostname.startsWith('api.koinos')) {
        if (route.request().method() !== 'POST') return route.fulfill({ status: 404, body: '' });
        const r = await answer(url, { body: route.request().postData() });
        return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await r.json()) });
      }
      if (url.endsWith('/report-scam/reports.json')) return noReports ? route.fulfill({ status: 503, body: '' }) : route.fulfill({ contentType: 'application/json', body: JSON.stringify(REPORTS) });
      return url.startsWith(site) ? route.continue() : route.abort();
    });
    await page.goto(`${site}/${path}`);
    return page;
  }
  const scan = async (page) => {
    await page.waitForFunction(() => /Scan done|Scan not finished|could not/i.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    return page.textContent('#health');
  };
  const check = async (page) => {
    await page.waitForFunction(() => /Found|No allowances/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    return { text: await page.textContent('#report'), good: await page.locator('#report .good, #report.good').count(), status: await page.getAttribute('#status', 'class'), notes: await page.textContent('#notes') };
  };
  const oldToken = () => {
    const chain = quiet();
    chain.contracts[OLD] = { codeSha256: hex('old'), system: false, flags: {} };
    chain.tokens[OLD] = { symbol: 'OLD', decimals: 8, noAllowances: true, noAllowance: true };
    chain.history[W] = history(W, [sentTx(W, { calls: [OLD], events: [approveEvent(OLD, W, APP, UNLIMITED)] })]);
    return chain;
  };

  await t.test('scanner: all clear only when everything was read; the answer is on the screen', async (tt) => {
    const page = await open(tt, `wallet-scanner/?address=${W}`);
    assert.match(await scan(page), /All clear/);
    await page.waitForFunction(() => { const r = document.querySelector('#health').getBoundingClientRect(); return r.top >= -5 && r.top < innerHeight / 2; });
    await page.fill('#owner', 'not an address');
    await page.click('#scan');
    assert.equal(await page.isVisible('#health'), false, 'the old answer is gone');
    assert.doesNotMatch(await scan(await open(tt, `wallet-scanner/?address=${W}`, quiet(), { noReports: true })), /All clear/);
    const gap = await open(tt, `wallet-scanner/?address=${W}`, oldToken());
    assert.doesNotMatch(await scan(gap), /All clear/);
    // The gap has a part of its own: nothing is listed as a thing to do, and nothing says the wallet is fine.
    assert.equal(await gap.isVisible('#todo-title'), false);
    assert.ok(await gap.isVisible('#todo-none'));
    assert.match(await gap.textContent('#missing'), /Not checked.*OLD/s);
    // And nothing on it is green: not the edge of the card, not the line above it.
    assert.equal(await gap.getAttribute('#health', 'class'), 'health-card is-mid');
    assert.match(await gap.textContent('#status'), /Scan not finished/);
    assert.equal(await gap.locator('#status .ok').count(), 0);
    // Not even with a high score: one small thing to look at (90) and one token that could not be checked.
    const both = oldToken();
    both.contracts[APP] = { codeSha256: hex('app'), system: false, flags: {} };
    both.tokens[KOIN].allowances = { [W]: [[APP, 5]] };
    const high = await open(tt, `wallet-scanner/?address=${W}`, both);
    assert.match(await scan(high), /90/);
    assert.equal(await high.getAttribute('#health', 'class'), 'health-card is-mid');
  });

  await t.test('a token that cannot list approvals is asked about each app: found, named and cancellable, or a true 0', async (tt) => {
    const chain = oldToken();
    chain.tokens[OLD] = { symbol: 'OLD', decimals: 8, noAllowances: true, allowances: { [W]: [[APP, UNLIMITED]] } };
    const scanned = await open(tt, `wallet-scanner/?address=${W}`, chain);
    await scan(scanned);
    assert.match(await scanned.textContent('#findings'), /may spend your OLD \(no limit\)/);
    assert.equal(await scanned.isVisible('#missing'), false);
    const page = await open(tt, `allowances/?address=${W}`, chain);
    const found = await check(page);
    assert.match(found.text, /One app or wallet can spend from this wallet, with no limit/);
    assert.match(found.notes, /OLD can't list approvals, so we asked/);
    assert.match(await page.textContent('#rows'), /Unlimited/);
    assert.equal(await page.isVisible('#zero'), false);
    chain.tokens[OLD].allowances = {};
    const none = await open(tt, `allowances/?address=${W}`, chain);
    assert.match((await check(none)).text, /Nothing to do/);
    assert.match(await none.textContent('#zero'), /0 is the normal, good answer/);
    assert.ok(await none.isVisible('#sites'));
  });

  await t.test('allowances: a cut-short history, no history, and a token that cannot answer are amber', async (tt) => {
    const page = await open(tt, `allowances/?address=${W}`);
    assert.match((await check(page)).text, /Nothing to do/);
    await page.fill('#owner', 'not an address');
    await page.click('#check');
    assert.equal(await page.isVisible('#report'), false, 'the old answer is gone');
    const long = quiet();
    long.history[W] = history(W, Array.from({ length: 2100 }, () => sentTx(W, { calls: [KOIN] })));
    for (const [chain, note] of [[long, /Only the newest/], [{ ...quiet(), history: null }, /no account history/], [oldToken(), /Not checked: you approved an app on OLD before/]]) {
      const r = await check(await open(tt, `allowances/?address=${W}`, chain));
      assert.match(r.text, /not everything could be checked/);
      assert.doesNotMatch(r.text, /Nothing to do|again in a minute/);
      assert.doesNotMatch(r.status, /\bok\b/);
      assert.match(r.notes, note);
    }
  });

  await t.test('address check: a missing scam list is said, not "none"', async (tt) => {
    const page = await open(tt, `address-book/?address=${SPONSOR}`, quiet(), { noReports: true });
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#deal-list')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#findings'), /list of reported scams did not load/);
  });

  await t.test('a part of a reported site is reported, on Report a scam and on Official links', async (tt) => {
    const page = await open(tt, 'report-scam/?q=app.fake-koin.com');
    await page.waitForFunction(() => /part of fake-koin\.com/.test(document.querySelector('#status').textContent));
    await page.fill('#q', 'fake-koin');
    assert.match(await page.textContent('#status'), /looks like what you typed/);
    const links = await open(tt, 'official-links/?link=https://app.fake-koin.com');
    await links.waitForSelector('#verdict:not([hidden])');
    assert.match(await links.textContent('#verdict'), /Reported scam/);
    const blind = await open(tt, 'official-links/?link=https://app.fake-koin.com', quiet(), { noReports: true });
    await blind.waitForSelector('#verdict:not([hidden])');
    assert.match(await blind.textContent('#status'), /reported scams did not load/);
  });
});
