import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { checkSealedAllowances } from '../src/claims.js';

const addr = () => new Signer({ privateKey: randomBytes(32) }).getAddress();
const ME = addr();
const TOKEN = addr();
const OTHER = addr();
const CODE = Buffer.from('the claims code');
const SHA = createHash('sha256').update(CODE).digest('hex');
const b64 = (b) => Buffer.from(b).toString('base64url');

const upload = ({ sealed = true, code = CODE, reverted = false } = {}) => ({
  trx: {
    transaction: { operations: [{ upload_contract: { contract_id: ME, bytecode: b64(code), authorizes_call_contract: sealed, authorizes_transaction_application: sealed, authorizes_upload_contract: sealed } }] },
    receipt: { reverted, events: [] },
  },
});
const approve = (token) => ({ trx: { transaction: { operations: [] }, receipt: { events: [{ name: 'token.approve_event', source: token, impacted: [] }] } } });
const plain = () => ({ trx: { transaction: { operations: [] }, receipt: { events: [] } } });

// A node serving `history` (seq numbers added), at most `cap` entries per answer.
function node(history, { cap = 100, fail = false } = {}) {
  const asked = [];
  const fetchFn = async (url, init) => {
    const { params } = JSON.parse(init.body);
    asked.push(params.seq_num);
    if (fail) return { ok: true, status: 200, json: async () => ({ error: { message: 'no account history' } }) };
    const from = Number(params.seq_num);
    const values = history.slice(from, from + Math.min(cap, params.limit)).map((v, i) => ({ ...v, seq_num: String(from + i) }));
    return { ok: true, status: 200, json: async () => ({ result: { values } }) };
  };
  return { fetchFn, asked };
}
const none = async () => ({ supported: true, complete: true, allowances: [] });
const run = (history, opts = {}, nodeOpts = {}) => {
  const n = node(history, nodeOpts);
  return checkSealedAllowances('http://node', {}, ME, { list: none, codes: { [SHA]: 'test' }, fetchFn: n.fetchFn, ...opts });
};

test('a clean address: approves before the seal are listed and must be 0', async () => {
  const listed = [];
  const list = async (p, token) => { listed.push(token); return { supported: true, complete: true, allowances: [] }; };
  const r = await run([plain(), approve(OTHER), upload(), approve(addr())], { list, tokens: [TOKEN] });
  assert.deepEqual(r.approved, [OTHER], 'nothing after the seal is read');
  assert.deepEqual(listed.sort(), [OTHER, TOKEN].sort());
});

test('an allowance still above 0 is refused', async () => {
  const list = async (p, token) => ({ supported: true, complete: true, allowances: token === OTHER ? [{ spender: TOKEN, value: 5n }] : [] });
  await assert.rejects(run([approve(OTHER), upload()], { list }), /before it was sealed, its key let .* move its tokens/);
});

test('an unsealed or different upload does not count: the approve after it is still found', async () => {
  const list = async (p, token) => ({ supported: true, complete: true, allowances: token === OTHER ? [{ spender: TOKEN, value: 1n }] : [] });
  await assert.rejects(run([upload({ sealed: false }), approve(OTHER), upload()], { list }), /move its tokens/);
  await assert.rejects(run([upload({ code: Buffer.from('other code') })]), /Could not find where/);
  await assert.rejects(run([upload({ reverted: true })]), /Could not find where/);
});

test('no history, no seal within maxEntries, or a failing node: refused', async () => {
  await assert.rejects(run([]), /Could not find where/);
  await assert.rejects(run([plain(), plain(), plain(), upload()], { maxEntries: 2, pageSize: 2 }), /Could not find where/);
  await assert.rejects(run([upload()], {}, { fail: true }), /Could not read the claims contract's history/);
});

test('pages are followed, also when the node gives fewer entries than asked', async () => {
  const n = node([plain(), plain(), plain(), plain(), plain(), upload()], { cap: 2 });
  await checkSealedAllowances('http://node', {}, ME, { list: none, codes: { [SHA]: 'test' }, fetchFn: n.fetchFn });
  assert.deepEqual(n.asked, ['0', '2', '4']);
});

test('a token that cannot list allowances: refused when approved or when it is the airdrop token or KOIN/VHP', async () => {
  const unsupported = async () => ({ supported: false, complete: true, allowances: [] });
  await assert.rejects(run([approve(OTHER), upload()], { list: unsupported }), /can't be read back/);
  await assert.rejects(run([upload()], { list: unsupported, tokens: [TOKEN] }), /can't list its allowances/);
  await assert.rejects(run([upload()], { list: unsupported, network: 'mainnet' }), /can't list its allowances/);
  const partial = async () => ({ supported: true, complete: false, allowances: [] });
  await assert.rejects(run([upload()], { list: partial, tokens: [TOKEN] }), /can't list its allowances/);
  // A list that does not say whose it is proves nothing.
  const nameless = async () => ({ supported: true, complete: true, named: false, allowances: [] });
  await assert.rejects(run([upload()], { list: nameless, tokens: [TOKEN] }), /can't list its allowances/);
  // A node error while listing: refused too.
  await assert.rejects(run([upload()], { list: async () => { throw new Error('down'); }, tokens: [TOKEN] }), /Could not read the claims contract's allowances/);
  // Not approved, not asked about: fine (nothing to check).
  await run([upload()], { list: unsupported });
});
