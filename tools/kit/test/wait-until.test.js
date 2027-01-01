import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitUntil } from '../testing/wait-until.js';

test('waitUntil asks again until the answer is yes, and says what it waited for when it never is', async () => {
  let asked = 0;
  const page = { evaluate: async (f, arg) => { asked += 1; return f(arg); } };
  assert.equal(await waitUntil(page, async (n) => asked >= n && 'yes', 3), 'yes');
  assert.equal(asked, 3);
  await assert.rejects(waitUntil(page, async () => false, null, { timeout: 60 }), /waited 0\.06 seconds for a yes to: async \(\) => false/);
});

test('no browser test gives waitForFunction an async function: that never waits (use waitUntil)', () => {
  const wrong = [];
  for (const top of ['tools', 'tests']) {
    const folder = fileURLToPath(new URL(`../../../${top}/`, import.meta.url));
    for (const f of readdirSync(folder, { recursive: true })) {
      if (f.endsWith('.js') && /e2e/.test(f) && !/node_modules/.test(f) && /waitForFunction\(\s*async\b/.test(readFileSync(join(folder, f), 'utf8'))) wrong.push(`${top}/${f}`);
    }
  }
  assert.deepEqual(wrong, []);
});
