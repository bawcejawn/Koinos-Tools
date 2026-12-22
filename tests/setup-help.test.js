// site/assets/setup-help.js: who pays a set-up's Mana on the "set up your own" pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manaWords, networkLine, payerPicker, sayAt, signSteps } from '../site/assets/setup-help.js';

const [MAIN, NEW, THIRD] = ['1Main', '1New', '1Third'];
const E8 = 10n ** 8n;

// Just enough of a <select> and a <p> for the picker.
function select(value = '') {
  const on = [];
  return { value, options: [], replaceChildren(...o) { this.options = o; this.value = ''; }, addEventListener(_, f) { on.push(f); }, pick(v) { this.value = v; on.forEach((f) => f()); } };
}
function page(readCost = async () => ({ need: 52n * E8, available: 100n * E8, enough: true })) {
  globalThis.document ??= { createElement: () => ({}) };
  const parts = { select: select(), wallet: select(), account: select(), cost: { textContent: '', className: '' } };
  return { ...parts, picker: payerPicker({ ...parts, readCost }) };
}
const accounts = [{ address: MAIN, name: 'Main' }, { address: NEW, name: '' }, { address: THIRD, name: '' }];
const settle = () => new Promise((r) => setTimeout(r, 5));

test('the main wallet pays by default, never the new account, and a pick by hand stays', () => {
  const p = page();
  p.picker.fill(accounts);
  assert.throws(() => p.picker.payer(), /Pick who pays the Mana/);
  p.wallet.pick(MAIN);
  p.account.pick(NEW);
  assert.equal(p.picker.payer(), MAIN);
  p.select.pick(THIRD);
  p.wallet.pick(MAIN);
  assert.equal(p.picker.payer(), THIRD);
  p.picker.fill(accounts);
  assert.equal(p.picker.payer(), THIRD, 'connecting again keeps the pick');
  p.select.pick(NEW);
  assert.throws(() => p.picker.payer(), /must not be the new account/);
  p.select.pick('self');
  assert.equal(p.picker.payer(), '', 'the new account pays itself');
});

test('a wallet picked as the new account is never left as the payer by default', () => {
  const p = page();
  p.picker.fill(accounts);
  p.wallet.pick(MAIN);
  assert.equal(p.select.value, MAIN);
  p.account.pick(MAIN);
  assert.equal(p.select.value, '');
});

test('the Mana line: enough, not enough, and a node that does not answer', async () => {
  assert.match(manaWords({ need: 5_230_000_000n, available: 100n * E8, enough: true }).text, /about 52\.3 Mana\. This wallet has 100: enough/);
  const low = manaWords({ need: 52n * E8, available: 3n * E8, enough: false });
  assert.equal(low.kind, 'bad');
  assert.match(low.text, /not enough yet/);
  assert.match(manaWords({ need: 52n * E8, available: 60n * E8, enough: true }, true).text, /new account has 60: enough\. Its KOIN stays there for good/);
  assert.match(manaWords({ need: 52n * E8, available: 60n * E8, enough: true }, true, 'you can send its KOIN back after').text, /enough\. You can send its KOIN back after\./);
  const p = page(async () => { throw new Error('Failed to fetch'); });
  p.picker.fill(accounts);
  p.select.pick(MAIN);
  await settle();
  assert.match(p.cost.textContent, /Could not read the Mana right now/);
});

test('an older answer never replaces a newer pick', async () => {
  const waiting = [];
  const p = page((payer) => new Promise((r) => waiting.push([payer, r])));
  p.picker.fill(accounts);
  p.select.pick(MAIN);
  p.select.pick(THIRD);
  waiting.find(([a]) => a === THIRD)[1]({ need: E8, available: 0n, enough: false });
  waiting.find(([a]) => a === MAIN)[1]({ need: E8, available: 9n * E8, enough: true });
  await settle();
  assert.match(p.cost.textContent, /not enough yet/);
});

test('the wallet is said to ask for both accounts only when another wallet pays', () => {
  assert.match(signSteps(true).estimate, /2 times/);
  assert.doesNotMatch(signSteps(false).estimate, /2 times/);
});

