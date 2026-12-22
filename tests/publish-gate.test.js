// The publish gate (audit AB-046, AB-118, AB-010): npm run build:pages refuses to build on another branch, on a copy
// with any change, on a commit that is not main, and when any test fails. Each case runs the real
// scripts/build-pages.js in a throwaway git copy with a real git, so the test fails if a check is removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTree, buildHash } from '../scripts/publish-gate.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
const SCRIPTS = new URL('../scripts/', import.meta.url);

// A tiny "repo": the two real gate scripts, a package.json whose test passes or fails, and an origin with main.
function makeCopy({ testPasses = true, contractBuilds = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'kt-gate-'));
  const origin = join(base, 'origin.git');
  const work = join(base, 'work');
  const git = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  git(base, 'init', '-q', '--bare', origin);
  git(base, 'init', '-q', work);
  git(work, 'checkout', '-q', '-b', 'main');
  mkdirSync(join(work, 'scripts'));
  mkdirSync(join(work, 'site'));
  for (const f of ['build-pages.js', 'publish-gate.js', 'lanes.js', 'failures.js']) copyFileSync(new URL(f, SCRIPTS), join(work, 'scripts', f));
  writeFileSync(join(work, 'site', 'index.html'), '<p>hi</p>\n');
  writeFileSync(join(work, 'a.test.js'), `import { test } from 'node:test'; import assert from 'node:assert';\ntest('planted', () => assert.equal(1, ${testPasses ? 1 : 2}));\n`);
  // its own one-build list (AB-144: build-pages.js reads scripts/publish-steps.json): a contract build, the tests, the site
  writeFileSync(join(work, 'scripts', 'publish-steps.json'), JSON.stringify({ builds: ['build:x-contract'], site: ['build:site'] }));
  const say = (w) => `node -e "console.log('${w}')"`;
  writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'gate', private: true, type: 'module', scripts: { test: 'node --test', 'build:x-contract': contractBuilds ? say('contract built') : `${say('contract broken')} && exit 3`, 'build:site': say('SITE BUILT') } }));
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'main');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'fetch', '-q', 'origin');
  return { base, work, git: (...a) => git(work, ...a), done: () => rmSync(base, { recursive: true, force: true }) };
}
const build = (cwd) => {
  const r = spawnSync(process.execPath, ['scripts/build-pages.js'], { cwd, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && k !== 'NODE_OPTIONS')) });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

test('gate: a clean copy of main with passing tests gets past the gate (then runs the build steps)', { skip: !hasGit }, (t) => {
  const c = makeCopy();
  t.after(c.done);
  assert.deepEqual(checkTree({ cwd: c.work }).problems, []);
  const r = build(c.work);
  assert.match(r.out, /Publish gate: clean copy of main [0-9a-f]{40}/);
  assert.match(r.out, /build:x-contract: built[\s\S]*Every test passed \(1 in [\s\S]*== npm run build:site ==/);
  assert.match(r.out, /SITE BUILT/, 'tests passed, so the site was built');
  assert.equal(r.status, 0);
});

test('gate: a failing test stops the build before anything to upload is built', { skip: !hasGit }, (t) => {
  const c = makeCopy({ testPasses: false });
  t.after(c.done);
  const r = build(c.work);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /Stopped: npm run test failed\. Nothing to upload yet\./);
  assert.match(r.out, /✗ planted\n {4}in .*a\.test\.js:2\n/, 'it ends with which test failed and where');
  assert.doesNotMatch(r.out, /build:site|SITE BUILT/);
  assert.doesNotMatch(r.out, /Done, from main/);
});

test('gate: a contract build that fails stops everything, and shows what it printed', { skip: !hasGit }, (t) => {
  const c = makeCopy({ contractBuilds: false });
  t.after(c.done);
  const r = build(c.work);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /Stopped: npm run build:x-contract failed\. Nothing to upload yet\.[\s\S]*contract broken/);
  assert.doesNotMatch(r.out, /npm test|SITE BUILT/);
});

test('gate: an edited, a new or a deleted file is refused, and nothing runs', { skip: !hasGit }, (t) => {
  const c = makeCopy();
  t.after(c.done);
  for (const change of [
    () => writeFileSync(join(c.work, 'site', 'index.html'), '<p>changed</p>\n'),
    () => writeFileSync(join(c.work, 'site', 'new.js'), 'x\n'),
    () => rmSync(join(c.work, 'site', 'index.html')),
  ]) {
    change();
    const r = build(c.work);
    assert.equal(r.status, 1);
    assert.match(r.out, /Stopped by the publish gate/);
    assert.match(r.out, /changes that are not on main/);
    assert.doesNotMatch(r.out, /npm run (test|build)/);
    c.git('reset', '-q', '--hard');
    c.git('clean', '-qfd');
  }
});

test('gate: the forwarding page an earlier build left in site/book is refused, with the exact undo line', { skip: !hasGit }, (t) => {
  const c = makeCopy();
  t.after(c.done);
  mkdirSync(join(c.work, 'site', 'book'));
  writeFileSync(join(c.work, 'site', 'book', 'index.html'), 'forward\n');
  const r = build(c.work);
  assert.equal(r.status, 1);
  assert.match(r.out, /git checkout -- site\/book ; git clean -fd site\/book/);
});

test('gate: another branch, or a local commit that is not main, is refused', { skip: !hasGit }, (t) => {
  const c = makeCopy();
  t.after(c.done);
  c.git('checkout', '-q', '-b', 'my-change');
  let r = build(c.work);
  assert.equal(r.status, 1);
  assert.match(r.out, /on "my-change", not on main/);
  c.git('checkout', '-q', 'main');
  writeFileSync(join(c.work, 'site', 'index.html'), '<p>unmerged</p>\n');
  c.git('commit', '-q', '-am', 'local only');
  r = build(c.work);
  assert.equal(r.status, 1);
  assert.match(r.out, /is not main/);
  // a detached checkout of exactly origin/main (how the site-jobs runner checks out) is fine
  c.git('reset', '-q', '--hard', 'origin/main');
  c.git('checkout', '-q', '--detach', 'origin/main');
  assert.deepEqual(checkTree({ cwd: c.work }).problems, []);
});

test('gate: a folder that is not a git copy is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-gate-nogit-'));
  try {
    const r = checkTree({ cwd: dir });
    assert.equal(r.ok, false);
    assert.match(r.problems[0], /not a git copy/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('buildHash: same files give the same fingerprint; any byte or name change gives another', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-gate-hash-'));
  try {
    mkdirSync(join(dir, 'site', 'a'), { recursive: true });
    writeFileSync(join(dir, 'site', 'a', 'x.js'), '1');
    const one = buildHash(['site'], dir);
    assert.equal(buildHash(['site'], dir), one);
    writeFileSync(join(dir, 'site', 'a', 'x.js'), '2');
    assert.notEqual(buildHash(['site'], dir), one);
    writeFileSync(join(dir, 'site', 'a', 'x.js'), '1');
    writeFileSync(join(dir, 'site', 'y.js'), '');
    assert.notEqual(buildHash(['site'], dir), one, 'an extra empty file counts');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
