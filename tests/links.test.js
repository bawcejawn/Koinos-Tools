// No dead links inside the repo: every relative link in a Markdown file or a web page points to a
// file or folder that exists. (Links to other sites are not checked here: tests run offline.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Made when the site is published (pages.yml), so they are not in the repo.
const GENERATED = new Set([
  'site/health-board/data/latest.json',
  'site/health-board/data/history.json',
  'site/mana-calculator/data/costs.json',
]);

// The repo's own .md and .html files. A copy without git (the one-paste installer downloads a zip)
// is walked instead, skipping installed packages, built files and local data.
const SKIP = new Set(['.git', 'node_modules', 'lib', 'local-chain-data', 'abi-data']);
function walk(dir, out = []) {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (d.isDirectory()) {
      if (!SKIP.has(d.name) && !d.name.startsWith('.')) walk(join(dir, d.name), out);
    } else if (/\.(md|html)$/.test(d.name)) out.push(relative(ROOT, join(dir, d.name)).replaceAll('\\', '/'));
  }
  return out;
}
function repoFiles() {
  try {
    return execFileSync('git', ['ls-files', '*.md', '*.html'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    return walk(ROOT);
  }
}
const files = repoFiles();

test('there are files to check', () => {
  assert.ok(files.length > 30);
});

test('every relative link points to something that exists', () => {
  const dead = [];
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const links = file.endsWith('.md')
      ? [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1])
      : [...text.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const link of links) {
      if (/^([a-z]+:|#|\/\/)/i.test(link) || /[<{]/.test(link)) continue;
      const path = link.split('#')[0].split('?')[0];
      if (!path) continue;
      const target = normalize(join(dirname(file), decodeURIComponent(path))).replaceAll('\\', '/');
      if (target.startsWith('site/lib/') || GENERATED.has(target)) continue; // built by npm run build:site / pages.yml
      if (!existsSync(join(ROOT, target))) dead.push(`${file}: ${link}`);
    }
  }
  assert.deepEqual(dead, []);
});

test('without git, the same files are found by walking the folders', () => {
  const walked = new Set(walk(ROOT));
  for (const f of files) if (!f.startsWith('.')) assert.ok(walked.has(f), f);
});
