// The drop-in preview (site/sign-preview/v1/preview.js), without a browser: wrapping a signer, and
// that Cancel, errors and changed transactions always stop the wallet from being asked.
// The box itself (frame, buttons, fallback) is tested in a real browser in e2e/.
import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('../../../site/sign-preview/v1/preview.js');
const P = globalThis.KoinosTxPreview;

const tx = (extra = {}) => ({
  header: { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', payer: '19A2y7HZVgYsnHgg7Z2eFCn8hMGzrQcaKt', rc_limit: '50000000' },
  operations: [{ call_contract: { contract_id: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', entry_point: 670398154, args: 'Cg' } }],
  ...extra,
});

// A pretend wallet signer that records what reached it.
function fakeSigner() {
  const calls = [];
  return {
    calls,
    address: '19A2y7HZVgYsnHgg7Z2eFCn8hMGzrQcaKt',
    getAddress() { return this.address; },
    async signTransaction(t, abis) {
      calls.push(['sign', t, abis]);
      t.signatures = ['c2ln'];
      return t;
    },
    async sendTransaction(t, opts) {
      calls.push(['send', t, opts]);
      return { transaction: t, receipt: { id: 'r' } };
    },
  };
}

test('the API is there, frozen, and cannot be replaced by the page', () => {
  assert.equal(P.version, '1');
  assert.ok(Object.isFrozen(P));
  assert.throws(() => { 'use strict'; globalThis.KoinosTxPreview = {}; });
  assert.equal(globalThis.KoinosTxPreview, P);
});

test('Continue: the wallet gets the same transaction and arguments, once', async () => {
  const s = fakeSigner();
  const seen = [];
  const w = P.wrapSigner(s, { ask: async (data) => { seen.push(data); return true; } });
  const t = tx();
  const out = await w.sendTransaction(t, { broadcast: true });
  assert.equal(out.receipt.id, 'r');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0][1], t, 'the very same object');
  assert.deepEqual(s.calls[0][2], { broadcast: true });
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0], t, 'the box gets a plain copy, not the app\'s object');
  assert.deepEqual(seen[0], JSON.parse(JSON.stringify(t)));
});

test('Cancel: the wallet is never asked, and the error says so', async () => {
  const s = fakeSigner();
  const w = P.wrapSigner(s, { ask: async () => false });
  for (const method of ['sendTransaction', 'signTransaction']) {
    const err = await w[method](tx()).catch((e) => e);
    assert.equal(err.code, 'TX_PREVIEW_CANCELLED');
    assert.equal(err.name, 'TxPreviewCancelled');
    assert.match(err.message, /Nothing was signed or sent/);
    assert.ok(P.isCancelled(err));
  }
  assert.equal(s.calls.length, 0);
  assert.equal(P.isCancelled(new Error('other')), false);
});

test('anything but a clear yes stops it: errors, "yes", 1, a hanging-then-failing box', async () => {
  for (const ask of [async () => { throw new Error('box broke'); }, async () => 'yes', async () => 1, () => { throw new Error('sync'); }, async () => undefined]) {
    const s = fakeSigner();
    const err = await P.wrapSigner(s, { ask }).sendTransaction(tx()).catch((e) => e);
    assert.ok(P.isCancelled(err), String(ask));
    assert.equal(s.calls.length, 0);
  }
});

test('a transaction changed while the box is open is stopped', async () => {
  const s = fakeSigner();
  const t = tx();
  const w = P.wrapSigner(s, {
    ask: async () => {
      t.operations[0].call_contract.args = 'CgEB'; // the app (or anything) swaps the call
      return true;
    },
  });
  const err = await w.sendTransaction(t).catch((e) => e);
  assert.ok(P.isCancelled(err));
  assert.match(err.message, /changed while it was being shown/);
  assert.equal(s.calls.length, 0);
});

test('not a transaction: stopped without a box', async () => {
  const s = fakeSigner();
  let asked = 0;
  const w = P.wrapSigner(s, { ask: async () => { asked += 1; return true; } });
  for (const bad of [null, undefined, 'tx', {}, { operations: [] }, { operations: 'x' }]) {
    const err = await w.sendTransaction(bad).catch((e) => e);
    assert.ok(P.isCancelled(err), JSON.stringify(bad));
  }
  const loop = tx();
  loop.self = loop; // cannot be turned into JSON
  assert.ok(P.isCancelled(await w.sendTransaction(loop).catch((e) => e)));
  assert.equal(asked, 0);
  assert.equal(s.calls.length, 0);
});

