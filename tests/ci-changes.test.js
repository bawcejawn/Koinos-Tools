// Faster CI without dropping a test (Carl, 2026-12-08: "dont trim too much especially if they are necessary to ensure
// security and functionality"): a pull request skips only the tool jobs its change can't reach. These tests pin the
// safety rules of scripts/ci-changes.js and that every job in the workflow follows them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { ALWAYS, jobDependencies, jobsOf, jobsToRun } from '../scripts/ci-changes.js';

const workflowText = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const deps = jobDependencies({ workflowText, scripts });
const root = new URL('../tools/', import.meta.url);
const tools = readdirSync(root).filter((t) => statSync(new URL(t, root)).isDirectory());
const all = Object.keys(deps);
const run = (...changed) => jobsToRun({ changed, deps, tools });

test('the repo-wide jobs always run, and every other job waits for the pick and obeys it', () => {
  const jobs = jobsOf(workflowText);
  for (const id of ['test', 'layout', 'wallet-connect', 'kit', 'changes']) assert.ok(jobs[id] !== undefined, id);
  for (const [id, text] of Object.entries(jobs)) {
    if (ALWAYS.includes(id)) {
      assert.doesNotMatch(text, /^ {4}if:/m, `${id} must always run`);
      continue;
    }
    assert.match(text, /^ {4}needs: changes$/m, `${id} needs the changes job`);
    assert.ok(text.includes(`    if: \${{ contains(fromJSON(needs.changes.outputs.run), '${id}') }}`), `${id} has the wrong if`);
  }
  assert.match(jobs.changes, /node scripts\/ci-changes\.js HEAD\^1 HEAD; else node scripts\/ci-changes\.js; fi/);
  assert.match(jobs.changes, /fetch-depth: 2/);
  assert.match(jobs.changes, /grep -q '\^run=\\\[' "\$GITHUB_OUTPUT" \|\| \{ echo "No job list was written"; exit 1; \}/);
});

test('a push to main, a manual run or no diff runs every job', () => {
  assert.deepEqual(jobsToRun({ changed: [], deps, tools, all: true }), all);
  assert.deepEqual(run(), all);
});

test('any shared file runs every job', () => {
  for (const f of ['site/assets/shell.js', 'scripts/build-site.js', 'package.json', 'package-lock.json', '.github/workflows/ci.yml',
    'tests/families.test.js', 'site/tools.json', 'site/index.html', 'tools/local-chain/src/index.js', 'tools/koilib-fixes/src/index.js',
    'tools/kit/src/chain-read.js', 'site/lib/x.js', 'some-new-top-level.js', 'site/assets/style.css', 'site/contents/index.html', 'site/roadmap/index.html', 'docs/data.json']) {
    assert.deepEqual(run(f), all, f);
  }
});

test('a change inside one tool runs its own job, the jobs whose tests reach it, and the always jobs, and skips the rest', () => {
  const r = run('tools/tip-jar/src/tip.js');
  assert.ok(r.includes('tip-jar'));
  for (const id of ALWAYS) assert.ok(r.includes(id), id);
  assert.ok(!r.includes('local-chain') && !r.includes('evm-fuzz') && !r.includes('book-flour'), r.join(','));
  // escrow's code is used by the gift links and the claims set-up: their jobs run too
  const e = run('tools/escrow/src/escrow.js');
  for (const id of ['escrow', 'gift-links', 'airdrop-claims', 'dao-voting', 'cross-chain-swap', 'evm-fuzz']) assert.ok(e.includes(id), id);
  // a page change runs its tool's job (the page test opens it)
  assert.ok(run('site/gift-links/app.js').includes('gift-links'));
  // the book's pages count as the book site
  assert.ok(run('site/book/book.js').includes('book-app'));
});

test('text-only changes outside the site run only the always jobs (npm test checks the README and docs)', () => {
  assert.deepEqual(run('docs/research/tip-jar.md', 'tools/tip-jar/README.md'), all.filter((id) => deps[id] === null));
});

test('every job that is not always run reaches its own tool, so its own changes always run it', () => {
  for (const [id, d] of Object.entries(deps)) {
    if (d === null) continue;
    assert.ok(d.length > 0, id);
    assert.deepEqual(run(`tools/${d[0]}/src/x.js`).includes(id), true, `${id} via ${d[0]}`);
  }
});

test('review fixes: a page frame or data file of another tool counts, and a moved file counts at both paths', () => {
  // the sign-preview frame imports the transaction explainer, and its page fetches the explainer's examples
  assert.ok(run('tools/tx-explainer/src/explain.js').includes('sign-preview'));
  assert.ok(run('site/tx-explainer/examples.json').includes('sign-preview'));
  // git diff --no-renames lists a moved file at its old and its new path
  assert.match(readFileSync(new URL('../scripts/ci-changes.js', import.meta.url), 'utf8'), /'--name-only', '--no-renames'/);
  assert.ok(run('tools/escrow/src/x.js', 'tools/tip-jar/src/x.js').includes('gift-links'));
});
