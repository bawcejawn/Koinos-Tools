// AB-147 M0004: a gift whose giver added no KOIN for Mana can't be claimed for free: the free claim is refused before
// anything is signed (the gift key would otherwise sign a claim nobody pays for).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Serializer, Signer, utils } from 'koilib';
import { ENTRY, GIFTS_ABI, TEMPLATE_CODE, claimGiftFree } from '../src/gifts.js';

// The set-up proof (AB-125) needs the real build's bytes; `npm run build:gift-contract` makes them (the site job
// builds every contract before the tests). Without them the claim stops one step earlier, still before any signing.
const WASM = new URL('../contract/build/gifts.wasm', import.meta.url);
const code = existsSync(WASM) ? readFileSync(WASM) : null;
const SETUP_TX = `0x1220${'cd'.repeat(32)}`;

const addr = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const CONTRACT = addr();
const KEY = addr();
const TO = addr();
const KOIN = addr();

test('claimGiftFree: a gift with no KOIN for its Mana is refused before the gift key signs anything', async () => {
  const ser = new Serializer(GIFTS_ABI.koilib_types);
  const sha = Object.keys(TEMPLATE_CODE).at(-1);
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(sha, 'hex')]);
  const meta = Uint8Array.from([0x0a, hash.length + 8, 0x0a, hash.length, ...hash, 0x18, 1, 0x20, 1, 0x28, 1]);
  const gift = { id: '7', giver: addr(), token: KOIN, amount: '100', claim_key: KEY, expires: String(Date.now() + 86_400_000), note: '', state: 1, mana_koin: '0' };
  const answers = {
    [GIFTS_ABI.methods.get_info.entry_point]: () => ser.serialize({ template: 'x', gift_count: '7', max_days: 30, koin: KOIN, min_rc: '1', max_rc: '2', min_mana_koin: '1', setup_transaction: utils.encodeBase64url(Buffer.from(SETUP_TX.slice(2), 'hex')), setup_height: '10' }, 'gifts.info'),
    [GIFTS_ABI.methods.get_gift_by_key.entry_point]: () => ser.serialize(gift, 'gifts.gift'),
    [GIFTS_ABI.methods.get_upgrade.entry_point]: () => ser.serialize({ sealed: true, notice_ms: String(2 * 86_400_000), window_ms: String(7 * 86_400_000), current_hash: `0x${sha}` }, 'gifts.upgrade_info'),
  };
  let asked = [];
  const provider = {
    getChainId: async () => 'test-chain',
    getHeadInfo: async () => ({ head_block_time: String(Date.now()), head_topology: { id: 'h', height: '20' } }),
    readContract: async (op) => ({ result: utils.encodeBase64url(await answers[op.entry_point]()) }),
    getNextNonce: async () => { asked.push('nonce'); return 'KAE='; },
    call: async (method) => {
      if (method !== 'block_store.get_blocks_by_height') { asked.push(method); return {}; }
      const operations = [
        { upload_contract: { contract_id: CONTRACT, bytecode: utils.encodeBase64url(code ?? new Uint8Array([1])), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
        { call_contract: { contract_id: CONTRACT, entry_point: ENTRY.initialize, args: '' } },
      ];
      return { block_items: [{ block: { transactions: [{ id: SETUP_TX, operations }] }, receipt: { transaction_receipts: [{ id: SETUP_TX }] } }] };
    },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: Buffer.from(meta).toString('base64url') } }));
  try {
    await assert.rejects(
      claimGiftFree({ provider, nodeUrl: 'http://127.0.0.1:8280', link: { contract: CONTRACT, address: KEY }, to: TO, network: 'test' }),
      code ? /This gift has no KOIN for its Mana: claim it from a wallet with KOIN \(Kondor\)\. Nothing was sent\./
        : /can't prove it started empty: It was set up with code that is not a Koinos Tools build/,
    );
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(asked, [], 'nothing past the check was asked of the node');
});
