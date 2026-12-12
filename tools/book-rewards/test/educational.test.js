// BUN and FLOUR are educational demo tokens (Carl, 2026-12-11). Their sealed code keeps one known limit (audit
// AB-126: the FLOUR owner can mark any contract as a taxed pool). AB-025 does not hold: the chain tests show another
// contract can't use a holder's signature to move them. Every page says so plainly and never calls them "proven".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const BUN = '3083ff7b5bd4948d29e6c17755e00d091def3985fb4e75cd80073938080d451b';
const FLOUR = '5e6b4ff03bf92007d3a7c2d6b93a211ab951b42ddb4d410704a5b255327a417e';

test('the token list labels BUN and FLOUR educational demo tokens and states their limits', () => {
  const list = JSON.parse(read('site/token-list/mainnet.json'));
  for (const [sha, limits] of [[BUN, [/only a transaction its holder signs, or an allowance they gave, moves their BUN/]], [FLOUR, [/picks which contracts count as taxed pools/]]]) {
    const t = list.codeTemplates.find((c) => c.codeSha256 === sha);
    assert.ok(t, sha);
    assert.match(t.name, /educational demo/);
    assert.match(t.note, /^Educational demo token/);
    assert.match(t.note, /no promised value/);
    for (const l of limits) assert.match(t.note, l);
    assert.doesNotMatch(`${t.name} ${t.note}`, /proven|no freeze/i);
  }
});

test('the set-up page and the book label them educational and never call them proven', () => {
  const setup = read('site/book-setup/index.html');
  assert.match(setup, /id="demo-limits"[^>]*><strong>Educational demo tokens\.<\/strong>/);
  assert.match(setup, /move only by a transaction that holder signs or an allowance they gave/);
  assert.match(setup, /choose which contracts count as taxed pools/);
  const visible = (src) => [...src.matchAll(/(['`])((?:(?!\1).)*)\1/g)].map((m) => m[2]).join('\n');
  assert.doesNotMatch(visible(read('site/book-setup/app.js')), /\bproven\b/i, 'no "proven" in page text');
  assert.doesNotMatch(setup.replace(/<!--[\s\S]*?-->/g, ''), /\bproven\b/i);
  const actions = read('site/book/actions.js');
  assert.match(actions, /an educational demo coin with no promised value/);
  assert.match(actions, /a transaction you sign can send your BUN and FLOUR/);
  assert.match(read('site/book/book.js'), /Real on Koinos \(demo coins\)/);
});
