import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, parseArgs, report } from '../src/cli.js';
import { readNetwork } from '../src/chain.js';
import { DEFAULT_STATE, fakeFetch } from './fake-node.js';

test('parseArgs', () => {
  assert.equal(parseArgs(['--vhp', '10000']).vhp, 1_000_000_000_000n);
  assert.throws(() => parseArgs(['--vhp', '10,000']), /dot for decimals/, 'a comma alone could be a decimal comma (AB-037)');
  assert.deepEqual(parseArgs(['--node', 'http://127.0.0.1:8080']).nodes, ['http://127.0.0.1:8080']);
  assert.throws(() => parseArgs(['--node', 'file:///x']), /URL/);
  assert.throws(() => parseArgs(['--blocks', '1']), /10 to 5000/);
  assert.throws(() => parseArgs(['--send']), /unknown option/);
});

test('report: matching blocks pass the check', async () => {
  const d = await readNetwork('http://fake', { blocks: 300, fetchFn: fakeFetch() });
  const r = report(d, { vhp: 1_000_000_000_000n });
  assert.equal(r.ok, true);
  assert.match(r.lines.join('\n'), /300 of 300 recent blocks/);
  assert.match(r.lines.join('\n'), /half to producers and half to the Koinos Fund/);
  assert.match(r.lines.join('\n'), /With 10,000 VHP/);
});

test('report: blocks that pay something else fail the check', async () => {
  const d = await readNetwork('http://fake', { blocks: 300, fetchFn: fakeFetch({ ...DEFAULT_STATE, producerMint: 123n }) });
  const r = report(d);
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /worst: block/);
});

test('main: --check refuses a node that is not mainnet', async (t) => {
  const real = globalThis.fetch;
  globalThis.fetch = fakeFetch({ ...DEFAULT_STATE, chainId: 'local' });
  t.after(() => { globalThis.fetch = real; });
  await assert.rejects(main(['--check', '--node', 'http://fake', '--blocks', '20'], () => {}), /not Koinos mainnet/);
  const lines = [];
  assert.equal(await main(['--node', 'http://fake', '--blocks', '20'], (l) => lines.push(l)), true);
  assert.doesNotMatch(lines[0], /mainnet/);
});
