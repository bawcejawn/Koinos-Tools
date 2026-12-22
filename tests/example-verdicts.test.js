// An example answer shown beside an empty box must never be taken for the person's own (Carl's page design, 2026-12-21):
// every one says it is an example, in the page's own HTML, and leaves once there is a real answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const site = new URL('../site/', import.meta.url);
const SAFETY = ['address-book', 'allowances', 'contract-safety', 'official-links', 'token-list', 'tx-explainer', 'wallet-scanner'];

test('every example answer is labelled as an example, and leaves when the real one shows', () => {
  let seen = 0;
  for (const dir of readdirSync(site)) {
    const file = new URL(`${dir}/index.html`, site);
    if (!existsSync(file)) continue;
    const html = readFileSync(file, 'utf8');
    for (const [, attrs, body] of html.matchAll(/<figure class="sample"([^>]*)>([\s\S]*?)<\/figure>/g)) {
      seen += 1;
      assert.match(body, /^\s*<figcaption class="sample-tag">Example, not /, `${dir}: the label comes first`);
      assert.match(attrs, /aria-label="An example answer, not /, dir);
      const until = attrs.match(/data-until="([\w-]+)"/)?.[1];
      assert.ok(until, `${dir}: data-until`);
      assert.match(html, new RegExp(`id="${until}"[^>]* hidden`), `${dir}: #${until} starts hidden`);
    }
  }
  assert.ok(seen >= SAFETY.length);
});

test('the safety pages with an empty box show an example verdict, and never a calm one', () => {
  for (const id of SAFETY) {
    const html = readFileSync(new URL(`${id}/index.html`, site), 'utf8');
    const big = html.match(/<figure class="sample"[\s\S]*?<p class="sample-big( [a-z]+)?">/);
    assert.ok(big, `${id}: an example`);
    assert.match(big[1] ?? '', /bad|warn/, `${id}: the example shows a warning, so nobody reads a green answer before checking`);
  }
});
