// GitHub Actions safety (CLAUDE.md, quality step 2: "unpinned downloads"). A version tag like @v7
// can be moved to other code; a full commit id cannot. Every workflow also starts from read-only
// permissions, never keeps the checkout token, and never runs on pull_request_target (which would
// give strangers' pull requests a token that can write).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const dir = new URL('.github/workflows/', root);
const workflows = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => [`.github/workflows/${f}`, readFileSync(new URL(f, dir), 'utf8')]);
const actions = readdirSync(new URL('tools/', root))
  .map((t) => `tools/${t}/action.yml`)
  .filter((p) => existsSync(new URL(p, root)))
  .map((p) => [p, readFileSync(new URL(p, root), 'utf8')]);

test('there are workflows to check', () => {
  assert.deepEqual(workflows.map(([f]) => f).sort(), ['.github/workflows/ci.yml', '.github/workflows/pages.yml']);
});

// GitHub's terms (2026-12-10, after the account was restricted): Actions here only TEST and PUBLISH this repo's own
// code. No timers, no reading Koinos nodes or other websites, no alert issues. Chain data comes in by pull request;
// where each old scheduled check went is in docs/ops/data-refresh.md.
const NODE_COMMANDS = /npm run (health-board|mana-costs|pool-depth|chain-memory:refresh|token-grades|egg-hunt:eggs|this-week|supporters-wall|sponsor-spots|auto-post|weekly-challenge|[a-z-]+:recheck|[a-z-]+:check-mainnet|token-list:discover|burn-rewards -- --check|governance|rpc-nodes|contract-audit)\b/;
for (const [file, yml] of workflows) {
  test(`${file}: only tests and publishes this repo's own code (no timer, no node reads, no alert issues)`, () => {
    assert.doesNotMatch(yml, /^\s*schedule:/m, 'no scheduled runs');
    assert.doesNotMatch(yml, NODE_COMMANDS, 'no command that reads Koinos nodes');
    assert.doesNotMatch(yml, /api\.koinos\.io|koinosblocks|https?:\/\/(?!github\.com)[a-z0-9.-]+\.[a-z]{2,}\//i, 'no other website');
    assert.doesNotMatch(yml, /issues: write|gh api [^\n]*-X (POST|PATCH)|gh api "repos\/[^"]*\/issues" -f/, 'opens or changes no issues');
  });
}

for (const [file, yml] of [...workflows, ...actions]) {
  test(`${file}: every action is pinned to a full commit id`, () => {
    for (const m of yml.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
      const ref = m[1];
      if (ref.startsWith('./')) continue; // this repo's own action, same commit
      assert.match(ref, /^[A-Za-z0-9-]+\/[A-Za-z0-9._/-]+@[0-9a-f]{40}$/, `${file}: ${ref} is not pinned to a commit id`);
    }
  });
}

for (const [file, yml] of workflows) {
  test(`${file}: read-only by default, no checkout token kept, no pull_request_target`, () => {
    assert.match(yml, /^permissions:\n\s+contents: read\n/m, 'top-level permissions must be contents: read');
    assert.doesNotMatch(yml, /pull_request_target|workflow_run/);
    assert.doesNotMatch(yml, /permissions:\s*write-all|contents:\s*write/);
    const checkouts = [...yml.matchAll(/uses: actions\/checkout@.*\n(\s+with:\n(?:\s{10,}.*\n)*)?/g)];
    for (const c of checkouts) assert.match(c[0], /persist-credentials: false/, `${file}: checkout must not keep the token`);
    // Values a stranger can set must never be pasted into a shell line.
    assert.doesNotMatch(yml, /\$\{\{\s*github\.event\.(issue|pull_request|comment|head_commit|review)/);
  });
}

test('AB-046: the website is published only from a commit that came in through a merged pull request', () => {
  const yml = readFileSync(new URL('.github/workflows/pages.yml', root), 'utf8');
  const gate = yml.slice(yml.indexOf('\n  gate:\n'), yml.indexOf('\n  build:\n'));
  assert.ok(gate.length > 100, 'pages.yml has a gate job');
  assert.match(gate, /permissions:\n\s+contents: read\n\s+pull-requests: read\n/);
  assert.match(gate, /gh api "repos\/\$REPO\/commits\/\$SHA\/pulls"/);
  assert.match(gate, /select\(\.merged_at != null and \.base\.ref == \\"main\\" and \.merge_commit_sha == \\"\$SHA\\"\)/);
  assert.match(gate, /exit 1/);
  assert.doesNotMatch(gate, /actions\/checkout|npm /, 'runs no code from the repo');
  const build = yml.slice(yml.indexOf('\n  build:\n'), yml.indexOf('\n  deploy:\n'));
  assert.match(build, /needs: \[gate, test\]/);
  assert.match(build, /needs\.gate\.result == 'success'/);
  assert.match(yml.slice(yml.indexOf('\n  deploy:\n')), /needs: build/, 'deploy only after build');
});
