// Built contract code and test builds are made by CI from the pinned compilers, never committed (CLAUDE.md:
// generated files go in a git-ignored folder). A committed build can silently disagree with its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// Carl's live Mana Station code (template /3, rebuilt from commit 9434f48; the same fingerprint as on mainnet at
// 18VkxffUCmCc23zS51mkrbijn7ibLNZXHN), for test:upgrade-rule's /3 -> newest upgrade.
const PINNED_FIXTURES = {
  'tools/mana-sponsor/e2e/fixtures/mana-sponsor-v3.wasm': 'd4533ced21d504f6dc047e322b73fbef7b4d234311b181728f8ff4d7df821261',
};

test('no build output is committed', (t) => {
  let files;
  try {
    files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  } catch {
    t.skip('git is not available');
    return;
  }
  const built = files.filter((f) => /^tools\/[^/]+\/(contract|evm)\/(build|node_modules|cache|artifacts)\//.test(f) || /\.wasm$/.test(f))
    .filter((f) => !Object.hasOwn(PINNED_FIXTURES, f));
  assert.deepEqual(built, []);
  // The one exception: code that is LIVE on mainnet, kept so a test can upgrade exactly it. It can't drift from its
  // source: it is pinned to the fingerprint of the code on chain, which no rebuild may change.
  for (const [f, sha] of Object.entries(PINNED_FIXTURES)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(`../${f}`, import.meta.url))).digest('hex'), sha, f);
  }
});
