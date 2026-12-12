// Audit AB-113 and AB-114 (2026-12-09), page side: no new deal is ever made on a version 1 escrow (its busy flag can
// be left set for good, and its code is sealed), the live one is listed as retired, its open deals can be listed
// read-only, and on mainnet every take is read again from a second, independent node before the wallet opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEPLOYMENTS, NO_NEW_DEALS, RETIRED_ESCROWS, SECOND_NODES, TEMPLATE, TEMPLATE_V1, confirmOnSecondNode, isRetiredEscrow,
  listOpenDeals, secondNodeFor, takesNewDeals,
} from '../src/escrow.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const lib = read('tools/escrow/src/escrow.js');
const app = read('site/escrow/app.js');
const page = read('site/escrow/index.html');
const sendBody = lib.slice(lib.indexOf('export async function sendEscrowAction'), lib.indexOf('export async function deployEscrow'));

const A = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const deal = { id: 7n, maker: A, taker: '', giveToken: KOIN, giveAmount: 100n, getToken: KOIN, getAmount: 5n, deadline: 1, note: '', state: 'open' };
const ok = async () => 'chain';

test('AB-113: version 1 takes no new deals on any network; version 2 does', () => {
  assert.equal(takesNewDeals(TEMPLATE_V1), false);
  assert.equal(takesNewDeals(TEMPLATE), true);
  assert.match(NO_NEW_DEALS, /no new deals.*cancel it now/);
});

test('AB-113: the live mainnet escrow is retired (take and cancel only)', () => {
  assert.deepEqual([...RETIRED_ESCROWS], ['1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ']);
  assert.equal(isRetiredEscrow(DEPLOYMENTS.mainnet), true, 'until a fixed version 2 is pinned, mainnet makes no new deals');
  assert.equal(isRetiredEscrow(A), false);
});

test('AB-113: a create is refused for a version 1 escrow before anything is built or signed', () => {
  const refuse = sendBody.indexOf('if (!takesNewDeals(e.template)) throw');
  assert.ok(refuse > 0, 'sendEscrowAction refuses a create on version 1');
  assert.ok(refuse < sendBody.indexOf('buildCreateOperations') && refuse < sendBody.indexOf('await signAndSend('));
  assert.ok(refuse > sendBody.indexOf('const e = await readEscrow('), 'the template comes from the code read on chain');
});

