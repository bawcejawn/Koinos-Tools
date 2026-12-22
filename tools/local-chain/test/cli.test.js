import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCli, DEFAULT_FAUCET_PORT } from '../src/cli.js';
import { DEFAULTS } from '../src/local-chain.js';

test('start is the default command, with default ports', () => {
  assert.deepEqual(parseCli([]), { command: 'start', rpcPort: DEFAULTS.rpcPort, faucetPort: DEFAULT_FAUCET_PORT });
  assert.equal(parseCli(['start', '--port', '9000']).rpcPort, 9000);
  assert.equal(parseCli(['--block-time', '1.5']).blockMs, 1500);
  assert.equal(parseCli(['--help']).command, 'help');
});

test('fund takes one address and optional amounts', () => {
  assert.deepEqual(parseCli(['fund', '1abc', '--koin', '5']), {
    command: 'fund', rpcPort: DEFAULTS.rpcPort, faucetPort: DEFAULT_FAUCET_PORT, address: '1abc', grant: { koin: '5' },
  });
  assert.throws(() => parseCli(['fund']), /exactly one address/);
  assert.throws(() => parseCli(['fund', 'a', 'b']), /exactly one address/);
});

test('bad options are refused', () => {
  assert.throws(() => parseCli(['launch']), /unknown command/);
  assert.throws(() => parseCli(['--port', '80']), /1024 to 65535/);
  assert.throws(() => parseCli(['--port', 'abc']), /1024 to 65535/);
  assert.throws(() => parseCli(['--block-time', '0']), /between/);
  assert.throws(() => parseCli(['--colour']), /Unknown option/);
});

test('start adds the name service, so set-ups that look up "koin" work on `npm run chain` (as on mainnet)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/cli.js', import.meta.url), 'utf8');
  const start = source.slice(source.indexOf('async function start('), source.indexOf('async function fund('));
  assert.match(start, /await chain\.installNameService\(\)/);
  assert.match(start, /Name service:/);
  // Ctrl+C must not wait for it, and a busy faucet port leaves nothing running.
  assert.doesNotMatch(start, /starting = chain\.installNameService/);
  assert.match(start, /faucetPort = await listen\([^\n]*\n  \} catch \(error\) \{\n    await chain\.stop\(\)/);
});
