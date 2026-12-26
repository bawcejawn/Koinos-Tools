// The site's look comes from one short scale at the top of site/assets/style.css (docs/page-design.md): before
// 2026-12-26 the pages had about 50 sizes of words and 24 different corners. New rules use the scale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../site/', import.meta.url);
const files = ['assets', ...readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !['assets', 'lib', 'book', 'book-setup', 'sign-preview'].includes(d.name)).map((d) => d.name)]
  .flatMap((dir) => readdirSync(new URL(`${dir}/`, root)).filter((f) => f.endsWith('.css')).map((f) => `${dir}/${f}`));

test('sizes of words up to 2.4rem come from the scale', () => {
  for (const f of files) {
    const css = readFileSync(new URL(f, root), 'utf8');
    const own = [...css.matchAll(/font-size: ([\d.]+)rem/g)].filter((m) => Number(m[1]) !== 1 && Number(m[1]) <= 2.4).map((m) => m[0]);
    assert.deepEqual(own, [], `${f}: use var(--fs-xs) to var(--fs-2xl), or 1rem`);
  }
});

test('corners come from the scale, and words have three weights', () => {
  for (const f of files) {
    const css = readFileSync(new URL(f, root), 'utf8');
    const corners = [...css.matchAll(/border-radius: ([\d.]+)(px|rem)(?=[;}])/g)].filter(([, n, unit]) => {
      const px = unit === 'rem' ? n * 16 : Number(n);
      return px >= 5 && px < 30;
    }).map((m) => m[0]);
    assert.deepEqual(corners, [], `${f}: use var(--r) for controls, var(--r-card) for boxes, 999px for round`);
    assert.deepEqual([...css.matchAll(/font-weight: (\d+)/g)].map((m) => m[1]).filter((w) => !['400', '600', '700'].includes(w)), [], f);
  }
});

test('every token used in a stylesheet is set in style.css or in that file', () => {
  const shared = readFileSync(new URL('assets/style.css', root), 'utf8');
  for (const f of files) {
    const css = readFileSync(new URL(f, root), 'utf8');
    for (const [, name] of css.matchAll(/var\((--(?:r|fs|page|float)[a-z0-9-]*)/g)) assert.ok(shared.includes(`${name}:`) || css.includes(`${name}:`), `${f}: ${name}`);
  }
});