test('every "set up your own" page has the payer picker, a way in from step 1 and its own Connect button', () => {
  for (const id of ['token-lock', 'multisig', 'community-polls', 'dao-voting']) {
    const html = readFileSync(new URL(`../site/${id}/index.html`, import.meta.url), 'utf8');
    const app = readFileSync(new URL(`../site/${id}/app.js`, import.meta.url), 'utf8');
    assert.match(html, /<select id="setup-payer">/, id);
    assert.match(html, /<p id="setup-cost"/, id);
    assert.match(html, /data-press="connect"/, id);
    assert.match(app, /payerSigner: payer \? kondorSigner\(payer/, id);
    if (id !== 'dao-voting') {
      assert.match(html, /data-open-box="setup-box"/, id);
      assert.match(html, /<section class="step-card" id="setup-box">/, id);
      assert.match(app, /networkLine\(\$\('network'\), \$\('where'\)\)/, `${id}: the top line says which network, also on a test chain`);
    }
  }
});

test('networkLine: your own node is never called a test chain before it has said so (it may be mainnet)', () => {
  const line = { className: 'where good', childNodes: ['Works on Koinos mainnet.'], replaceChildren(...c) { this.childNodes = c; } };
  const network = { value: 'mainnet', closest: () => null, addEventListener(_, f) { this.changed = f; } };
  const text = () => line.childNodes.join('');
  const pick = (v) => { network.value = v; network.changed({ type: 'change' }); };
  const show = networkLine(network, line, { custom: 'Your own node: check a token first.' });
  assert.equal(text(), 'Works on Koinos mainnet.');
  pick('local');
  assert.match(text(), /fake coins/);
  pick('custom');
  assert.equal(text(), 'Your own node: check a token first.');
  show('mainnet');
  assert.match(text(), /on Koinos mainnet: what you send here is real/);
  assert.doesNotMatch(text(), /fake|test chain/);
  show('test');
  assert.match(text(), /fake coins/);
  show(); // another address typed: unknown again
  assert.equal(text(), 'Your own node: check a token first.');
  pick('mainnet');
  assert.equal(text(), 'Works on Koinos mainnet.');
  assert.equal(line.className, 'where good');
  // a page without words of its own (token lock, shared wallet, polls, launch, claims) does not guess either
  const plain = { className: 'where good', childNodes: ['Works on Koinos mainnet.'], replaceChildren(...c) { this.childNodes = c; } };
  networkLine(network, plain);
  pick('custom');
  assert.match(plain.childNodes.join(''), /Your own node.*for test chains only.*on Koinos mainnet, this page sends nothing/);
  assert.doesNotMatch(plain.childNodes.join(''), /you are on|fake coins/);
  pick('local');
  assert.match(plain.childNodes.join(''), /you are on a test chain with fake coins/);
  pick('mainnet');
  assert.equal(plain.childNodes.join(''), 'Works on Koinos mainnet.');
  // every page that sends through your own mainnet node passes its own words
  const airdrop = readFileSync(new URL('../site/airdrop/app.js', import.meta.url), 'utf8');
  assert.match(airdrop, /networkLine\(\$\('network'\), \$\('where'\), \{ custom: /);
  assert.match(airdrop, /showNetwork\(network\);/);
});

test('sayAt: a message about a pressed button shows in the step the person is on, never only in another step', () => {
  const real = globalThis.document;
  const old = [];
  globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {} }), querySelectorAll: () => old };
  try {
    const status = { className: '', textContent: '' };
    const added = [];
    const row = { after: (l) => added.push(l) };
    const button = (step) => ({ closest: (s) => (s === '.row' ? row : step) });
    sayAt(button({ contains: () => false }), status, 'Type an amount.', 'bad');
    assert.equal(status.textContent, 'Type an amount.');
    assert.equal(added.length, 1);
    assert.equal(added[0].textContent, 'Type an amount.');
    assert.equal(added[0].className, 'result bad');
    // the status line is already in this step, or the page has no steps: said once
    sayAt(button({ contains: (e) => e === status }), status, 'x');
    sayAt(button(null), status, 'x');
    sayAt(null, status, 'y');
    assert.equal(added.length, 1);
    assert.equal(status.textContent, 'y');
    // the last message is taken away before a new one
    let gone = 0;
    old.push({ remove: () => { gone += 1; } });
    sayAt(null, status, 'z');
    assert.equal(gone, 1);
  } finally {
    globalThis.document = real;
  }
});

test('the words: a multisig\'s KOIN is not called stuck, and the fingerprint is asked for where the page shows it', () => {
  const app = readFileSync(new URL('../site/multisig/app.js', import.meta.url), 'utf8');
  assert.match(app, /after: 'its KOIN then belongs to the multisig: 2 owners can send it'/);
  assert.match(signSteps(true, 'below').sign, /Upload contract with the fingerprint below, and accept both/);
  assert.match(signSteps(false).sign, /Upload contract, and accept/);
  for (const page of ['multisig', 'token-lock', 'dao-voting', 'community-polls', 'token-launch']) {
    const src = readFileSync(new URL(`../site/${page}/app.js`, import.meta.url), 'utf8');
    assert.ok((src.match(/payers\.refresh\(\)/g) ?? []).length >= 2, `${page}: the Mana line is read again for another network or node`);
  }
});
