// Hidden BUN airdrops (Carl, 2026-12-07): each of BUN's bigger drops hides on a different Koinos Tools page as a
// small link to the book with ?egg=<code>; the book shows a claim box for a known code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { AIRDROPS, EGGS } from '../site/book/ledger.js';
import { MAINNET, realDrop } from '../site/book/real.js';
import { BOOK_TOKENS } from '../tools/book-rewards/src/rewards.js';

const site = new URL('../site/', import.meta.url);
const pagesWithEgg = (code) => readdirSync(site, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'book' && existsSync(new URL(`${d.name}/index.html`, site)))
  .filter((d) => readFileSync(new URL(`${d.name}/index.html`, site), 'utf8').includes(`?egg=${code}"`))
  .map((d) => d.name);

test('three hidden BUN drops: 20, 30 and 50, each a real BUN drop the story does not give', () => {
  assert.deepEqual(Object.values(EGGS).map((e) => e.amount), [20n, 30n, 50n]);
  const story = new Set(Object.values(AIRDROPS).filter((a) => !a.egg && a.token === 'BUN').map((a) => a.drop));
  for (const [code, e] of Object.entries(EGGS)) {
    assert.match(code, /^[a-z]+(-[a-z]+)*$/);
    assert.equal(e.token, 'BUN');
    assert.ok(!story.has(e.drop), `${code}: not also in the story`);
    const real = BOOK_TOKENS.BUN.drops.find((d) => d.id === e.drop);
    assert.equal(BigInt(real.amount), e.amount * 10n ** 8n, `${code}: same amount as on chain`);
    assert.equal(Boolean(e.onlyHolders), real.needs_balance > 0n, `${code}: holders rule matches the chain`);
    assert.ok(realDrop(AIRDROPS[`egg-${code}`], { ...MAINNET, sponsor: '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir' }), `${code}: can be claimed for real once a sponsor is named`);
  }
  assert.ok(!Object.values(AIRDROPS).some((a) => a.token === 'BUN' && a.drop === 'welcome'), 'BUN welcome 100 stays unused (Carl, 2026-12-07)');
});

test('each egg hides on exactly one tools page, inside a fold, and pages differ', () => {
  const seen = new Set();
  for (const code of Object.keys(EGGS)) {
    const found = pagesWithEgg(code);
    assert.equal(found.length, 1, `${code} is on one page: ${found}`);
    assert.ok(!seen.has(found[0]), 'a different page for each');
    seen.add(found[0]);
    const html = readFileSync(new URL(`${found[0]}/index.html`, site), 'utf8');
    const at = html.indexOf(`?egg=${code}"`);
    assert.ok(html.lastIndexOf('<details', at) > html.lastIndexOf('</details>', at), `${code}: inside a <details> fold`);
    assert.match(html.slice(html.lastIndexOf('<a', at), html.indexOf('</a>', at)), /href="https:\/\/sams-koinos-book\.github\.io\/\?egg=[a-z-]+" target="_blank" rel="noopener"/);
  }
});

test('the book shows the egg box only for a known code', () => {
  const book = readFileSync(new URL('book/book.js', site), 'utf8');
  assert.match(book, /Object\.hasOwn\(Ledger\.EGGS, code\)/);
  const actions = readFileSync(new URL('book/actions.js', site), 'utf8');
  assert.match(actions, /Object\.hasOwn\(Ledger\.EGGS, code\) \? AIRDROPS\[id\] : null/);
});
