// The starter kit (npm run new-tool) marks every spot a new tool still needs real words or code with
// TODO(new-tool). This test lists them, so a half-made tool cannot be merged: fill each one in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TODO_MARK } from '../tools/kit/scaffold/templates.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', '.git', 'lib', 'out', 'build', 'test-results']);
// The kit itself (its templates hold the marker) and the rules that explain it.
const SKIP_FILES = new Set(['CLAUDE.md', 'tests/new-tool-todos.test.js']);
const SKIP_UNDER = ['tools/kit/'];
const TEXT = /\.(js|mjs|html|css|json|md|yml|yaml|txt)$/;

export function findTodos(root = ROOT) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = relative(root, path).replaceAll('\\', '/');
      if (statSync(path).isDirectory()) {
        if (!SKIP_DIRS.has(name) && !name.endsWith('-data')) walk(path);
        continue;
      }
      if (!TEXT.test(name) || SKIP_FILES.has(rel) || SKIP_UNDER.some((p) => rel.startsWith(p))) continue;
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        if (line.includes(TODO_MARK)) found.push(`${rel}:${i + 1}`);
      });
    }
  };
  walk(root);
  return found;
}

test(`no ${TODO_MARK} left from npm run new-tool`, () => {
  assert.deepEqual(findTodos(), [], `fill these in before merging:\n${findTodos().join('\n')}`);
});
