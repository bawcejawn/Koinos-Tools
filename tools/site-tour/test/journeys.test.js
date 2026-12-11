// Journeys (item 135): every step is a live tool, links are well formed, bad links are refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOURNEYS, journeyFromLink, stepHref, stepName } from '../src/journeys.js';

const tools = JSON.parse(readFileSync(new URL('../../../site/tools.json', import.meta.url), 'utf8')).tools;

test('five journeys, short, unique ids, every step a live tool with a plain "do" line', () => {
  assert.deepEqual(JOURNEYS.map((j) => j.id), ['safe', 'token', 'paid', 'community', 'build']);
  for (const j of JOURNEYS) {
    assert.match(j.id, /^[a-z]{1,20}$/);
    assert.ok(j.steps.length >= 3 && j.steps.length <= 7, j.id);
    assert.ok(j.title && j.for && j.icon, j.id);
    assert.equal(new Set(j.steps.map((s) => s.tool)).size, j.steps.length, `${j.id}: a tool twice`);
    for (const [i, s] of j.steps.entries()) {
      assert.equal(stepHref(j, i, tools), `../${tools.find((t) => t.id === s.tool).page}/?journey=${j.id}.${i + 1}`);
      assert.ok(s.do.split(/\s+/).length <= 22, `${j.id}.${i + 1} is too long`);
      assert.ok(stepName(j, i, tools));
    }
  }
});

test('links: ?journey=<id>.<n>, or just <id> for step 1; anything else is ignored', () => {
  assert.equal(journeyFromLink('safe.2').index, 1);
  assert.equal(journeyFromLink('token').index, 0);
  assert.equal(journeyFromLink('build.6').journey.id, 'build');
  for (const bad of ['', 'safe.0', 'safe.9', 'nope.1', 'safe.1.2', '<b>', null, 'SAFE.1']) assert.equal(journeyFromLink(bad), null, String(bad));
});

test('a step that is not live is refused', () => {
  const j = { id: 'x', steps: [{ tool: 'mana-sponsor', do: 'x' }] };
  assert.throws(() => stepHref(j, 0, tools), /not live/);
  assert.throws(() => stepHref(j, 3, tools), /no step 4/);
});

test('the bar only loads on pages opened as a journey step, and is text only', () => {
  const shell = readFileSync(new URL('../../../site/assets/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /has\('journey'\)\) import\('\.\/journey-bar\.js'\)/);
  const bar = readFileSync(new URL('../../../site/assets/journey-bar.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bar, /innerHTML|insertAdjacentHTML|fetch\(|localStorage|sessionStorage/);
});
