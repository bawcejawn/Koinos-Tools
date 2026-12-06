import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryPointId, namesIn, parseWasm, textsIn } from '../src/wasm.js';

const nm = (p) => readFileSync(new URL(`../../../node_modules/${p}`, import.meta.url));

// A tiny hand-made module: one function that compares with 0x27f576ca (transfer), passes 0xdc6f17bb (mint)
// to a call, and a data segment with an ASCII and a UTF-16 message.
function sleb(n) {
  const out = [];
  let v = n | 0;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if ((v === 0 && !(b & 0x40)) || (v === -1 && (b & 0x40))) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}
const section = (id, body) => [id, body.length, ...body];
function tinyModule() {
  const type = section(1, [1, 0x60, 1, 0x7f, 0]); // (i32) -> ()
  const imp = section(2, [1, 3, ...Buffer.from('env'), 18, ...Buffer.from('invoke_system_call'), 0, 0]);
  const func = section(3, [1, 0]);
  const exp = section(7, [1, 6, ...Buffer.from('_start'), 0, 1]);
  const code = [
    0x20, 0, 0x41, ...sleb(0x27f576ca | 0), 0x46, 0x1a, // local.get 0; i32.const transfer; i32.eq; drop
    0x41, ...sleb(0xdc6f17bb | 0), 0x10, 0, // i32.const mint; call 0
    0x20, 0, 0x41, ...sleb(0x5a5a5a5a), 0x46, 0x1a, // compare with a number no name has
    0x0b,
  ];
  const fn = [0, ...code];
  const codeSec = section(10, [1, fn.length, ...fn]);
  const text = [...Buffer.from('owner has not authorized mint'), 0, ...Buffer.from('n\0o\0t\0 \0o\0w\0n\0e\0r\0', 'latin1')];
  const data = section(11, [1, 0, 0x41, 0, 0x0b, text.length, ...text]);
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...type, ...imp, ...func, ...exp, ...codeSec, ...data]);
}

test('entry point numbers are the first 4 bytes of sha256(name)', async () => {
  assert.equal(await entryPointId('transfer'), 0x27f576ca);
  assert.equal(await entryPointId('mint'), 0xdc6f17bb);
  assert.equal(await entryPointId('balance_of'), 0x5c721497);
});

test('a compared number is a function it answers; a number used another way is a call it makes', async () => {
  const w = parseWasm(tinyModule());
  assert.deepEqual(w.imports, ['env.invoke_system_call']);
  assert.deepEqual(w.exports, ['_start']);
  assert.ok(w.compared.has(0x27f576ca));
  assert.ok(!w.compared.has(0xdc6f17bb) && w.constants.has(0xdc6f17bb));
  assert.deepEqual(await namesIn(w, ['transfer', 'mint', 'burn']), { methods: ['transfer'], uses: ['mint'] });
  assert.ok(w.texts.some((t) => t.endsWith('owner has not authorized mint')));
  assert.ok(w.texts.some((t) => t.endsWith('not owner')), 'UTF-16 (AssemblyScript) text is found too');
});

test('an ABI may give its own entry point number', async () => {
  const w = parseWasm(tinyModule());
  const r = await namesIn(w, new Map([['pre_block_callback', [0x27f576ca]], ['burn', []]]));
  assert.deepEqual(r.methods, ['pre_block_callback']);
});

test('real published builds: a token answers transfer and mint, the nicknames contract its NFT functions', async () => {
  const token = parseWasm(nm('@koinosbox/contracts/assembly/token/release/token.wasm'));
  const t = await namesIn(token, ['transfer', 'mint', 'burn', 'balance_of', 'set_owner', 'pause']);
  assert.deepEqual(t.methods, ['balance_of', 'mint', 'transfer']);
  const nick = parseWasm(nm('@koinosbox/contracts/assembly/nicknames/release/nicknames.wasm'));
  const n = await namesIn(nick, ['set_metadata', 'transfer_ownership', 'owner_of', 'pause', 'blacklist']);
  assert.deepEqual(n.methods, ['owner_of', 'set_metadata', 'transfer_ownership']);
  assert.ok(nick.texts.some((x) => /not authorized by the owner/.test(x)));
});

test('rejects what is not WebAssembly, and cut-off files', () => {
  assert.throws(() => parseWasm(Buffer.from('hello world')), /not a WebAssembly/);
  const m = tinyModule();
  assert.throws(() => parseWasm(m.subarray(0, m.length - 5)), /wasm/);
});

test('textsIn keeps runs of at least 4 readable letters', () => {
  assert.deepEqual(textsIn(Buffer.from('ab\0hello\0x')), ['hello']);
});

test('UTF-16 text that runs to the very end of a data segment is kept (bug found in review)', () => {
  assert.deepEqual(textsIn(Buffer.from('o\0w\0n\0e\0r\0', 'latin1')), ['owner']);
});

test('compared numbers no name has are kept, so unnamed functions can be counted', () => {
  const w = parseWasm(tinyModule());
  assert.ok(w.compared.has(0x5a5a5a5a));
});
