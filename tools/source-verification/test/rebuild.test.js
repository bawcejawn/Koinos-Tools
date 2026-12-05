// Rebuild, with Docker replaced by a fake that "builds" by writing a file, and real git on a
// small repository made here. No network, no Docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dockerArgs, readOutput, rebuild, run } from '../src/node/rebuild.js';
import { goodRecord } from './helpers.js';

const WASM = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
const WASM_SHA = createHash('sha256').update(WASM).digest('hex');

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A git repository with one commit; returns its folder and commit.
function sourceRepo(t, files) {
  const dir = tempDir(t, 'sv-repo-');
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  git('add', '-A');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'source');
  return { dir, commit: git('rev-parse', 'HEAD') };
}

function recordFor(commit, overrides = {}) {
  return goodRecord({
    codeSha256: WASM_SHA,
    source: { repo: 'https://github.com/example/contracts', commit },
    build: { ...goodRecord().build, workdir: 'contract', output: 'contract/build/out.wasm' },
    ...overrides,
  });
}

// Runs git for real; "docker" writes what the build would make (or does nothing).
function fakeRunner(make) {
  const calls = [];
  const runImpl = async (file, args, opts) => {
    calls.push({ file, args });
    if (file === 'git') return run(file, args, opts);
    const mount = args[args.indexOf('--mount') + 1];
    const src = mount.match(/source=(.+),target=\/src$/)[1];
    if (args.includes('build')) make?.(src);
    return '';
  };
  return { runImpl, calls };
}

test('rebuild: fetches the exact commit, runs install then build in Docker, and compares fingerprints', async (t) => {
  const { dir, commit } = sourceRepo(t, { 'contract/package.json': '{}' });
  const record = recordFor(commit);
  const { runImpl, calls } = fakeRunner((src) => {
    mkdirSync(join(src, 'contract/build'), { recursive: true });
    writeFileSync(join(src, 'contract/build/out.wasm'), WASM);
  });
  const result = await rebuild(record, { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl });
  assert.equal(result.match, true);
  assert.equal(result.actual, WASM_SHA);
  const docker = calls.filter((c) => c.file === 'docker');
  assert.equal(docker.length, 2);
  assert.deepEqual(docker[0].args.slice(docker[0].args.indexOf('--entrypoint') + 1), ['npm', record.build.image, 'ci', '--no-audit']);
  assert.deepEqual(docker[1].args.slice(docker[1].args.indexOf('--entrypoint') + 1), ['npm', record.build.image, 'run', 'build']);
  // git: only init, fetch of that one commit, checkout, rev-parse.
  const gitVerbs = calls.filter((c) => c.file === 'git').map((c) => c.args.find((a) => ['init', 'fetch', 'checkout', 'rev-parse'].includes(a)));
  assert.deepEqual(gitVerbs, ['init', 'fetch', 'checkout', 'rev-parse']);
  const fetch = calls.find((c) => c.args.includes('fetch')).args;
  assert.equal(fetch.at(-1), commit);
  assert.ok(fetch.includes('credential.helper='));
});

test('rebuild: a different build result is "no match", never verified', async (t) => {
  const { dir, commit } = sourceRepo(t, { 'contract/x': 'x' });
  const { runImpl } = fakeRunner((src) => {
    mkdirSync(join(src, 'contract/build'), { recursive: true });
    writeFileSync(join(src, 'contract/build/out.wasm'), Buffer.concat([WASM, Buffer.from([1])]));
  });
  const result = await rebuild(recordFor(commit), { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl });
  assert.equal(result.match, false);
  assert.notEqual(result.actual, result.expected);
});

test('rebuild: a .wasm committed in the source does not count as built', async (t) => {
  const { dir, commit } = sourceRepo(t, { 'contract/build/out.wasm': WASM });
  const { runImpl } = fakeRunner(() => {}); // the "build" makes nothing
  await assert.rejects(
    rebuild(recordFor(commit), { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl }),
    /did not make contract\/build\/out\.wasm/,
  );
});

