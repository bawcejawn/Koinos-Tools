import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { MESSAGES, checkDocker, composeArgs, composeDown, composeEnv, composeUp, isPortFree } from '../src/docker.js';
import { COMPOSE_FILE } from '../src/assets.js';

// A fake "run" that answers each docker command from a table.
const fakeRun = (answers, calls = []) => async (cmd, args, opts) => {
  calls.push({ cmd, args, opts });
  const key = args.slice(0, 2).join(' ');
  return answers[key] ?? answers[args[0]] ?? { code: 0, stdout: '', stderr: '' };
};

test('Docker checks give a plain message for each problem', async () => {
  assert.deepEqual(await checkDocker(fakeRun({ version: { code: 'ENOENT', stdout: '', stderr: '' } })), { ok: false, problem: MESSAGES.notInstalled });
  assert.deepEqual(await checkDocker(fakeRun({ version: { code: 1, stdout: '', stderr: 'cannot connect' } })), { ok: false, problem: MESSAGES.notRunning });
  assert.deepEqual(await checkDocker(fakeRun({ version: { code: 0, stdout: 'windows\n', stderr: '' } })), { ok: false, problem: MESSAGES.windowsContainers });
  assert.deepEqual(await checkDocker(fakeRun({ version: { code: 0, stdout: '\n', stderr: '' } })), { ok: false, problem: MESSAGES.notRunning });
  assert.deepEqual(await checkDocker(fakeRun({
    version: { code: 0, stdout: 'linux\n', stderr: '' },
    'compose version': { code: 1, stdout: '', stderr: 'unknown command' },
  })), { ok: false, problem: MESSAGES.noCompose });
  assert.deepEqual(await checkDocker(fakeRun({ version: { code: 0, stdout: 'linux\n', stderr: '' } })), { ok: true });
});

test('compose always names our own project and compose file', async () => {
  assert.deepEqual(composeArgs('p', 'up', '-d'), ['compose', '-p', 'p', '-f', COMPOSE_FILE, 'up', '-d']);
  assert.deepEqual(composeEnv({ project: 'p', runDir: '/x', rpcPort: 9 }), {
    LOCAL_CHAIN_PROJECT: 'p', LOCAL_CHAIN_RUN_DIR: '/x', LOCAL_CHAIN_RPC_PORT: '9',
  });
  const calls = [];
  await composeUp({ project: 'p', runDir: '/x', rpcPort: 9 }, fakeRun({}, calls));
  assert.deepEqual(calls.map((c) => c.args.slice(5)), [['down', '-v', '--remove-orphans'], ['up', '-d', '--quiet-pull']]);
  for (const c of calls) assert.equal(c.args[2], 'p');
});

test('a failed compose command reports the end of its output', async () => {
  const run = fakeRun({ compose: { code: 1, stdout: '', stderr: 'line1\nimage not found' } });
  await assert.rejects(composeDown({ project: 'p' }, run), /docker compose down failed:\n.*image not found/s);
});

test('isPortFree sees a port in use', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen({ port: 0, host: '127.0.0.1' }, resolve));
  const { port } = server.address();
  assert.equal(await isPortFree(port), false);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await isPortFree(port), true);
});

test('compose file: pinned official images, local-only ports, no peer-to-peer', () => {
  const text = readFileSync(COMPOSE_FILE, 'utf8');
  const images = [...text.matchAll(/image:\s*(\S+)/g)].map((m) => m[1]);
  assert.deepEqual(images.sort(), [
    'koinos/koinos-block-store:v1.1.0',
    'koinos/koinos-chain:v1.5.2',
    'koinos/koinos-jsonrpc:v1.2.0',
    'koinos/koinos-mempool:v1.5.0',
    'rabbitmq:3.13.7-alpine',
  ]);
  const ports = [...text.matchAll(/^\s*-\s*"([^"]+)"\s*$/gm)].map((m) => m[1]).filter((p) => p.includes(':'));
  assert.ok(ports.length > 0);
  for (const p of ports) assert.match(p, /^127\.0\.0\.1:/, `port ${p} must be bound to 127.0.0.1`);
  assert.doesNotMatch(text, /koinos-p2p|block_producer:|block-producer/);
});
