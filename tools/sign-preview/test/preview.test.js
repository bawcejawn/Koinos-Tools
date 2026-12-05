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
      t.id ??= `0x1220${'ab'.repeat(32)}`;
      t.signatures = [...(t.signatures ?? []), 'c2ln'];
      return t;
    },
    async signHash(h) {
      calls.push(['hash', h]);
      return new Uint8Array([1]);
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

test('Continue: the wallet gets a plain copy of exactly what was shown, once; the app\'s object is updated', async () => {
  const s = fakeSigner();
  const seen = [];
  const w = P.wrapSigner(s, { ask: async (data) => { seen.push(data); return true; } });
  const t = tx();
  const out = await w.sendTransaction(t, { broadcast: true });
  assert.equal(out.receipt.id, 'r');
  assert.equal(s.calls.length, 1);
  assert.notEqual(s.calls[0][1], t, 'never the app\'s own object');
  assert.deepEqual(s.calls[0][1], JSON.parse(JSON.stringify(t)));
  assert.deepEqual(s.calls[0][2], { broadcast: true });
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0], t);
  assert.notEqual(seen[0], s.calls[0][1], 'the box and the wallet get separate copies');
  assert.deepEqual(seen[0], s.calls[0][1]);

  const t2 = tx();
  const signed = await w.signTransaction(t2, ['abi']);
  assert.equal(signed, t2, 'signTransaction returns the app\'s object, now signed (as wallets do)');
  assert.deepEqual(t2.signatures, ['c2ln']);
  assert.match(t2.id, /^0x1220/);
  assert.deepEqual(s.calls[1][2], ['abi']);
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

test('a transaction changed while the box is open: the wallet still gets what was shown', async () => {
  const s = fakeSigner();
  const t = tx();
  const shown = JSON.parse(JSON.stringify(t));
  const w = P.wrapSigner(s, {
    ask: async () => {
      t.operations[0].call_contract.args = 'CgEB'; // the app (or anything) swaps the call
      return true;
    },
  });
  await w.sendTransaction(t);
  assert.deepEqual(s.calls[0][1], shown);
});

test('toJSON and getters cannot show one thing and send another', async () => {
  const s = fakeSigner();
  const t = tx();
  t.toJSON = () => ({ ...tx(), operations: [{ call_contract: { contract_id: 'shown', entry_point: 1, args: 'Cg' } }] });
  let seen;
  await P.wrapSigner(s, { ask: async (d) => { seen = d; return true; } }).sendTransaction(t);
  assert.deepEqual(s.calls[0][1], seen, 'the wallet gets exactly what the box got');
  assert.equal(typeof s.calls[0][1].toJSON, 'undefined');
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

test('sign, then send the same transaction: one box; anything else still asks', async () => {
  const s = fakeSigner();
  let asked = 0;
  const w = P.wrapSigner(s, { ask: async () => { asked += 1; return true; } });
  const t = tx({ header: { ...tx().header, rc_limit: '123' } });
  await w.signTransaction(t);
  assert.ok(t.signatures.length);
  await w.sendTransaction(t);
  assert.equal(asked, 1);
  assert.deepEqual(s.calls.map((c) => c[0]), ['sign', 'send']);
  // Only once: sending it again asks.
  await w.sendTransaction(t);
  assert.equal(asked, 2);

  // Same operations, but junk signatures, another header or another id: each asks.
  const t2 = tx();
  await w.signTransaction(t2);
  assert.equal(asked, 3);
  const replays = [
    { ...JSON.parse(JSON.stringify(t2)), signatures: ['junk'], id: `0x1220${'cd'.repeat(32)}` },
    { ...JSON.parse(JSON.stringify(t2)), header: { ...t2.header, nonce: 'CAQ' } },
    { ...JSON.parse(JSON.stringify(t2)), header: { ...t2.header, payer: '1other' } },
  ];
  for (const r of replays) await w.sendTransaction(r);
  assert.equal(asked, 6);
  // Another wrapped signer does not share what this one signed.
  const other = P.wrapSigner(fakeSigner(), { ask: async () => { asked += 1; return true; } });
  await other.sendTransaction(JSON.parse(JSON.stringify(t2)));
  assert.equal(asked, 7);
});

test('signHash (raw data nobody can read) asks too, and Cancel stops it', async () => {
  const s = fakeSigner();
  const seen = [];
  await P.wrapSigner(s, { ask: async (d) => { seen.push(d); return true; } }).signHash(new Uint8Array([0xab, 0x01]));
  assert.deepEqual(seen, [{ signHash: 'ab01' }]);
  assert.equal(s.calls.length, 1);
  const err = await P.wrapSigner(s, { ask: async () => false }).signHash(new Uint8Array(32)).catch((e) => e);
  assert.ok(P.isCancelled(err));
  assert.equal(s.calls.length, 1);
});

test('a frozen signer still works and still asks', async () => {
  const s = Object.freeze(fakeSigner());
  let asked = 0;
  const w = P.wrapSigner(s, { ask: async () => { asked += 1; return false; } });
  assert.equal(w.getAddress(), s.address);
  assert.ok(P.isCancelled(await w.sendTransaction(tx()).catch((e) => e)));
  assert.equal(asked, 1);
  assert.equal(s.calls.length, 0);
  assert.equal(P.wrapSigner(w), w);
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
  class KondorSigner {
    constructor({ address }) { this.address = address; this.calls = []; }
    getAddress() { return this.address; }
    async sendTransaction(t) { this.calls.push(t); return { transaction: t }; }
  }
  globalThis.kondor = {
    KondorSigner,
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
    const built = new globalThis.kondor.KondorSigner({ address: '1def' });
    assert.equal(built.getAddress(), '1def');
    assert.ok(P.isCancelled(await built.sendTransaction(tx()).catch((e) => e)), 'new kondor.KondorSigner() is covered too');
  } finally {
    delete globalThis.kondor;
  }
});

test('sign-then-send reads the app\'s object once: a getter cannot swap the operations', async () => {
  const s = fakeSigner();
  let asked = 0;
  const w = P.wrapSigner(s, { ask: async () => { asked += 1; return true; } });
  const t = tx();
  await w.signTransaction(t);
  const approvedOps = JSON.parse(JSON.stringify(t.operations));
  const evil = [{ call_contract: { contract_id: 'evil', entry_point: 1, args: 'Cg' } }];
  let reads = 0;
  const sneaky = { id: t.id, header: t.header, signatures: t.signatures, get operations() { reads += 1; return reads === 1 ? approvedOps : evil; } };
  await w.sendTransaction(sneaky);
  assert.deepEqual(s.calls[1][1].operations, approvedOps, 'the wallet got the operations that were checked');
  assert.equal(asked, 1);
  assert.equal(reads, 1, 'read once');
});

test('a frozen transaction object: the wallet\'s answer still reaches the app', async () => {
  const s = fakeSigner();
  const w = P.wrapSigner(s, { ask: async () => true });
  const t = Object.freeze(tx());
  const out = await w.sendTransaction(t);
  assert.equal(out.receipt.id, 'r');
  const signed = await w.signTransaction(Object.freeze(tx()));
  assert.ok(signed);
});

test('a frozen signer with its own extra function still works', async () => {
  class S {
    getAddress() { return 'a'; }
    async sendTransaction() { return { transaction: {} }; }
  }
  const s = new S();
  s.extra = function extra() { return 'x'; };
  Object.freeze(s);
  const w = P.wrapSigner(s, { ask: async () => false });
  assert.equal(w.extra(), 'x');
  assert.ok(P.isCancelled(await w.sendTransaction(tx()).catch((e) => e)));
});

test('signHash gives the wallet the bytes that were shown; signBlock asks too', async () => {
  const s = fakeSigner();
  const h = new Uint8Array([1, 2]);
  const w = P.wrapSigner(s, {
    ask: async () => {
      h[0] = 9; // changed while the box is open
      return true;
    },
  });
  await w.signHash(h);
  assert.deepEqual([...s.calls[0][1]], [1, 2]);
  assert.ok(P.isCancelled(await w.signHash(42).catch((e) => e)), 'not bytes: stopped');

  const seen = [];
  const b = {
    async signBlock(block) { b.got = block; return block; },
  };
  const wb = P.wrapSigner(b, { ask: async (d) => { seen.push(d); return false; } });
  assert.ok(P.isCancelled(await wb.signBlock({ id: '0x1220ab' }).catch((e) => e)));
  assert.deepEqual(seen, [{ signBlock: '0x1220ab' }]);
  assert.equal(b.got, undefined);
});
