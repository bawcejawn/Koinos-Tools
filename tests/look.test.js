// The colours of the look (site/assets/look.css) can be read by everyone: every pair of words and background has a contrast of
// at least 4.5 to 1 (WCAG AA), in light and in dark mode, for all twelve categories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { GROUPS } from '../site/assets/topics.js';

const css = readFileSync(new URL('../site/assets/look.css', import.meta.url), 'utf8');
const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const vars = (line) => Object.fromEntries([...line.matchAll(/(--[a-z-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const lines = (id) => css.split('\n').filter((l) => l.includes(`[data-cat="${id}"] {`)).map(vars);
const root = css.split('\n').filter((l) => /:root \{ --bg|\{ :root \{ --bg/.test(l)).map(vars);

test('every category: words on its colour, its colour as words, muted words on its pale box', () => {
  assert.equal(root.length, 2, 'light and dark');
  for (const g of GROUPS) {
    const [day, night] = lines(g.id);
    const pairs = [
      ['words on the colour', day['--cat-on'], day['--cat']], ['words on its shaded side', day['--cat-on'], day['--cat-d']],
      ...[[day, root[0], 'light'], [{ ...day, ...night }, root[1], 'dark']].flatMap(([c, r, mode]) => [
        [`${mode}: links`, c['--accent'], r['--bg']], [`${mode}: links on the pale box`, c['--accent'], c['--soft']],
        [`${mode}: words on the pale box`, r['--text'], c['--soft']], [`${mode}: small words on the pale box`, r['--muted'], c['--soft']],
      ]),
    ];
    for (const [what, a, b] of pairs) assert.ok(contrast(a, b) >= 4.5, `${g.id}, ${what}: ${contrast(a, b).toFixed(2)} (${a} on ${b})`);
  }
});

test('answer panels and project spots: words on their colours', () => {
  let n = 0;
  for (const [, body] of css.matchAll(/\{([^{}]*)\}/g)) {
    const v = vars(body);
    for (const [bg, on] of [['--p', '--po'], ['--pd', '--po'], ['--s', '--so'], ['--sd', '--so']]) {
      if (!v[bg]) continue;
      n += 1;
      assert.ok(contrast(v[bg], v[on] ?? (bg.startsWith('--s') ? '#1b1d3a' : '#ffffff')) >= 4.5, `${bg} ${v[bg]}`);
    }
  }
  assert.ok(n > 15);
});

test('the font is ours, with its licence next to it, and nothing is loaded from another site', () => {
  assert.match(css, /src: url\("fonts\/rubik\.woff2"\)/);
  assert.doesNotMatch(css, /https?:|@import/);
  assert.deepEqual(readdirSync(new URL('../site/assets/fonts/', import.meta.url)).sort(), ['OFL.txt', 'rubik.woff2']);
});

test('calm and readable (Carl, 2026-12-31): no glaring category colour, no small text under 14 pixels', () => {
  // How strong a colour is (OKLCH chroma): the first look went up to 0.20, which Carl found too bright.
  const strength = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [0.41222 * r + 0.53633 * g + 0.05145 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.28172 * g + 0.62998 * b].map(Math.cbrt);
    return Math.hypot(1.978 * l - 2.42859 * m + 0.45059 * s, 0.0259 * l + 0.78277 * m - 0.80868 * s);
  };
  for (const g of GROUPS) {
    const [day] = lines(g.id);
    for (const c of ['--cat', '--cat-d']) assert.ok(strength(day[c]) < 0.18, `${g.id} ${c} ${day[c]}: ${strength(day[c]).toFixed(3)}`);
  }
  assert.ok(strength(lines('pay')[0]['--cat']) < 0.15, 'Pay and get paid, the one he named');
  const size = (name) => Number(css.match(new RegExp(`--fs-${name}: ([.\\d]+)rem`))[1]) * 16;
  assert.ok(size('xs') >= 14 && size('sm') >= 15);
});
