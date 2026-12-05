// No dead links inside the repo: every relative link in a Markdown file or a web page points to a
// file or folder that exists. (Links to other sites are not checked here: tests run offline.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Made when the site is published (pages.yml), so they are not in the repo.
const GENERATED = new Set([
  'site/health-board/data/latest.json',
  'site/health-board/data/history.json',
  'site/mana-calculator/data/costs.json',
]);

// Folders that are generated or downloaded (git-ignored), skipped when there is no git to ask.
const SKIP_DIRS = /(^|\/)(\.git|node_modules|coverage|e2e-cache|local-chain-data|scan-data|holders-data|abi-data|build)$|^site\/lib$|^site\/[a-z-]+\/data$/;

function walk(dir = '', out = []) {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.test(rel)) walk(rel, out);
    } else if (/\.(md|html)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

// The repo's Markdown and HTML files: from git, or, in a copy without git (like the one-paste
// installer's download), by walking the folders.
function listFiles() {
  try {
    return execFileSync('git', ['ls-files', '*.md', '*.html'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    return walk();
  }
}

const files = listFiles();

test('there are files to check', () => {
  assert.ok(files.length > 30);
});

test('without git, walking the folders finds the same files', () => {
  assert.deepEqual(walk().sort(), [...files].sort());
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
