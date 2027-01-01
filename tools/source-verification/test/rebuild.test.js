// Rebuild, with Docker replaced by a fake that "builds" by writing a file, and real git on a
// small repository made here. No network, no Docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyEdits, dockerArgs, readOutput, rebuild, run, safeCaFile } from '../src/node/rebuild.js';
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
  // git: init, add the repository, fetch its branches and tags, check the commit is on one, checkout.
  const gitVerbs = calls.filter((c) => c.file === 'git').map((c) => c.args.find((a) => ['init', 'remote', 'fetch', 'for-each-ref', 'checkout', 'rev-parse'].includes(a)));
  assert.deepEqual(gitVerbs, ['init', 'remote', 'fetch', 'for-each-ref', 'checkout', 'rev-parse']);
  const fetch = calls.find((c) => c.args.includes('fetch')).args;
  assert.ok(fetch.includes('+refs/heads/*:refs/remotes/origin/*'));
  assert.ok(fetch.includes('credential.helper='));
  const checkout = calls.find((c) => c.args.includes('checkout')).args;
  assert.equal(checkout.at(-1), commit);
  assert.ok(checkout.includes('core.autocrlf=false') && checkout.includes('core.eol=lf'), 'Windows keeps the line endings as published');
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

test('rebuild: a commit that is on no branch or tag (like one only in a fork) is refused', async (t) => {
  const { dir } = sourceRepo(t, { 'contract/a': 'a' });
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  writeFileSync(join(dir, 'contract/b'), 'b');
  git('add', '-A');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'not on a branch');
  const loose = git('rev-parse', 'HEAD');
  git('reset', '--quiet', '--hard', 'HEAD~1'); // the commit still exists, but no branch has it
  const { runImpl, calls } = fakeRunner();
  await assert.rejects(rebuild(recordFor(loose), { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl }),
    /not on any branch or tag/);
  assert.equal(calls.filter((c) => c.file === 'docker').length, 0);
});

test('rebuild: a commit on a tag (not a branch) is fine', async (t) => {
  const { dir } = sourceRepo(t, { 'contract/a': 'a' });
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  writeFileSync(join(dir, 'contract/b'), 'b');
  git('add', '-A');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'released');
  const tagged = git('rev-parse', 'HEAD');
  git('tag', 'v1');
  git('reset', '--quiet', '--hard', 'HEAD~1');
  const { runImpl } = fakeRunner((src) => {
    mkdirSync(join(src, 'contract/build'), { recursive: true });
    writeFileSync(join(src, 'contract/build/out.wasm'), WASM);
  });
  const result = await rebuild(recordFor(tagged), { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl });
  assert.equal(result.match, true);
});

test('rebuild: symbolic links in the source are checked out as plain files', async (t) => {
  const { dir } = sourceRepo(t, { 'contract/a': 'a' });
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  // Add a link to a file outside, straight into git's index (works on every OS).
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: '/etc/passwd' }).toString().trim();
  git('update-index', '--add', '--cacheinfo', `120000,${blob},contract/link`);
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'link');
  const commit = git('rev-parse', 'HEAD');
  const workDir = tempDir(t, 'sv-work-');
  const { runImpl } = fakeRunner(() => {});
  await assert.rejects(rebuild(recordFor(commit), { workDir, repoUrl: pathToFileURL(dir).href, runImpl }), /did not make/);
  const { lstatSync, readFileSync } = await import('node:fs');
  const link = join(workDir, 'src', 'contract', 'link');
  assert.equal(lstatSync(link).isSymbolicLink(), false);
  assert.equal(readFileSync(link, 'utf8'), '/etc/passwd');
});

test('docker: refuses a work folder whose path would change the mount options', () => {
  assert.throws(() => dockerArgs(recordFor('a'.repeat(40)), '/work,readonly=false/src', ['x'], { extraCa: null }), /comma or quote/);
});

