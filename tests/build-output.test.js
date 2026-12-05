// Built contract code and test builds are made by CI from the pinned compilers, never committed (CLAUDE.md:
// generated files go in a git-ignored folder). A committed build can silently disagree with its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

test('no build output is committed', (t) => {
  let files;
  try {
    files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  } catch {
    t.skip('git is not available');
    return;
  }
  const built = files.filter((f) => /^tools\/[^/]+\/(contract|evm)\/(build|node_modules|cache|artifacts)\//.test(f) || /\.wasm$/.test(f));
  assert.deepEqual(built, []);
});
