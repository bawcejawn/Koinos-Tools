// site/assets/pocket-link.js, the Koinos Tools side of the Pocket Signer link, with a pretend window (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const A = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const B = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';

function tab() {
  return { closed: false, sent: [], postMessage(m, origin) { this.sent.push({ m, origin }); }, focus() {} };
}

test('a second Pocket Signer tab cannot take over a live link or change the shared address', async () => {
  let onMessage = null;
  globalThis.window = { addEventListener: (type, f) => { if (type === 'message') onMessage = f; } };
  const el = () => ({ append() {}, setAttribute() {}, addEventListener() {}, remove() {} });
  globalThis.document = { getElementById: () => null, createElement: el, body: { append() {} } };
  globalThis.location = { search: '', hostname: 'koinos-tools.pages.dev', origin: 'https://koinos-tools.pages.dev' };
  const { POCKET_ORIGIN, PROTOCOL, STALE_LINK_MS, pocketOpen, pocketSigner, resetPocketLink } = await import('../site/assets/pocket-link.js');
  assert.equal(typeof onMessage, 'function');
  const hello = (source, address, origin = POCKET_ORIGIN) => onMessage({ origin, source, data: { protocol: PROTOCOL, type: 'hello', address } });

  const first = tab();
  const second = tab();
  hello(first, A);
  assert.equal(pocketOpen(), true);
  assert.deepEqual(first.sent.map((s) => s.m.type), ['app-hello']);
  assert.equal(first.sent[0].origin, POCKET_ORIGIN);

  // A hello from another site is ignored; another Pocket Signer tab is ignored while the first is open.
  hello(second, B, 'https://evil.example');
  hello(second, B);
  assert.equal(second.sent.length, 0, 'the second tab is never answered while the link is live');

  // The address is still the first tab's: a request for A goes to the first tab, not the second.
  const signing = pocketSigner(A).signTransaction({ id: '0x12', header: {}, operations: [], signatures: [] });
  await new Promise((r) => setImmediate(r));
  const ask = first.sent.find((s) => s.m.type === 'sign');
  assert.ok(ask, 'the request went to the linked tab');
  assert.equal(second.sent.length, 0);
  onMessage({ origin: POCKET_ORIGIN, source: first, data: { protocol: PROTOCOL, type: 'refused', id: ask.m.id, message: 'No.' } });
  await assert.rejects(signing, /No\./);

  // A linked tab that went quiet (moved to another site, still open) can be replaced once it is stale.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + STALE_LINK_MS + 1;
    hello(second, B);
    assert.deepEqual(second.sent.map((s) => s.m.type), ['app-hello']);
  } finally {
    Date.now = realNow;
  }
  // And once the linked tab is closed, a new Pocket Signer tab links up at once.
  const third = tab();
  second.closed = true;
  hello(third, A);
  assert.deepEqual(third.sent.map((s) => s.m.type), ['app-hello']);
  resetPocketLink();
  delete globalThis.window;
  delete globalThis.location;
  delete globalThis.document;
});
