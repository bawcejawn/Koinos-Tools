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
    tokens: [{ address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, sources: [{ name: 'Local chain kit', url: 'https://gitlab.com/bawcejawn-group/koinos-tools' }], checked: '2026-12-05' }],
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
    await page.goto(`${base}/wallet-scanner/?address=${A}`);
    assert.equal(await page.inputValue('#owner'), A, 'the address from the link is filled in');
    assert.equal(nodeCalls.length, 0, 'nothing runs before Scan is clicked');

    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', url);
    await page.click('#scan');
    await page.waitForFunction(() => /Scan done/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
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

    // A typo in the address is caught before anything is read.
    const before = nodeCalls.length;
    await page.fill('#owner', `${A.slice(0, -1)}${A.endsWith('a') ? 'b' : 'a'}`);
    await page.click('#scan');
    await page.waitForFunction(() => /valid Koinos wallet address/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(nodeCalls.length, before);

    for (const m of nodeCalls) assert.ok(READ_METHODS.includes(m), `the page made a call that is not a read: ${m}`);
    assert.deepEqual(problems, []);
  });
});
