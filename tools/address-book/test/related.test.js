// "More about this address": the tools that fit a wallet, a contract or a token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { relatedTools } from '../src/related.js';

const pages = (list) => list.map((t) => t.page);

test('a plain wallet gets the wallet tools', () => {
  assert.deepEqual(pages(relatedTools({ contract: { isContract: false } })), ['wallet-scanner', 'wallet-history', 'portfolio', 'allowances']);
});

test('a listed token gets the token tools first, then the contract tools', () => {
  const r = relatedTools({ contract: { isContract: true }, token: { symbol: 'KOIN', tier: 'verified' } });
  assert.deepEqual(pages(r), ['token-report-card', 'token-holders', 'contract-safety', 'known-contracts', 'wallet-history']);
  assert.equal(r[0].param, 'token');
});

test('an unlisted contract gets the contract tools and an "if it is a token" report card', () => {
  const r = relatedTools({ contract: { isContract: true }, token: null });
  assert.deepEqual(pages(r), ['contract-safety', 'known-contracts', 'wallet-history', 'token-report-card']);
  assert.match(r.at(-1).text, /If it is a token/);
});

test('when the check could not tell, the safe first steps for either', () => {
  assert.deepEqual(pages(relatedTools({ contract: { error: 'busy' } })), ['wallet-scanner', 'wallet-history', 'contract-safety']);
  assert.deepEqual(pages(relatedTools(null)), ['wallet-scanner', 'wallet-history', 'contract-safety']);
});

test('every linked page exists', () => {
  const all = [
    ...relatedTools({ contract: { isContract: false } }),
    ...relatedTools({ contract: { isContract: true }, token: { symbol: 'X' } }),
  ];
  for (const t of all) assert.ok(existsSync(new URL(`../../../site/${t.page}/index.html`, import.meta.url)), t.page);
});
