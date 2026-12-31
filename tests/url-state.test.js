// Filters, tabs and sorting stay in the address (site/assets/url-state.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withState } from '../site/assets/url-state.js';

const PAGE = 'https://koinos-tools.pages.dev/new-on-koinos/';

test('a choice goes in the address and an empty one leaves it', () => {
  assert.equal(withState(PAGE, { kind: 'token', warnings: true, hours: '' }), `${PAGE}?kind=token&warnings=1`);
  assert.equal(withState(`${PAGE}?kind=token&warnings=1`, { kind: '', warnings: false }), PAGE);
  assert.equal(withState(PAGE, { q: '  a & b=<c>  ' }), `${PAGE}?q=a+%26+b%3D%3Cc%3E`);
  assert.equal(new URL(withState(PAGE, { q: 'x'.repeat(500) })).searchParams.get('q').length, 80);
});

test('everything else in the address stays, also what is after #', () => {
  assert.equal(withState(`${PAGE}?network=local&kind=token#abc=1`, { kind: 'upgrade' }), `${PAGE}?network=local&kind=upgrade#abc=1`);
});

test('every page that keeps a view in its address also reads it back', () => {
  const PAGES = {
    'new-on-koinos': ['kind', 'hours', 'warnings'],
    'token-grades': ['grade', 'q', 'pool', 'sort'],
    'top-tokens': ['q', 'sort', 'dir'],
    glossary: ['q', 'topic'],
    'official-links': ['find'],
    'known-contracts': ['q'],
    'code-cookbook': ['q'],
    'report-scam': ['q'],
    'pool-depth': ['find', 'sort'],
    'address-book': ['job'],
    'swap-quote': ['mode'],
    'wallet-proof': ['tab'],
    names: ['job'],
  };
  for (const [page, names] of Object.entries(PAGES)) {
    const app = readFileSync(new URL(`../site/${page}/app.js`, import.meta.url), 'utf8');
    const kept = app.match(/keepInAddress\(\{([\s\S]*?)\}\)/)?.[1] ?? '';
    for (const name of names) {
      assert.match(kept, new RegExp(`\\b${name}\\b`), `${page} keeps ${name}`);
      assert.match(app, new RegExp(`\\.get\\('${name}'\\)`), `${page} reads ${name}`);
    }
  }
});
