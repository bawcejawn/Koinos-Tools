// Readable in light and dark mode (2026-12-22): dark mode had white words on a light purple button, and white words on
// pale yellow boxes, on nearly every page. The colours now come in pairs (site/assets/style.css :root); this checks
// every pair has enough contrast in both modes (WCAG AA: 4.5 to 1) and that no pale box is a fixed colour again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../site/assets/style.css', import.meta.url), 'utf8');
const vars = (text) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6});/g)].map((m) => [m[1], m[2]]));
const light = vars(/^:root \{([\s\S]*?)\n\}/m.exec(css)[1]);
const dark = { ...light, ...vars(/@media \(prefers-color-scheme: dark\) \{\s*:root \{([\s\S]*?)\n {2}\}/.exec(css)[1]) };

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const PAIRS = [
  ...['text', 'muted', 'accent', 'good', 'warn', 'bad'].flatMap((w) => ['bg', 'card', 'soft'].map((b) => [w, b])),
  ...['good', 'warn', 'bad'].flatMap((k) => [['text', `${k}-soft`], ['muted', `${k}-soft`], ['accent', `${k}-soft`], [k, `${k}-soft`]]),
  ['text', 'pick'], ['on-accent', 'accent'],
];

for (const [mode, colours] of [['light', light], ['dark', dark]]) {
  test(`${mode} mode: words are readable on every box and button colour`, () => {
    for (const [words, box] of PAIRS) {
      assert.ok(colours[words] && colours[box], `--${words} or --${box} is missing`);
      const c = contrast(colours[words], colours[box]);
      assert.ok(c >= 4.5, `--${words} on --${box} is ${c.toFixed(2)} to 1, needs 4.5`);
    }
    for (const k of ['good', 'warn', 'bad']) assert.ok(contrast('#ffffff', colours[`${k}-fill`]) >= 4.5, `white on --${k}-fill`);
  });
}

test('a button in the accent colour never has fixed white words', () => {
  const wrong = css.split('\n').filter((l) => /background: var\(--accent\)/.test(l) && /(?<![-\w])color: #fff/.test(l));
  assert.deepEqual(wrong, []);
});

test('a pale box either follows the mode or sets its own word colour', () => {
  // a paper (invoices, receipts) is white on purpose; game rows have words of their own or none (site/assets/play.css)
  const allowed = /^\s*\.(paper|garden-week|hunt-clue|clicker-coin|poison-addr|dao-row)/;
  const wrong = css.split('\n').filter((l) => {
    const m = /background: (#[0-9a-fA-F]{6}|#fff)\b/.exec(l);
    if (!m || allowed.test(l)) return false;
    const hex = m[1] === '#fff' ? '#ffffff' : m[1];
    return luminance(hex) > 0.7 && !/(?<![-\w])color:/.test(l);
  });
  assert.deepEqual(wrong, []);
});