test('AB-113: the page locks Make a deal on the retired escrow, says why, and lists every open deal read-only', () => {
  assert.match(page, /id="retired-note"[^>]*hidden/);
  assert.match(app, /function retiredNow\(\) \{\s*return \$\('network'\)\.value === 'mainnet' && isRetiredEscrow\(DEPLOYMENTS\.mainnet\);/);
  assert.match(app, /if \(retiredNow\(\)\) \$\('create'\)\.disabled = true;/, 'setBusy(false) never unlocks it');
  assert.match(app, /\$\('create'\)\.disabled = retired \|\| state\.busy;/);
  assert.match(app, /Cancel it now to get your tokens back/);
  assert.match(app, /listOpenDeals\(\{ provider: provider\(net\), address: escrow \}\)/);
});

test('AB-113: listOpenDeals pages to the end and keeps only open deals', async () => {
  const all = Array.from({ length: 120 }, (_, i) => ({ id: BigInt(120 - i), state: i % 3 ? 'done' : 'open' }));
  const list = async ({ start, limit }) => {
    const from = start === 0n ? 0 : all.findIndex((d) => d.id === start);
    return all.slice(from, from + limit);
  };
  const r = await listOpenDeals({ provider: {}, address: A, list });
  assert.equal(r.complete, true);
  assert.equal(r.deals.length, 40);
  assert.ok(r.deals.every((d) => d.state === 'open'));
  // a node going in circles, or too many pages: never "complete"
  const circle = async () => all.slice(0, 50);
  assert.equal((await listOpenDeals({ provider: {}, address: A, list: circle })).complete, false);
  assert.equal((await listOpenDeals({ provider: {}, address: A, list, maxPages: 1 })).complete, false);
  assert.deepEqual(await listOpenDeals({ provider: {}, address: A, list: async () => [] }), { deals: [], complete: true });
});

test('AB-114: the second node is another operator than the first', () => {
  assert.ok(SECOND_NODES.mainnet.length >= 2);
  assert.equal(secondNodeFor('https://api.koinos.io', 'mainnet'), 'https://api.koinosblocks.com');
  assert.equal(secondNodeFor('https://api.koinosblocks.com/', 'mainnet'), 'https://api.koinos.io');
  assert.equal(secondNodeFor('http://127.0.0.1:8280', 'test'), null);
});

test('AB-114: a take is refused when the second node shows anything else, cannot answer, or is on another chain', async () => {
  await confirmOnSecondNode({ provider: {}, network: 'mainnet', escrow: A, deal, check: ok, read: async () => ({ ...deal }) });
  for (const k of ['getAmount', 'getToken', 'giveAmount', 'giveToken', 'maker', 'taker', 'state', 'deadline', 'note', 'id']) {
    const lie = { ...deal, [k]: k.endsWith('Amount') || k === 'id' ? deal[k] + 1n : k === 'deadline' ? 2 : `${deal[k]}x` };
    await assert.rejects(confirmOnSecondNode({ provider: {}, network: 'mainnet', escrow: A, deal, check: ok, read: async () => lie }),
      new RegExp(`Two nodes disagree about this deal \\(${k}\\)\\. Don't take it\\. Nothing was sent\\.$`));
  }
  await assert.rejects(confirmOnSecondNode({ provider: {}, network: 'mainnet', escrow: A, deal, check: ok, read: async () => { throw new Error('Failed to fetch'); } }),
    /second node could not confirm this deal \(Failed to fetch\)\. Try again in a minute\. Nothing was sent\.$/);
  await assert.rejects(confirmOnSecondNode({ provider: {}, network: 'mainnet', escrow: A, deal, check: async () => { throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.'); }, read: async () => deal }),
    /not Koinos mainnet.*Nothing was sent\.$/);
  await assert.rejects(confirmOnSecondNode({ provider: null, network: 'mainnet', escrow: A, deal }), /No second node.*Nothing was sent/);
});

test('AB-114: on mainnet every take is confirmed on the second node after the deal is read and before the wallet opens', () => {
  const confirm = sendBody.indexOf("if (network === 'mainnet' || secondProvider) await confirmOnSecondNode({ provider: secondProvider, network, escrow, deal });");
  assert.ok(confirm > 0);
  assert.ok(confirm > sendBody.indexOf('buildTakeOperations') && confirm < sendBody.indexOf('await signAndSend('));
  assert.match(app, /function secondNode\(net\) \{\s*const url = secondNodeFor\(net\.rpc, net\.network\);\s*return url \? \{ secondProvider: new TimeoutProvider\(\[url\]\), secondNodeUrl: url \} : \{\};/);
  // the take and the new deal both pass the second node and what the page showed for each token (AB-114 page half)
  assert.match(app, /action, id: deal\.id, expect: deal,[\s\S]{0,120}\.\.\.secondNode\(net\), shown: shownTokens\(ctx\.metas\),/);
  assert.match(app, /action: 'create', form, expect: state\.reviewedArgs,[\s\S]{0,120}\.\.\.secondNode\(net\), shown: shownTokens\(metas\),/);
  assert.match(app, /actionButton\('Take', 'take', deal, [^\n]*\{ \.\.\.ctx, metas \}/);
  // the second node is allowed by the page's Content-Security-Policy
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const u of SECOND_NODES.mainnet) assert.ok(csp.includes(u), u);
});

test('AB-114: a mainnet take with no second node is refused before any node is asked anything (behaviour)', async () => {
  const { sendEscrowAction, MAINNET_CHAIN_ID } = await import('../src/escrow.js');
  let asked = 0;
  const provider = { getChainId: async () => { asked++; return MAINNET_CHAIN_ID; }, call: async () => { asked++; return {}; }, readContract: async () => { asked++; return {}; } };
  await assert.rejects(sendEscrowAction({ provider, nodeUrl: 'https://api.koinos.io', signer: { getAddress: () => A }, escrow: DEPLOYMENTS.mainnet, network: 'mainnet', action: 'take', id: 1n }),
    /No second node to check this deal with\. Nothing was sent\./);
  assert.equal(asked, 0);
});

// AB-147 M0005: cancel_to does not exist on version 1, so a v1 deal is refused before anything is built or signed.
test('cancel_to on the version 1 escrow is refused before anything is built or signed (behaviour, fake node)', async () => {
  const { sendEscrowAction, MAINNET_CHAIN_ID, ESCROW_ABI, TEMPLATE_CODE } = await import('../src/escrow.js');
  const { Serializer, utils } = await import('koilib');
  const ser = new Serializer(ESCROW_ABI.koilib_types);
  const v1 = Object.keys(TEMPLATE_CODE).find((k) => TEMPLATE_CODE[k] === 'koinos-tools-escrow/1');
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(v1, 'hex')]);
  const meta = Uint8Array.from([0x0a, hash.length + 8, 0x0a, hash.length, ...hash, 0x18, 1, 0x20, 1, 0x28, 1]);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { method } = JSON.parse(init.body);
    assert.equal(method, 'chain.invoke_system_call');
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: Buffer.from(meta).toString('base64url') } }));
  };
  const B = 'escrow.deal';
  const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  const deal = { id: '1', maker: A, give_token: KOIN, give_amount: '5', get_token: KOIN, get_amount: '5', deadline: String(Date.now() + 86_400_000), state: 1 };
  const answers = {
    [ESCROW_ABI.methods.get_info.entry_point]: async () => ser.serialize({ template: 'koinos-tools-escrow/1', deal_count: '1', max_days: 366 }, 'escrow.info'),
    [ESCROW_ABI.methods.get_deal.entry_point]: async () => ser.serialize(deal, B),
  };
  let signed = false;
  const provider = {
    getChainId: async () => MAINNET_CHAIN_ID,
    getHeadInfo: async () => ({ head_block_time: String(Date.now()) }),
    readContract: async (op) => ({ result: utils.encodeBase64url(await answers[op.entry_point]()) }),
    call: async (method) => { throw new Error(`unexpected ${method}`); },
  };
  try {
    await assert.rejects(
      sendEscrowAction({ provider, nodeUrl: 'https://api.koinos.io', signer: { getAddress: () => A, signTransaction: () => { signed = true; } }, escrow: DEPLOYMENTS.mainnet, network: 'mainnet', action: 'cancel_to', id: 1n, to: A, verified: [KOIN] }),
      /This escrow is version 1: it can only cancel back to the maker\. Nothing was sent\./,
    );
  } finally { globalThis.fetch = realFetch; }
  assert.equal(signed, false);
});
