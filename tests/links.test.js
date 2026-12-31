// No dead links inside the repo: every relative link in a Markdown file or a web page points to a
// file or folder that exists. (Links to other sites are not checked here: tests run offline.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES as DIG_FILES } from '../tools/dig-game/src/server.js';
import { LIBS as STARTER_LIBS } from '../tools/starter-app/template/serve.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Made when the site is published (pages.yml), so they are not in the repo.
const GENERATED = new Set([
  'site/health-board/data/latest.json',
  'site/health-board/data/history.json',
  'site/mana-calculator/data/costs.json',
  'site/pool-depth/data/latest.json',
  'site/pool-depth/data/history.json',
  'site/this-week/data/week.json',
  'site/new-on-koinos/feed.xml', // npm run search-previews -- feeds, in pages.yml
  'site/this-week/feed.xml',
]);

// Files in the repo. Without git (the one-paste installer's downloaded copy has no .git folder),
// walk the folders instead, skipping what git ignores.
const SKIP = new Set(['.git', 'node_modules', 'local-chain-data', 'lib']);
function listFiles() {
  try {
    return execFileSync('git', ['ls-files', '*.md', '*.html'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    const found = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP.has(entry.name) || (entry.name === 'lib' && relative(ROOT, path) !== join('site', 'lib'))) walk(path);
        } else if (/\.(md|html)$/.test(entry.name)) {
          found.push(relative(ROOT, path).replaceAll('\\', '/'));
        }
      }
    };
    walk(ROOT);
    return found;
  }
}
const files = listFiles();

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
      let target = normalize(join(dirname(file), decodeURIComponent(path))).replaceAll('\\', '/');
      // Pocket Signer's page is published at the root of its own site (tools/pocket-signer/src/export.js):
      // its assets/ and lib/ come from site/assets/ and site/lib/ there.
      if (file.startsWith('tools/pocket-signer/app/')) target = target.replace(/^tools\/pocket-signer\/app\/(assets|lib)\//, 'site/$1/');
      // The starter app's lib/ files are served from its node_modules (tools/starter-app/template/serve.js LIBS).
      const starterLib = target.replace(/^tools\/starter-app\/template\//, '');
      if (file.startsWith('tools/starter-app/template/') && Object.hasOwn(STARTER_LIBS, starterLib)) target = STARTER_LIBS[starterLib];
      // The Big Dig's server serves its page's files under these names (tools/dig-game/src/server.js FILES).
      if (file === 'tools/dig-game/app/index.html') target = Object.hasOwn(DIG_FILES, path) ? DIG_FILES[path][0] : `not served: ${path}`;
      if (target.startsWith('site/lib/') || GENERATED.has(target)) continue; // built by npm run build:site / pages.yml
      if (!existsSync(join(ROOT, target))) dead.push(`${file}: ${link}`);
    }
  }
  assert.deepEqual(dead, []);
});

test('AB-129: no page or list sends people to a retired address (the old github.io sites)', () => {
  // The GitHub account is ours again (2026-12-12), so github.com/bawcejawn links are fine; the github.io sites are not.
  const RETIRED_TEXT = /https?:\/\/(?:bawcejawn|sams-koinos-book|pocket-signer)\.github\.io/i;
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return ['lib', 'node_modules'].includes(e.name) ? [] : walk(p);
    return /\.(html|js|json)$/.test(e.name) ? [p] : [];
  });
  // Pinned links (a /blob/<commit> or /tree/<commit>) stay: nobody can make a commit with the same id. The frozen
  // sign-preview v1 file keeps its old comment (its bytes are pinned by apps' SRI hashes).
  const allowed = new Set(['site/sign-preview/v1/preview.js', 'site/book/book.css', 'tools/official-links/src/official-links.js']);
  const toolCode = readdirSync(join(ROOT, 'tools')).flatMap((t) => ['src', 'data'].map((d) => join(ROOT, 'tools', t, d)).filter((d) => existsSync(d)));
  for (const file of [...walk(join(ROOT, 'site')), ...toolCode.flatMap(walk)]) {
    const rel = relative(ROOT, file).replaceAll('\\', '/'); // Windows gives back-slashes; the names below use /
    if (allowed.has(rel)) continue;
    let text = readFileSync(file, 'utf8');
    // comments may name the old addresses (to say they are gone)
    if (rel.endsWith('.js')) text = text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    // a source record names its repo, and the page links it only at the record's pinned commit
    if (rel.startsWith('site/source-verification/records/')) {
      const r = JSON.parse(text);
      if (r.source?.repo) assert.match(r.source.commit, /^[0-9a-f]{40}$/, rel);
      text = text.replace(/"repo": "[^"]*"/g, '');
    }
    assert.doesNotMatch(text, RETIRED_TEXT, rel);
  }
});
