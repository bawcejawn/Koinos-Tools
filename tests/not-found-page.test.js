// Cloudflare Pages treats a site with no top-level 404.html as a single-page app: every missing
// address answers 200 with the home page. Pages that look up an optional file (a source
// verification record, the supporters wall, the sponsor list) then read HTML where they expect
// JSON and say "the record list is damaged" instead of "no record". Found live on 2026-12-16.
// site/404.html makes Cloudflare answer a real 404, the way the local server (scripts/serve.js) does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../site/404.html', import.meta.url));

test('the site has a top-level 404.html, so a missing file is a real 404 on Cloudflare Pages', () => {
  assert.ok(existsSync(file), 'site/404.html is missing');
});

test('404.html works at any depth: every link and asset is from the site root, and it runs no script', () => {
  const html = readFileSync(file, 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 3);
  for (const ref of refs) assert.match(ref, /^\//, `${ref} must start with / (the page is shown at any address)`);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /href="\/"/, 'links home');
});
