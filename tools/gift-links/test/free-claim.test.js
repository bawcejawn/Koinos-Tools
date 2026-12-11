// AB-147 M0004: a gift whose giver added no KOIN for Mana can't be claimed for free: the free claim is refused before
// anything is signed (the gift key would otherwise sign a claim nobody pays for).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, Signer, utils } from 'koilib';
import { GIFTS_ABI, TEMPLATE_CODE, claimGiftFree } from '../src/gifts.js';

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
    [GIFTS_ABI.methods.get_info.entry_point]: () => ser.serialize({ template: 'x', gift_count: '7', max_days: 30, koin: KOIN, min_rc: '1', max_rc: '2', min_mana_koin: '1' }, 'gifts.info'),
    [GIFTS_ABI.methods.get_gift_by_key.entry_point]: () => ser.serialize(gift, 'gifts.gift'),
  };
  let asked = [];
  const provider = {
    getChainId: async () => 'test-chain',
    getHeadInfo: async () => ({ head_block_time: String(Date.now()) }),
    readContract: async (op) => ({ result: utils.encodeBase64url(await answers[op.entry_point]()) }),
    getNextNonce: async () => { asked.push('nonce'); return 'KAE='; },
    call: async (method) => { asked.push(method); return {}; },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: Buffer.from(meta).toString('base64url') } }));
  try {
    await assert.rejects(
      claimGiftFree({ provider, nodeUrl: 'http://127.0.0.1:8280', link: { contract: CONTRACT, address: KEY }, to: TO, network: 'test' }),
      /This gift has no KOIN for its Mana: claim it from a wallet with KOIN \(Kondor\)\. Nothing was sent\./,
    );
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(asked, [], 'nothing past the check was asked of the node');
});
