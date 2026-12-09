// Audit AB-016: on the claims page, "Another node" (typed, or named in a ?node= link) is a test chain only.
// A node that says it is mainnet could vouch for a harmful token while Kondor signs a real claim.
// The browser proof is in e2e/airdrop-claims.e2e.js (a lying node in a link is refused, nothing is signed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../../../site/airdrop-claims/app.js', import.meta.url), 'utf8');

function body(name) {
  const start = app.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, `${name}() not found`);
  let depth = 0;
  for (let i = app.indexOf('{', start); i < app.length; i += 1) {
    if (app[i] === '{') depth += 1;
    if (app[i] === '}' && --depth === 0) return app.slice(start, i + 1);
  }
  return '';
}

for (const fn of ['pickNode', 'setupNode']) {
  test(`${fn}(): a custom node that says it is mainnet is refused before anything is read`, () => {
    const f = body(fn);
    const guard = f.indexOf("if (choice === 'custom' && network === 'mainnet') throw new Error(");
    assert.ok(guard > 0);
    assert.ok(guard < (f.indexOf('CLAIMS_CONTRACTS.mainnet') === -1 ? f.length : f.indexOf('CLAIMS_CONTRACTS.mainnet')), 'refused before the mainnet contract is used');
  });
}
