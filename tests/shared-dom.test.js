// Pages share one el() helper (site/assets/dom.js) instead of each keeping a copy (field test, 2026-12-31).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('../site/', import.meta.url)); // .pathname is no path on Windows
// Pages whose el() works differently on purpose (props that are null or false are left out), and the frozen add-ons.
const OWN_EL = new Set(['token-profile/app.js', 'top-tokens/app.js']);

function pageScripts() {
  const out = [];
  for (const dir of readdirSync(SITE)) {
    if (['lib', 'assets', 'sign-preview', 'book'].includes(dir) || !statSync(join(SITE, dir)).isDirectory()) continue;
    for (const f of readdirSync(join(SITE, dir))) if (f.endsWith('.js')) out.push(`${dir}/${f}`);
  }
  return out;
}

test('no tool page keeps its own copy of el(); they import it from assets/dom.js', () => {
  const copies = pageScripts().filter((f) => !OWN_EL.has(f) && /^function el\(tag, props = \{\}, \.\.\.children\)/m.test(readFileSync(join(SITE, f), 'utf8')));
  assert.deepEqual(copies, []);
});

test('a page that uses el() imports it', () => {
  const missing = pageScripts().filter((f) => {
    const s = readFileSync(join(SITE, f), 'utf8');
    return !OWN_EL.has(f) && /\bel\(/.test(s) && !/^function el\(/m.test(s) && !/import \{[^}]*\bel\b[^}]*\} from '\.\.\/assets\/dom\.js'/.test(s) && !/\bconst el\b|\blet el\b|function el\b/.test(s);
  });
  assert.deepEqual(missing, []);
});

test('el() sets text as text, props as attributes, and skips null, undefined and false children', async () => {
  const made = [];
  const fakeNode = (tag) => ({ tag, attrs: {}, kids: [], className: '', textContent: '', setAttribute(k, v) { this.attrs[k] = String(v); }, append(c) { this.kids.push(c); } });
  globalThis.document = { createElement: (tag) => { const n = fakeNode(tag); made.push(n); return n; } };
  try {
    const { el } = await import('../site/assets/dom.js');
    const node = el('p', { class: 'note', text: '<b>hi</b>', title: 'x' }, null, undefined, false, 'a', 0);
    assert.equal(node.tag, 'p');
    assert.equal(node.className, 'note');
    assert.equal(node.textContent, '<b>hi</b>');
    assert.deepEqual(node.attrs, { title: 'x' });
    assert.deepEqual(node.kids, ['a', 0]);
  } finally {
    delete globalThis.document;
  }
});

test('read-only pages share one node choice, and a typed node must be a plain http(s) address', async () => {
  const copies = pageScripts().filter((f) => /^function nodeUrl\(choice\)/m.test(readFileSync(join(SITE, f), 'utf8')));
  assert.deepEqual(copies, []);
  const { nodeUrl } = await import('../site/assets/node-choice.js');
  assert.equal(nodeUrl('mainnet'), 'https://api.koinos.io');
  assert.equal(nodeUrl('local'), 'http://127.0.0.1:8280');
  assert.equal(nodeUrl('custom', ' https://node.example/ '), 'https://node.example/');
  assert.throws(() => nodeUrl('custom', 'node.example'), /full web address/);
  assert.throws(() => nodeUrl('custom', 'javascript:alert(1)'), /https:\/\/ or http:\/\//);
  assert.throws(() => nodeUrl('custom', 'https://me:pw@node.example'), /user name or password/);
});