test('a company certificate file is shared only if it holds certificates and no private key', (t) => {
  const dir = tempDir(t, 'sv-ca-');
  const cert = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n';
  writeFileSync(join(dir, 'ok.pem'), cert);
  writeFileSync(join(dir, 'mixed.pem'), `${cert}-----BEGIN ${'PRIVATE'} KEY-----\nBBBB\n`);
  writeFileSync(join(dir, 'empty.pem'), 'nothing');
  assert.equal(safeCaFile(join(dir, 'ok.pem')), true);
  assert.equal(safeCaFile(join(dir, 'mixed.pem')), false);
  assert.equal(safeCaFile(join(dir, 'empty.pem')), false);
  const args = dockerArgs(recordFor('a'.repeat(40)), '/w', ['x'], { extraCa: join(dir, 'mixed.pem') }).join(' ');
  assert.doesNotMatch(args, /extra-ca/);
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
    writeFileSync(join(dir, 'ca.pem'), '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');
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

test('source.edits: the change is made before the build, exactly once, and only inside the source', async (t) => {
  const { dir, commit } = sourceRepo(t, { 'contract/index.ts': 'a = 1;\nb = 2;\nb = 2;\n' });
  const build = (edits) => {
    let seen = null;
    const { runImpl } = fakeRunner((src) => {
      seen = readFileSync(join(src, 'contract/index.ts'), 'utf8');
      mkdirSync(join(src, 'contract/build'), { recursive: true });
      writeFileSync(join(src, 'contract/build/out.wasm'), WASM);
    });
    const record = recordFor(commit);
    record.source.edits = edits;
    return rebuild(record, { workDir: tempDir(t, 'sv-work-'), repoUrl: pathToFileURL(dir).href, runImpl }).then((r) => ({ ...r, seen }));
  };
  const good = await build([{ file: 'contract/index.ts', find: 'a = 1;', replace: 'a = $&3;' }]);
  assert.equal(good.match, true);
  assert.equal(good.seen, 'a = $&3;\nb = 2;\nb = 2;\n', 'put in as plain text, no special signs');
  await assert.rejects(build([{ file: 'contract/index.ts', find: 'b = 2;', replace: 'b = 3;' }]), /more than once, not once/);
  await assert.rejects(build([{ file: 'contract/index.ts', find: 'c = 2;', replace: 'b = 3;' }]), /0 times, not once/);
  await assert.rejects(build([{ file: 'contract/none.ts', find: 'c', replace: 'd' }]), /not in the source/);
  // A change is only ever found in the text as published, never in another change.
  await assert.rejects(build([{ file: 'contract/index.ts', find: 'a = 1;', replace: 'zz' }, { file: 'contract/index.ts', find: 'zz', replace: 'y' }]), /0 times, not once/);
  await assert.rejects(build([{ file: 'contract/index.ts', find: 'a = 1;', replace: 'x' }, { file: 'contract/index.ts', find: '= 1;\nb', replace: 'y' }]), /touch the same text/);
  const two = await build([{ file: 'contract/index.ts', find: '1;\nb', replace: '10;\nc' }, { file: 'contract/index.ts', find: 'a ', replace: 'aaa ' }]);
  assert.equal(two.seen, 'aaa = 10;\nc = 2;\nb = 2;\n');
});

test('applyEdits: overlapping copies are "more than once", and a file that is not text is refused untouched', (t) => {
  const src = tempDir(t, 'sv-src-');
  writeFileSync(join(src, 'x.ts'), 'aaa');
  assert.throws(() => applyEdits({ source: { edits: [{ file: 'x.ts', find: 'aa', replace: 'b' }] } }, src), /more than once/);
  const bytes = Buffer.from([0x61, 0xff, 0x62]);
  writeFileSync(join(src, 'y.ts'), bytes);
  assert.throws(() => applyEdits({ source: { edits: [{ file: 'y.ts', find: 'a', replace: 'b' }] } }, src), /not a plain text file/);
  assert.deepEqual(readFileSync(join(src, 'y.ts')), bytes);
});

test('applyEdits refuses a file that is a link out of the source folder', (t) => {
  const outside = tempDir(t, 'sv-out-');
  writeFileSync(join(outside, 'x.ts'), 'secret');
  const src = tempDir(t, 'sv-src-');
  try { symlinkSync(join(outside, 'x.ts'), join(src, 'x.ts')); } catch { return; } // Windows without the right
  assert.throws(() => applyEdits({ source: { edits: [{ file: 'x.ts', find: 'secret', replace: 'y' }] } }, src), /Refused/);
  assert.equal(readFileSync(join(outside, 'x.ts'), 'utf8'), 'secret');
});
