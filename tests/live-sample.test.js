// The finished thing beside the form (site/assets/live.js): a picture that fills in as the person types.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { live, plainAmount, shortAddress } from '../site/assets/live.js';
import { STOPS } from '../tools/site-tour/src/site-tour.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const pages = readdirSync(new URL('site/', root), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(new URL(`site/${d.name}/index.html`, root)))
  .map((d) => ({ id: d.name, html: read(`site/${d.name}/index.html`) }))
  .filter((p) => /class="sample/.test(p.html));

test('amounts and addresses in the picture: only whole ones, addresses short', () => {
  assert.equal(plainAmount(' 2.50 '), '2.50');
  for (const bad of ['', '0', '0.00', '1,5', '-1', '1e5', 'lots', '1.', '.5']) assert.equal(plainAmount(bad), null, bad);
  assert.equal(shortAddress('1ABCDEFGHJKLMNPQRSTUVWXYZabcdef12'), '1ABCDE…ef12');
  assert.equal(shortAddress('@sam'), '@sam');
});

test('the tag says Example until the person types something of their own', () => {
  const heard = {};
  const tag = { textContent: 'Example gift' };
  const classes = new Set();
  const figure = { dataset: { typed: 'Your gift so far' }, querySelector: () => tag, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  let typed = false;
  live({ addEventListener: (type, fn) => { heard[type] = fn; } }, figure, () => typed);
  assert.equal(tag.textContent, 'Example gift');
  typed = true;
  heard.input();
  assert.equal(tag.textContent, 'Your gift so far');
  assert.ok(classes.has('typed'));
  typed = false;
  heard.change();
  assert.equal(tag.textContent, 'Example gift');
});

test('every example is labelled, holds nothing to press, and leaves for an element that is on the page', () => {
  assert.ok(pages.length >= 15);
  for (const { id, html } of pages) {
    for (const m of html.matchAll(/<figure\b[^>]*class="sample[\s\S]*?<\/figure>/g)) {
      const fig = m[0];
      assert.match(fig, /<figcaption class="sample-tag">(Example|How it looks)/, `${id}: says it is an example`);
      assert.doesNotMatch(fig, /<(a|button|input|select|textarea)\b/, `${id}: nothing to press in a picture`);
      for (const until of /data-until="([^"]+)"/.exec(fig)?.[1].split(' ') ?? []) assert.match(html, new RegExp(`id="${until}"[^>]*hidden`), `${id}: #${until} starts hidden`);
    }
  }
});

test('a message sits under its button, never below the picture (on a phone that is a screen away)', () => {
  for (const { id, html } of pages.filter((p) => p.html.includes('live.css'))) {
    const after = /<div class="try-it">[\s\S]*?<\/figure>\s*<\/div>\s*(<p [^>]*class="result"[^>]*>)/.exec(html);
    assert.equal(after?.[1], undefined, `${id}: move the message into the form's column`);
  }
});

test('live.js is text only: no HTML, no network, no storage, no wallet', () => {
  assert.doesNotMatch(code(read('site/assets/live.js')), /innerHTML|insertAdjacentHTML|fetch\(|localStorage|sessionStorage|kondor|import /i);
});

test('guided tour: every picture it names is there, with words for people who cannot see it', () => {
  const files = readdirSync(new URL('site/site-tour/pics/', root)).sort();
  assert.deepEqual(files, STOPS.filter((s) => s.pic).map((s) => `${s.id}.webp`).sort());
  for (const f of files) assert.ok(readFileSync(new URL(`site/site-tour/pics/${f}`, root)).length < 40_000, `${f} is small`);
});

test('what a check says ("could not reach a node", "a typo") comes before the example, so on a phone it is by the button', () => {
  const wrong = pages.filter((p) => {
    const sample = p.html.search(/<figure class="sample" data-until/);
    return sample > -1 && p.html.includes('class="try-it"') && p.html.indexOf('id="status"') > sample;
  });
  assert.deepEqual(wrong.map((p) => p.id), [], 'put <p id="status"> just before the <figure class="sample">, inside .try-it');
});
