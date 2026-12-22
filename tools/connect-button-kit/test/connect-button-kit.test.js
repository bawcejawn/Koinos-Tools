// Connect button kit: every way a connect can end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, explain, isPhone, mountConnectButton, shortAddress, OUTCOMES, WAIT_MS, KONDOR_URL } from '../src/connect-button-kit.js';

const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const B = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';

test('connected: the first good address, bad entries dropped, names kept short', async () => {
  const r = await connect({ ask: async () => [{ address: 'nope' }, { address: A, name: 'x'.repeat(100) }, B] });
  assert.equal(r.ok, true);
  assert.equal(r.address, A);
  assert.deepEqual(r.accounts.map((a) => a.address), [A, B]);
  assert.equal(r.accounts[0].name.length, 60);
});

test('a wallet that never answers stops after the time limit with "slow"', async () => {
  const start = Date.now();
  const r = await connect({ ask: () => new Promise(() => {}), waitMs: 50 });
  assert.deepEqual(r, { ok: false, reason: 'slow' });
  assert.ok(Date.now() - start < 1000);
  assert.equal(WAIT_MS, 8000);
});

test('no wallet script, no account, a refusal, a "not found" error', async () => {
  assert.deepEqual(await connect({ win: {} }), { ok: false, reason: 'no-kondor-js' });
  assert.deepEqual(await connect({ ask: async () => [] }), { ok: false, reason: 'no-account' });
  assert.deepEqual(await connect({ ask: async () => null }), { ok: false, reason: 'no-account' });
  assert.deepEqual(await connect({ ask: async () => { throw new Error('user rejected'); } }), { ok: false, reason: 'refused' });
  assert.deepEqual(await connect({ ask: () => { throw new Error('Kondor did not answer'); } }), { ok: false, reason: 'slow' });
});

test('uses window.kondor.getAccounts when no ask is given', async () => {
  const win = { kondor: { getAccounts: async () => [{ address: A, name: 'main' }] } };
  const r = await connect({ win });
  assert.equal(r.address, A);
});

test('Cancel: an aborted signal ends the wait at once, before or during the ask', async () => {
  const c = new AbortController();
  c.abort();
  assert.deepEqual(await connect({ ask: () => new Promise(() => {}), signal: c.signal }), { ok: false, reason: 'cancelled' });
  const d = new AbortController();
  const p = connect({ ask: () => new Promise(() => {}), signal: d.signal, waitMs: 60_000 });
  setTimeout(() => d.abort(), 10);
  assert.deepEqual(await p, { ok: false, reason: 'cancelled' });
});

test('every ending has a plain line; only "slow" offers the install link; unknown = refused', () => {
  for (const [reason, o] of Object.entries(OUTCOMES)) {
    assert.ok(o.words.length > 5, reason);
    assert.ok(['good', 'warn', 'bad', 'info'].includes(o.tone), reason);
  }
  assert.equal(explain('slow').install, true);
  assert.ok(!explain('connected').install);
  assert.equal(explain('???'), OUTCOMES.refused);
  assert.match(explain('cancelled').words, /Nothing was shared or signed/);
  assert.match(KONDOR_URL, /^https:\/\/chromewebstore\.google\.com\//);
});

test('shortAddress', () => {
  assert.equal(shortAddress(A), '19GYj…jHkK');
  assert.equal(shortAddress('<b>'), '');
});

// A tiny stand-in page: just what mountConnectButton uses.
function fakeBox(userAgent = 'Mozilla/5.0 (Windows NT 10.0)') {
  const doc = {
    defaultView: { navigator: { userAgent } },
    createElement: (tag) => {
      const e = {
        tag, attrs: {}, hidden: false, disabled: false, textContent: '', className: '', on: {},
        setAttribute(k, v) { this.attrs[k] = v; if (k === 'hidden') this.hidden = true; if (k === 'class') this.className = v; },
        addEventListener(k, f) { this.on[k] = f; },
        click() { return this.on.click(); },
      };
      return e;
    },
  };
  const box = { ownerDocument: doc, parts: [], replaceChildren(...p) { this.parts = p; } };
  const part = (cls) => box.parts.find((p) => p.className.split(' ')[0] === cls);
  return { box, part };
}

test('on a phone the "did not answer" line never sends people to install Kondor', async () => {
  assert.equal(isPhone({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)' }), true);
  assert.equal(isPhone({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), false);
  assert.equal(isPhone(undefined), false);
  const phone = fakeBox('Mozilla/5.0 (Linux; Android 16)');
  await mountConnectButton(phone.box, { ask: () => new Promise(() => {}), waitMs: 10 }).connect();
  assert.equal(phone.part('kit-line').textContent, OUTCOMES.phone.words);
  assert.equal(phone.part('kit-install').hidden, true);
  const pc = fakeBox();
  await mountConnectButton(pc.box, { ask: () => new Promise(() => {}), waitMs: 10 }).connect();
  assert.equal(pc.part('kit-line').textContent, OUTCOMES.slow.words);
  assert.equal(pc.part('kit-install').hidden, false);
});

test('other wallets: a button each, the app hears which one answered, and their own words when they fail', async () => {
  const got = [];
  let fail = null;
  const { box, part } = fakeBox();
  const kit = mountConnectButton(box, {
    ask: async () => [A],
    more: [{ name: 'Pocket Signer', ask: async () => { if (fail) throw fail; return [B]; } }],
    onConnect: (address, accounts, wallet) => got.push([address, wallet]),
  });
  const other = part('kit-more');
  assert.equal(other.textContent, 'Use Pocket Signer');
  await other.click();
  assert.deepEqual(got, [[B, 'Pocket Signer']]);
  assert.equal(other.hidden, true, 'one wallet at a time');
  assert.equal(kit.address(), B);
  kit.disconnect();
  assert.equal(other.hidden, false);
  fail = new Error('Your browser blocked the Pocket Signer tab.');
  await other.click();
  assert.equal(part('kit-line').textContent, 'Your browser blocked the Pocket Signer tab.');
  assert.equal(part('kit-install').hidden, true);
  assert.equal(other.hidden, false);
  await part('kit-connect').click();
  assert.deepEqual(got.at(-1), [A, 'Kondor']);
});

test('another wallet that never answers, or shares nothing, is named', async () => {
  const { box, part } = fakeBox();
  let ask = () => new Promise(() => {});
  mountConnectButton(box, { more: [{ name: 'My Wallet', waitMs: 10, ask: () => ask() }] });
  await part('kit-more').click();
  assert.match(part('kit-line').textContent, /^My Wallet did not answer/);
  ask = async () => [];
  await part('kit-more').click();
  assert.match(part('kit-line').textContent, /^My Wallet shared no account/);
});

test('two presses at once ask the wallet once', async () => {
  const { box, part } = fakeBox();
  let asked = 0;
  mountConnectButton(box, { ask: async () => { asked += 1; await new Promise((r) => setTimeout(r, 10)); return [A]; } });
  await Promise.all([part('kit-connect').click(), part('kit-connect').click()]);
  assert.equal(asked, 1);
});
