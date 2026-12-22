// scripts/contracts-go-live.js: putting the three upgradeable contracts' mainnet addresses into the site is one
// command, checked before anything is written (2026-12-22). Runs on a copy of the files it changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { CONTRACTS, apply, plan } from '../scripts/contracts-go-live.js';
import { validateWatchlist } from '../tools/upgrade-transparency/src/upgrades.js';
import { UPGRADERS } from '../tools/kit/src/upgrade.js';

const FILES = [
  'tools/airdrop-claims/src/claims.js', 'tools/gift-links/src/gifts.js', 'tools/egg-hunt/src/egg-hunt.js', 'site/egg-hunt/eggs.json',
  'docs/ops/keys-and-addresses.md', 'docs/mainnet-readiness.md', 'site/upgrade-transparency/watchlist.json',
];
const addr = () => new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress();
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'go-live-'));
  for (const f of FILES) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    cpSync(new URL(`../${f}`, import.meta.url), join(dir, f));
  }
  return dir;
};

test('main has none of the three addresses yet, so the script fits every file', () => {
  const dir = copy();
  try {
    const a = { claims: addr(), gifts: addr(), eggs: addr() };
    const changed = apply(plan(a, { date: '2026-12-22' }), { root: dir });
    assert.deepEqual(new Set(changed), new Set(FILES));
    const read = (f) => readFileSync(join(dir, f), 'utf8');
    assert.match(read('tools/airdrop-claims/src/claims.js'), new RegExp(`CLAIMS_CONTRACTS = Object.freeze\\(\\{ mainnet: '${a.claims}' \\}\\)`));
    assert.match(read('tools/gift-links/src/gifts.js'), new RegExp(`DEPLOYMENTS = Object.freeze\\(\\{ mainnet: '${a.gifts}' \\}\\)`));
    assert.match(read('tools/egg-hunt/src/egg-hunt.js'), new RegExp(`BASKETS = Object.freeze\\(\\{ mainnet: '${a.eggs}' \\}\\)`));
    assert.equal(JSON.parse(read('site/egg-hunt/eggs.json')).basket, a.eggs);
    const keys = read('docs/ops/keys-and-addresses.md');
    for (const x of Object.values(a)) assert.match(keys, new RegExp(`\`${x}\` .* live since 2026-12-22 \\|`));
    assert.doesNotMatch(keys, /waiting for your upload \|\n.*waiting for your upload \|\n.*waiting for your upload/);
    const ready = read('docs/mainnet-readiness.md');
    for (const x of Object.values(a)) assert.match(ready, new RegExp(`\\*\\*live\\*\\* at \`${x}\``));
    const wl = JSON.parse(read('site/upgrade-transparency/watchlist.json'));
    assert.deepEqual(validateWatchlist(wl), []);
    const w = wl.contracts.find((c) => c.address === a.claims);
    assert.equal(w.known.codeSha256, CONTRACTS.claims.sha);
    // a second run finds nothing to change and writes nothing
    assert.throws(() => apply(plan(a, { date: '2026-12-22' }), { root: dir }), /exactly once.*Nothing was written/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one contract at a time works too', () => {
  const dir = copy();
  try {
    const gifts = addr();
    const changed = apply(plan({ gifts }), { root: dir });
    assert.ok(changed.includes('tools/gift-links/src/gifts.js'));
    assert.ok(!changed.includes('tools/airdrop-claims/src/claims.js'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses typos, wallets, the same address twice and nothing at all, before writing', () => {
  const good = addr();
  assert.throws(() => plan({}), /at least one/);
  assert.throws(() => plan({ claims: `${good.slice(0, -1)}${good.endsWith('a') ? 'b' : 'a'}` }), /check letters/);
  assert.throws(() => plan({ claims: UPGRADERS.mainnet }), /Carl's wallets/);
  assert.throws(() => plan({ gifts: '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY' }), /Carl's wallets/);
  assert.throws(() => plan({ claims: good, gifts: good }), /given twice/);
  assert.throws(() => plan({ claims: good }, { date: '22/12/2026' }), /YYYY-MM-DD/);
});
