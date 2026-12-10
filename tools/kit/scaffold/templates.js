// The files `npm run new-tool` writes for a new tool. Each function takes the tool's entry from
// site/tools.json (plus its type) and returns a file's text. Every place a person must still write
// real words or code holds the marker TODO_MARK: tests/new-tool-todos.test.js fails until none is left,
// so a half-made tool cannot be merged by accident. Everything else already follows the repo's rules
// (layout, CSP, wallet spot, read-only reads, text-only output), so the guard tests pass from day one.

import { escapeHtml } from '../../../site/assets/registry.js';

export const TODO_MARK = 'TODO(new-tool)';
const T = TODO_MARK;
// The import map's hash (the same one-line import map every koilib page uses).
export const IMPORT_MAP = '<script type="importmap">{"imports":{"koilib":"../assets/koilib-global.js"}}</script>';
export const IMPORT_MAP_HASH = 'sha256-AVX2gRJQGtKH3HeqtHLA/bOSHL2xzMBpOeHg27Bjj7M=';

// HTML text: escaped, but with plain apostrophes (the tool-pages test compares the tagline that way).
const h = (text) => escapeHtml(String(text)).replaceAll('&#39;', "'");
// A JS module name from the id (used for the tool's main file).
export const fileOf = (id) => `${id}.js`;
const camel = (id) => id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