test('rebuild: a commit that does not exist stops it before anything runs', async (t) => {
  const { dir } = sourceRepo(t, { a: 'a' });
  const { runImpl, calls } = fakeRunner();
  await assert.rejects(rebuild(recordFor('0'.repeat(40)), { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl }), /git fetch failed|git/);
  assert.equal(calls.filter((c) => c.file === 'docker').length, 0);
});

test('rebuild: a bad record is refused before anything runs', async (t) => {
  const { runImpl, calls } = fakeRunner();
  await assert.rejects(rebuild(goodRecord({ build: { ...goodRecord().build, command: ['sh', '-c', 'x;y'] } }), { workDir: tempDir(t, 'sv-'), runImpl }), /Not a valid/);
  assert.equal(calls.length, 0);
});

test('docker: no extra rights, only the source folder, limits, and the image pinned by digest', () => {
  const record = recordFor('a'.repeat(40));
  const args = dockerArgs(record, '/work/src', ['npm', 'run', 'build'], { extraCa: null });
  const text = args.join(' ');
  assert.equal(args[0], 'run');
  assert.ok(args.includes('--rm'));
  assert.match(text, /--cap-drop ALL/);
  assert.match(text, /--security-opt no-new-privileges/);
  assert.match(text, /--memory \d+g/);
  assert.match(text, /--pids-limit \d+/);
  assert.doesNotMatch(text, /--privileged|docker\.sock|--volume|-v |--network host|--cap-add/);
  assert.deepEqual(args.filter((a) => a.startsWith('type=bind')), ['type=bind,source=/work/src,target=/src']);
  assert.equal(args[args.indexOf('--workdir') + 1], '/src/contract');
  assert.deepEqual(args.slice(args.indexOf('--entrypoint') + 1), ['npm', record.build.image, 'run', 'build']);
  assert.match(record.build.image, /@sha256:[0-9a-f]{64}$/);
  // A company proxy certificate is passed read-only when there is one.
  const dir = mkdtempSync(join(tmpdir(), 'sv-ca-'));
  try {
    writeFileSync(join(dir, 'ca.pem'), 'test');
    const withCa = dockerArgs(record, '/work/src', ['npm', 'ci'], { extraCa: join(dir, 'ca.pem') }).join(' ');
    assert.match(withCa, /target=\/tmp\/extra-ca\.pem,readonly/);
    assert.match(withCa, /NODE_EXTRA_CA_CERTS=\/tmp\/extra-ca\.pem/);
    assert.doesNotMatch(dockerArgs(record, '/w', ['x'], { extraCa: join(dir, 'missing.pem') }).join(' '), /extra-ca/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readOutput: refuses links that point outside the source, folders and huge files', (t) => {
  const src = tempDir(t, 'sv-out-');
  const outside = tempDir(t, 'sv-outside-');
  writeFileSync(join(outside, 'secret.wasm'), WASM);
  mkdirSync(join(src, 'build'));
  const record = (output) => recordFor('a'.repeat(40), { build: { ...goodRecord().build, output } });
  writeFileSync(join(src, 'build/ok.wasm'), WASM);
  assert.deepEqual(Buffer.from(readOutput(record('build/ok.wasm'), src)), WASM);
  mkdirSync(join(src, 'build/dir.wasm'));
  assert.throws(() => readOutput(record('build/dir.wasm'), src), /not a file/);
  writeFileSync(join(src, 'build/big.wasm'), Buffer.alloc(5 * 1024 * 1024));
  assert.throws(() => readOutput(record('build/big.wasm'), src), /too big/);
  assert.throws(() => readOutput(record('build/none.wasm'), src), /did not make/);
  try {
    symlinkSync(join(outside, 'secret.wasm'), join(src, 'build/link.wasm'));
  } catch {
    t.diagnostic('this computer does not allow symbolic links; that part is skipped');
    return;
  }
  assert.throws(() => readOutput(record('build/link.wasm'), src), /outside the source folder/);
});