test('sign, then send the same approved transaction: one box; an unknown signed one still asks', async () => {
  const s = fakeSigner();
  let asked = 0;
  const w = P.wrapSigner(s, { ask: async () => { asked += 1; return true; } });
  const t = tx({ header: { ...tx().header, rc_limit: '123' } });
  await w.signTransaction(t);
  assert.ok(t.signatures.length);
  await w.sendTransaction(t);
  assert.equal(asked, 1);
  assert.deepEqual(s.calls.map((c) => c[0]), ['sign', 'send']);

  const other = tx({ signatures: ['c2ln'] });
  other.operations[0].call_contract.args = 'CgIC';
  await w.sendTransaction(other);
  assert.equal(asked, 2, 'a signed transaction nobody approved here is still shown');
});

test('everything else passes through, with the signer as "this"', async () => {
  const s = fakeSigner();
  s.provider = { name: 'p' };
  s.signMessage = async function signMessage(m) { return `${this.address}:${m}`; };
  const w = P.wrapSigner(s, { ask: async () => true });
  assert.equal(w.getAddress(), s.address);
  assert.equal(w.provider, s.provider);
  assert.equal(await w.signMessage('hi'), `${s.address}:hi`);
  w.provider = { name: 'q' };
  assert.equal(s.provider.name, 'q', 'setting goes to the signer');
  assert.equal(P.wrapSigner(w), w, 'wrapping twice shows one box, not two');
  assert.throws(() => P.wrapSigner(null), TypeError);
});

test('a signer whose own sendTransaction calls signTransaction shows one box (koilib Signer style)', async () => {
  let asked = 0;
  const s = {
    async signTransaction(t) { t.signatures = ['c2ln']; return t; },
    async sendTransaction(t) { if (!t.signatures?.length) await this.signTransaction(t); return { transaction: t }; },
  };
  await P.wrapSigner(s, { ask: async () => { asked += 1; return true; } }).sendTransaction(tx());
  assert.equal(asked, 1);
});

test('two transactions at once: one box at a time, in order', async () => {
  const log = [];
  let release;
  const first = new Promise((r) => { release = r; });
  let n = 0;
  const w = P.wrapSigner(fakeSigner(), {
    ask: async (data) => {
      n += 1;
      const me = data.header.rc_limit;
      log.push(`open ${me}`);
      if (n === 1) await first;
      log.push(`close ${me}`);
      return me === '1';
    },
  });
  const a = w.sendTransaction(tx({ header: { ...tx().header, rc_limit: '1' } }));
  const b = w.sendTransaction(tx({ header: { ...tx().header, rc_limit: '2' } })).catch((e) => e);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(log, ['open 1']);
  release();
  await a;
  assert.ok(P.isCancelled(await b));
  assert.deepEqual(log, ['open 1', 'close 1', 'open 2', 'close 2']);
});

test('preview() answers true or false, and a failed box answers by throwing (never true)', async () => {
  assert.equal(await P.preview(tx(), { ask: async () => true }), true);
  assert.equal(await P.preview(tx(), { ask: async () => false }), false);
  await assert.rejects(P.preview({ operations: [] }, { ask: async () => true }));
  // With no page (no document), there is no box: it throws, so a wrapped signer stops.
  await assert.rejects(P.preview(tx()), /no page/);
  const s = fakeSigner();
  assert.ok(P.isCancelled(await P.wrapSigner(s).sendTransaction(tx()).catch((e) => e)));
  assert.equal(s.calls.length, 0);
});

test('Kondor through its script tag: every signer it hands out is wrapped, once', async () => {
  assert.equal(P.wrapKondor(), false, 'no window.kondor yet');
  const made = [];
  globalThis.kondor = {
    getSigner(address) {
      const s = fakeSigner();
      s.address = address;
      made.push(s);
      return s;
    },
  };
  try {
    assert.equal(P.wrapKondor({ ask: async () => false }), true);
    assert.equal(P.wrapKondor(), true, 'a second call changes nothing');
    const signer = globalThis.kondor.getSigner('1abc');
    assert.equal(signer.getAddress(), '1abc');
    assert.ok(P.isCancelled(await signer.sendTransaction(tx()).catch((e) => e)));
    assert.equal(made[0].calls.length, 0);
    assert.equal(made.length, 1);
  } finally {
    delete globalThis.kondor;
  }
});