function head(tool, type) {
  const app = type === 'app';
  const csp = app
    ? `default-src 'none'; script-src 'self' 'unsafe-eval' '${IMPORT_MAP_HASH}'; style-src 'self'; connect-src 'self' https://api.koinos.io https://api.koinosblocks.com http://127.0.0.1:* http://localhost:*; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'`
    : "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";
  const scripts = app
    ? [
      '  <!-- long first: koilib then does exact 64-bit math. -->',
      '  <script src="../lib/long/index.js"></script>',
      '  <script src="../lib/koilib/koinos.min.js"></script>',
      '  <script src="../lib/kondor-js/kondor.min.js"></script>',
      `  ${IMPORT_MAP}`,
      '  <script type="module" src="../assets/copy.js"></script>',
      '  <script type="module" src="app.js"></script>',
      '  <script type="module" src="../assets/wizard.js"></script>',
      '  <script type="module" src="../assets/wallet.js"></script>',
    ]
    : [
      '  <script type="module" src="../assets/copy.js"></script>',
      '  <script type="module" src="app.js"></script>',
      '  <script type="module" src="../assets/wallet.js"></script>',
    ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>${h(tool.name)} · Koinos Tools</title>
  <meta name="description" content="${h(tool.summary)}">
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../assets/style.css">
${scripts.join('\n')}
</head>`;
}

function intro(tool) {
  // What it is starts from the roadmap summary (already plain words); shorten it if it is long.
  const what = tool.summary.length >= 40 && tool.summary.length <= 480 ? h(tool.summary) : `${T}: say what this is in two or three short sentences.`;
  return `    <div class="intro">
      <section class="what">
        <h2>What it is</h2>
        <p>${what}</p>
      </section>
      <section class="why">
        <h2>Why it matters</h2>
        <p>${T}: why a beginner wants this, in two or three short sentences.</p>
        <p class="example"><strong>Example:</strong> ${T}: you ... (one or two plain sentences about a real person using it).</p>
      </section>
    </div>`;
}

const header = (tool, facts) => `  <header>
    <a class="back" href="../">← All tools</a>
    <div class="title-row"><span class="tool-icon" aria-hidden="true">${tool.icon}</span><h1>${h(tool.name)}</h1></div>
    <p class="tagline">${h(tool.tagline)}.</p>
    <ul class="facts" aria-label="At a glance">${facts.map((f) => `<li>${f}</li>`).join('')}</ul>
  </header>`;

const footer = `  <footer>
    <p>Source: <a href="https://github.com/bawcejawn/Koinos-Tools">github.com/bawcejawn/Koinos-Tools</a> · MIT licensed.</p>
  </footer>
</body>
</html>
`;

const details = (tool) => `    <details>
      <summary>More details: how it works, what already exists</summary>
      <h3>How it works</h3>
      <ul>
        <li>${T}: how it works, for developers (what it reads, from where, and what it never does).</li>
      </ul>
      <h3>What already exists</h3>
      <p>${T}: what the Koinos community already has (see docs/research/${tool.id}.md).
        Code and tests: <a href="https://github.com/bawcejawn/Koinos-Tools/tree/main/tools/${tool.id}">the tool's README</a>.</p>
    </details>`;

const network = `      <details class="advanced">
        <summary>Advanced: network (default: Koinos mainnet)</summary>
        <label for="network">Network</label>
        <select id="network">
          <option value="mainnet">Koinos mainnet</option>
          <option value="local">Local test chain (this computer)</option>
        </select>
      </details>`;

// ---- site/<id>/index.html ----

export function pageHtml(tool, type) {
  if (type === 'app') return appPageHtml(tool);
  return `${head(tool, type)}
<body>
${header(tool, ['Free', 'Read only', `${T}: a fact`])}
  <main class="guide">
${intro(tool)}

    <h2>How to use it</h2>
    <ol class="steps">
      <li>Press <strong>Connect wallet</strong>, or paste any Koinos address.</li>
      <li>Press <strong>Check</strong>.</li>
      <li>${T}: what the person sees, and what to do next.</li>
    </ol>
    <p class="notice safe">This page never asks for a private key or seed phrase. It only reads public data from the chain.</p>

    <section aria-label="${h(tool.name)}">
      <div class="form">
        <label for="address">Koinos address</label>
        <input id="address" data-wallet-cta data-wallet-run="check" data-wallet-fill="koinos" type="text" placeholder="1..." autocomplete="off" spellcheck="false" maxlength="40">
        <button id="check" type="button">Check</button>
      </div>
${network}
      <p id="status" class="result" role="status" aria-live="polite"></p>
      <div id="result" hidden></div>
    </section>

    <h2>Code example</h2>
    <p>Read the same numbers from your own app (Node.js 22 or a browser).</p>
    <div class="code"><button type="button" class="copy" data-copy="code-example">Copy</button><pre id="code-example">import { createReader } from './tools/kit/src/chain-read.js';
import { summarize } from './tools/${tool.id}/src/${fileOf(tool.id)}';

const reader = createReader({ network: 'mainnet' });
console.log(await summarize(reader, '1...your address'));</pre></div>

${details(tool)}
  </main>
${footer}`;
}

function appPageHtml(tool) {
  return `${head(tool, 'app')}
<body>
${header(tool, ['Signed in your own wallet', `${T}: a fact`])}
  <main class="guide">
${intro(tool)}

    <h2>How to use it</h2>
    <ol class="steps">
      <li>Press <strong>Connect Kondor</strong>.</li>
      <li>${T}: fill in what the tool needs.</li>
      <li>Read the <strong>Check before you sign</strong> box, then press <strong>Sign</strong> and approve in Kondor.</li>
    </ol>
    <p class="mana-line">⚡ <strong>Mana:</strong> each action here uses a little Mana. It comes from the KOIN you hold (1 KOIN gives up to 1 Mana) and refills by itself in about 5 days, so nothing is paid away. You will need about ${T}: N KOIN in your wallet. <a href="../mana-calculator/">Check my Mana</a></p>
    <p class="notice safe">This page never asks for a private key or seed phrase. You sign in your own wallet, after reading what it will do.</p>

    <section class="app-card steps-app" aria-label="The tool">
      <p id="where" class="where">🔌 Runs on <strong>Koinos mainnet</strong>. ${T}: say what to do if the contract is not on mainnet yet.</p>
      <section class="step-card">
        <h2>1. Connect your wallet</h2>
        <p class="actions"><button id="connect" type="button">Connect Kondor</button></p>
        <p id="wallet-status" class="result" role="status" aria-live="polite"></p>
${network.replace(/^ {6}/gm, '        ')}
      </section>
      <section class="step-card">
        <h2>2. ${T}: name this step</h2>
        <div class="form">
          <label for="amount">Amount</label>
          <input id="amount" type="text" inputmode="decimal" placeholder="10" autocomplete="off" maxlength="30">
          <button id="review" type="button">Check before you sign</button>
        </div>
      </section>
      <section class="step-card">
        <h2>3. Check and sign</h2>
        <div id="review-box" class="answer" data-wizard-go hidden>
          <p><strong>Check before you sign</strong></p>
          <ul id="review-lines"></ul>
          <button id="sign" type="button" disabled>Sign</button>
        </div>
        <p id="status" class="result" role="status" aria-live="polite"></p>
      </section>
    </section>

${details(tool)}
  </main>
${footer}`;
}

// ---- site/<id>/app.js ----

export function appJs(tool, type) {
  if (type === 'app') return appAppJs(tool);
  return `// ${tool.name}: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { summarize } from '../lib/tools/${tool.id}/src/${fileOf(tool.id)}';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), check: $('check'), network: $('network'), status: $('status'), result: $('result') };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? \`result \${kind}\` : 'result';
}

async function check() {
  const address = ui.address.value.trim();
  ui.result.hidden = true;
  if (!address) return say('Paste a Koinos address first, or press Connect wallet.', 'bad');
  ui.check.disabled = true;
  say('Reading the chain…');
  try {
    const data = await summarize(createReader({ network: ui.network.value }), address);
    report(ui.result, {
      items: [
        { value: nice(formatUnits(data.mana, 8)), label: 'Mana you can spend now', tone: data.mana > 0n ? 'good' : 'warn' },
        { value: nice(String(data.height)), label: 'Latest block' },
      ],
      says: '${T}: one plain line on what these numbers mean for this person.',
      mood: 'info',
      next: [], // ${T}: next steps, e.g. { label: 'Swap on A Few Pools', href: afpSwap('KOIN', 'vUSDT') } from viewer.js
    });
    ui.result.hidden = false;
    say('');
  } catch (e) {
    say(plainError(e, 'Could not check: '), 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', check);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
if (params.get('address')) check();
`;
}

function appAppJs(tool) {
  return `// ${tool.name}: the page. Transactions are signed only in the person's own wallet (Kondor or Pocket Signer), after a
// "Check before you sign" box says in plain words what will happen. Text only: everything from the
// chain or the person is shown with textContent.
//
// ${T}: build the transaction. The repo's pattern (see site/allowances/app.js):
//   - signer = walletSigner(address) from ../assets/wallet.js (Kondor or Pocket Signer, whichever the person
//     connected; never window.kondor directly); provider = new TimeoutProvider(nodes) from koilib-fixes;
//   - a koilib Contract with an ABI BUILT INTO THIS REPO (never one read from the chain or typed in:
//     CVE-2026-41242); add this file to tests/browser-abi-safety.test.js if it decodes;
//   - estimateMana / sendWithManaEstimate from koilib-fixes, and explainError for plain-words errors;
//   - check amounts and units (satoshi vs KOIN) in src/, with tests; e2e on the local test chain only;
//   - an INDEPENDENT REVIEW before merging (CLAUDE.md hard rule 1).

import { NETWORKS, parseUnits, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { explainError } from '../lib/tools/koilib-fixes/src/index.js';
import { kondorAccounts } from '../assets/wallet.js';
import { describeAction } from '../lib/tools/${tool.id}/src/${fileOf(tool.id)}';

const $ = (id) => document.getElementById(id);
const ui = {
  where: $('where'), connect: $('connect'), walletStatus: $('wallet-status'), network: $('network'), amount: $('amount'),
  review: $('review'), reviewBox: $('review-box'), reviewLines: $('review-lines'), sign: $('sign'), status: $('status'),
};
const state = { address: null };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}

function showWhere() {
  const strong = document.createElement('strong');
  strong.textContent = NETWORKS[ui.network.value].label;
  ui.where.replaceChildren('🔌 Runs on ', strong, '.');
}
ui.network.addEventListener('change', showWhere);
showWhere();

function say(node, text, kind = '') {
  node.textContent = text;
  node.className = kind ? \`result \${kind}\` : 'result';
}

const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(message)), ms))]);

// The header's Connect wallet presses this button too (assets/wallet.js). Accounts always come from
// kondorAccounts(), never from window.kondor directly (tests/wallet-bar.test.js). If this page ever fills a
// field that RECEIVES coins, skip it when lastAnswerFromMemory() is true (an address from memory).
ui.connect.addEventListener('click', async () => {
  try {
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.address = accounts?.[0]?.address ?? null;
    if (!state.address) throw new Error('Kondor shared no account.');
    say(ui.walletStatus, \`Connected: \${state.address}\`, 'good');
  } catch (e) {
    say(ui.walletStatus, explainError(e)?.message ?? String(e?.message ?? e), 'bad');
  }
});

ui.review.addEventListener('click', () => {
  ui.reviewBox.hidden = true;
  try {
    if (!state.address) throw new Error('Connect your wallet first (step 1).');
    const amount = parseUnits(ui.amount.value, 8);
    const plan = describeAction({ from: state.address, amount });
    ui.reviewLines.replaceChildren(...plan.lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    ui.reviewBox.hidden = false;
    ui.sign.disabled = false;
    say(ui.status, \`You will sign as \${state.address}, for \${formatUnits(amount, 8)}.\`);
  } catch (e) {
    say(ui.status, e.message, 'bad');
  }
});

ui.sign.addEventListener('click', () => {
  say(ui.status, '${T}: signing is not built yet.', 'bad');
});
`;
}

// ---- tools/<id>/src/<id>.js ----

export function srcJs(tool, type) {
  if (type === 'app') {
    return `// ${tool.name}: the rules, as pure functions (no DOM, no network), so they are tested in Node and
// used by the page. ${T}: the real rules and the transaction plan.

import { formatUnits, isAddress } from '../../kit/src/chain-read.js';

/**
 * What the person will sign, in plain lines for the "Check before you sign" box.
 * from: their address; amount: BigInt in the smallest unit (8 decimals).
 */
export function describeAction({ from, amount }) {
  if (!isAddress(from)) throw new Error('That is not a Koinos address.');
  if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('Type an amount above 0.');
  return {
    lines: [
      \`From your wallet: \${from}\`,
      \`Amount: \${formatUnits(amount, 8)}\`,
      '${T}: what the contract will do, in plain words.',
    ],
  };
}
`;
  }
  return `// ${tool.name}: what the page shows, worked out from the chain. Runs in Node.js 22+ and in the browser.
// READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js), which
// refuses anything that writes. ${T}: read and work out what this tool is really about.

import { addressBytes } from '../../kit/src/chain-read.js';

/**
 * Reads what the page shows for one address. reader: createReader(...) from the kit.
 * Returns { address, mana (BigInt, 8 decimals), height (number) }.
 */
export async function summarize(reader, address) {
  await addressBytes(address); // a plain-words error for a typo, before any request
  const [head, mana] = await Promise.all([reader.headInfo(), reader.accountRc(address)]);
  return { address: String(address).trim(), mana, height: head.height };
}
`;
}

// ---- tools/<id>/test/<id>.test.js ----

export function unitTestJs(tool, type) {
  const main = camel(tool.id);
  if (type === 'app') {
    return `// ${tool.name}: the rules. ${T}: a test for every rule, including the failure cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeAction } from '../src/${fileOf(tool.id)}';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text

test('${main}: the check box says who signs and how much', () => {
  const plan = describeAction({ from: ME, amount: 150000000n });
  assert.ok(plan.lines.some((l) => l.includes(ME)));
  assert.ok(plan.lines.some((l) => l.includes('1.5')));
});

test('${main}: refuses a bad address or amount', () => {
  assert.throws(() => describeAction({ from: 'nope', amount: 1n }), /not a Koinos address/);
  assert.throws(() => describeAction({ from: ME, amount: 0n }), /above 0/);
  assert.throws(() => describeAction({ from: ME, amount: 1 }), /above 0/);
});
`;
  }
  return `// ${tool.name}: what the page shows. ${T}: a test for every rule, including the failure cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../../kit/src/chain-read.js';
import { summarize } from '../src/${fileOf(tool.id)}';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text

// A pretend fetch: answers like a node, records every call.
function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('${main}: reads the Mana and the latest block, read calls only', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({
    'chain.get_head_info': { head_topology: { height: '1234', id: '0x01' } },
    'chain.get_account_rc': { rc: '250000000' },
  }, calls) });
  const out = await summarize(reader, ME);
  assert.deepEqual(out, { address: ME, mana: 250000000n, height: 1234 });
  assert.deepEqual(calls.map((c) => c.method).sort(), ['chain.get_account_rc', 'chain.get_head_info']);
});

test('${main}: a typo in the address is caught before any request', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({}, calls) });
  await assert.rejects(summarize(reader, \`\${ME.slice(0, -1)}J\`), /typo/);
  await assert.rejects(summarize(reader, 'hello'), /not a Koinos address/);
  assert.equal(calls.length, 0);
});
`;
}

// ---- tools/<id>/test/site.test.js ----

export function siteTestJs(tool, type) {
  const scripts = type === 'app'
    ? ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']
    : ['../assets/copy.js', 'app.js', '../assets/wallet.js'];
  const sends = type === 'app'
    ? `test('transactions are signed in the person\\'s own wallet only, after a check box', () => {
  assert.doesNotMatch(code(app), /privateKey|fromWif|fromSeed|localStorage|signHash/);
  assert.match(page, /Check before you sign/);
  assert.match(app, /kondorAccounts\\(\\)/);
  assert.doesNotMatch(app, /kondor\\.getAccounts\\(/);
});`
    : `test('read only: nothing is signed or sent, and reads go through the kit\\'s read-only client', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|fetch\\(/i);
  assert.match(app, /createReader\\(/);
});`;
  return `// The ${tool.name} page: safe by the repo's rules. Written by \`npm run new-tool\`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/${tool.id}/index.html');
const app = read('site/${tool.id}/app.js');
const lib = read('tools/${tool.id}/src/${fileOf(tool.id)}');
const code = (text) => text.replace(/\\/\\/.*$/gm, '').replace(/\\/\\*[\\s\\S]*?\\*\\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\\.write|eval\\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

${sends}

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ${JSON.stringify(scripts).replaceAll('","', "', '").replace('["', "['").replace('"]', "']")});
  for (const m of page.matchAll(/<a\\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/${tool.id}/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
`;
}

// ---- tools/<id>/e2e/<id>.e2e.js ----

export function e2eJs(tool, type) {
  const body = type === 'app'
    ? `  await t.test('connect, fill in, and the check box says what will be signed', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    // A stand-in Kondor that only shares an address (no key anywhere in this test).
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: \`window.kondor = { getAccounts: async () => [{ address: \${JSON.stringify(ME)} }] };\`,
    }));
    await page.goto(\`\${base}?steps=all\`);
    assert.match(await page.textContent('#where'), /Koinos mainnet/);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.good');
    await page.fill('#amount', '1.5');
    await page.click('#review');
    await page.waitForSelector('#review-box:not([hidden])');
    const lines = await page.locator('#review-lines li').allTextContents();
    assert.ok(lines.some((l) => l.includes(ME)) && lines.some((l) => l.includes('1.5')), lines.join(' | '));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('Kondor says no: a plain message, nothing breaks', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: 'window.kondor = { getAccounts: async () => { throw new Error("Request rejected by the user"); } };',
    }));
    await page.goto(\`\${base}?steps=all\`);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.bad');
    assert.ok((await page.textContent('#wallet-status')).length > 10);
    await page.click('#review');
    assert.match(await page.textContent('#status'), /Connect your wallet first/);
    assert.ok(await page.locator('#review-box').isHidden());
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  // ${T}: sign and send on the local test chain (tools/local-chain/src/index.js, own project name and
  // ports), never mainnet; then change the CI job to start Docker. See tools/escrow/e2e for the pattern.`
    : `  await t.test('check an address: Mana and latest block, read calls only', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {
      'chain.get_head_info': { head_topology: { height: '41649700', id: '0x01' } },
      'chain.get_account_rc': { rc: '1250000000' },
    } });
    await page.goto(base);
    await page.fill('#address', ME);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    const text = await page.textContent('#result');
    assert.match(text, /12\\.5/);
    assert.match(text, /41,649,700/);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(\`\${base}?address=\${ME}\`);
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  // ${T}: the tool's real behaviour, with answers in the real on-chain layout.`;
  return `// The ${tool.name} page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:${tool.id}  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.get_head_info', 'chain.get_account_rc'];

test('${tool.id} page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = \`http://127.0.0.1:\${server.address().port}\`;
  const base = \`\${site}/${tool.id}/\`;
  void READS;

${body}
});
`;
}

// ---- tools/<id>/README.md ----

export function readmeMd(tool, type) {
  return `# ${tool.name}

${tool.summary}
Page: https://bawcejawn.github.io/Koinos-Tools/${tool.id}/

## How it works

- \`src/${fileOf(tool.id)}\`: ${type === 'app' ? 'the rules and the plain-words "Check before you sign" lines' : 'reads the chain through the starter kit\'s read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows'}.
- ${T}: what it reads, from where, and what it never does.

## Tests

- \`npm test\`: the rules (\`test/${tool.id}.test.js\`) and the page's safety checks (\`test/site.test.js\`).
- \`npm run test:${tool.id}\` (Playwright's Chromium): the page in a real browser, with a pretend node.
`;
}

// ---- docs/research/<id>.md ----

export function researchMd(tool, today) {
  return `# ${tool.name}

## Item ${tool.number}: ${tool.name}

**Real-world use.** ${T}: who uses this, and for what.

**What exists (checked ${today}).** ${T}: what the Koinos community already has (official repos,
docs.koinos.io/resources, npm, GitHub topic \`koinos\`), and what we link to or build on instead of copying.

**How it is built.** ${T}: the design, and why.
`;
}

// ---- the picture book page (site/book/chapters.js) ----

export function bookPage(tool) {
  return `      {
        id: '${tool.id}',
        text: '${T}: what ${tool.id} does for Sam, in easy words.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['${tool.id}'],
      },
`;
}

// ---- .github/workflows/ci.yml ----

export function ciJob(tool) {
  return `
  ${tool.id}:
    # The ${tool.name} page in a real browser, with a pretend node. Read only, never mainnet.
    name: ${JSON.stringify(`${tool.name} page (ubuntu-latest)`)}
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - run: npm ci --no-audit --no-fund
      - run: node scripts/install-browser.js
      - run: npm run test:${tool.id}
`;
}
