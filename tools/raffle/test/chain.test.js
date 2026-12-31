import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READ_METHODS, postedBefore, readDecidingBlocks, readHead, rpc } from '../src/chain.js';
import { parseArgs, run } from '../src/cli.js';

const id = (h) => `0x1220${h.toString(16).padStart(64, '0')}`;

// A fake node: head at `head`, irreversible at `lib`; blocks at every height.
export function fakeNode({ head = 1000, lib = 940, calls = [], broken = null } = {}) {
  return async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'chain.get_head_info') {
      result = { head_topology: { id: id(head), height: String(head) }, last_irreversible_block: String(lib), head_block_time: String(head * 3000) };
    } else if (method === 'block_store.get_blocks_by_height') {
      const s = Number(params.ancestor_start_height);
      result = { block_items: Array.from({ length: params.num_blocks }, (_, i) => ({ block_id: id(s + i), block_height: String(s + i), block: { header: { timestamp: String((s + i) * 3000) } } })) };
      if (broken) result = broken(result);
    }
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
}

test('only read methods can be called', async () => {
  assert.deepEqual(READ_METHODS, ['chain.get_head_info', 'block_store.get_blocks_by_height', 'chain.get_chain_id']);
  await assert.rejects(rpc('http://x', 'chain.submit_transaction', {}, { fetchFn: fakeNode() }), /not a read method/);
  await assert.rejects(rpc('http://x', 'chain.get_head_info', {}, { fetchFn: async () => ({ ok: false, status: 500 }) }), /HTTP 500/);
  await assert.rejects(rpc('http://x', 'chain.get_head_info', {}, { fetchFn: async () => ({ ok: true, json: async () => ({ error: { message: 'boom' } }) }) }), /boom/);
  await assert.rejects(rpc('http://x', 'chain.get_head_info', {}, { fetchFn: async () => { throw new Error('x'); } }), /Could not reach/);
});

test('the head and the deciding blocks', async () => {
  const head = await readHead('http://x', { fetchFn: fakeNode() });
  assert.deepEqual([head.height, head.irreversible], [1000, 940]);
  // blocks 937..941: the last one is not final yet
  const wait = await readDecidingBlocks('http://x', 937, { fetchFn: fakeNode() });
  assert.deepEqual([wait.ready, wait.blocksLeft, wait.msLeft], [false, 1, 3000]);
  const calls = [];
  const done = await readDecidingBlocks('http://x', 936, { fetchFn: fakeNode({ calls }) });
  assert.equal(done.ready, true);
  assert.deepEqual(done.blocks.map((b) => b.height), [936, 937, 938, 939, 940]);
  assert.equal(done.blocks[0].id, id(936));
  assert.equal(done.blocks[0].time, 936 * 3000);
  assert.equal(calls[1].params.head_block_id, id(1000), 'asks from the current head');
  // a node that sends other blocks, or too few, is refused
  await assert.rejects(readDecidingBlocks('http://x', 900, { fetchFn: fakeNode({ broken: (r) => ({ block_items: r.block_items.slice(1) }) }) }), /5 deciding/);
  await assert.rejects(readDecidingBlocks('http://x', 900, { fetchFn: fakeNode({ broken: (r) => ({ block_items: [...r.block_items].reverse() }) }) }), /wrong blocks/);
  await assert.rejects(readDecidingBlocks('http://x', 900, { fetchFn: fakeNode({ broken: (r) => ({ block_items: r.block_items.map((b) => ({ ...b, block_id: '<b>' })) }) }) }), /wrong blocks/);
});

test('the command line: lock, then draw once the blocks are final', async () => {
  const read = () => 'carol\nalice\nbob\n';
  const lock = await run(['lock', '--list', 'x.txt', '--winners', '2'], { read, fetchFn: fakeNode(), now: () => 0 });
  assert.match(lock, /54e7fd617a3c08ae396cadd191b9e16db655b8c9e0832d35902f7d351b8cd191/);
  assert.match(lock, /from height 1200/);
  assert.match(lock, /raffle\/\?hash=54e7.*&start=1200&winners=2/);
  const early = await run(['draw', '--list', 'x.txt', '--start', '1200'], { read, fetchFn: fakeNode({ head: 1210, lib: 1150 }) });
  assert.match(early, /Not yet: .* about 54 blocks/);
  const r = await run(['draw', '--list', 'x.txt', '--start', '1200', '--hash', '54e7fd617a3c08ae396cadd191b9e16db655b8c9e0832d35902f7d351b8cd191'], { read, fetchFn: fakeNode({ head: 1300, lib: 1240 }) });
  assert.match(r, /Winner: (alice|bob|carol)/);
  assert.match(r, /1204: 0x1220/);
  await assert.rejects(run(['draw', '--list', 'x.txt', '--start', '1200', '--hash', 'f'.repeat(64)], { read, fetchFn: fakeNode({ head: 1300, lib: 1240 }) }), /does not match/);
});

test('command line options are checked', () => {
  assert.throws(() => parseArgs([]), /lock or draw/);
  assert.throws(() => parseArgs(['lock']), /--list/);
  assert.throws(() => parseArgs(['draw', '--list', 'a']), /--start/);
  assert.throws(() => parseArgs(['lock', '--list', 'a', '--node', 'ftp://x']), /--node/);
  assert.throws(() => parseArgs(['lock', '--list', 'a', '--winners', '0']), /--winners/);
  assert.throws(() => parseArgs(['lock', '--list', 'a', '--nope', '1']), /unknown/);
  assert.equal(parseArgs(['draw', '--list', 'a', '--start', '5', '--hash', 'AB']).hash, 'ab');
});

test('readChainId reads the node\'s chain id (to refuse an unofficial node that says it is mainnet, AB-045)', async () => {
  const { readChainId, MAINNET_CHAIN_ID } = await import('../src/chain.js');
  const answer = (result) => async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
  assert.equal(await readChainId('http://x', { fetchFn: answer({ chain_id: MAINNET_CHAIN_ID }) }), MAINNET_CHAIN_ID);
  await assert.rejects(readChainId('http://x', { fetchFn: answer({ chain_id: '<img>' }) }), /bad chain id/);
  await assert.rejects(readChainId('http://x', { fetchFn: answer({}) }), /bad chain id/);
});

test('the raffle page never picks a node named in a link by itself, and refuses one that says mainnet', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../../../site/raffle/app.js', import.meta.url), 'utf8');
  const link = app.slice(app.indexOf("const rpcParam = params.get('rpc');"));
  assert.doesNotMatch(link, /\$\('network'\)\.value = 'custom'/);
  assert.match(app, /if \(net\.key === 'custom' && isMainnetChainId\(await readChainId\(net\.rpc\)\)\) \{[^\n]*\n\s*throw new Error/);
});

test('postedBefore: says when the start block was made, to the second, and what a later message means', () => {
  const text = postedBefore(1060, Date.UTC(2025, 11, 6, 12, 0, 7), 'en-US');
  assert.match(text, /^Block 1060 was made on Dec [567], 2025, \d+:\d\d:07\s(AM|PM) \(your time\)\. /);
  assert.match(text, /if it was posted later than that, ask for a new draw\.$/);
});
