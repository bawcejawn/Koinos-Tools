// The shipped data files: valid, in step with the token list, and fully recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SYSTEM_NAMES, addressBytes, validateNotices, validateWatchlist } from '../src/upgrades.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const watchlist = read('site/upgrade-transparency/watchlist.json');
const notices = read('site/upgrade-transparency/notices.json');
const tokens = read('site/token-list/mainnet.json');

test('the watch list and the notices follow the standard', () => {
  assert.deepEqual(validateWatchlist(watchlist), []);
  assert.deepEqual(validateNotices(notices), { errors: [], warnings: [] });
  assert.equal(watchlist.network, 'mainnet');
  assert.equal(notices.chainId, watchlist.chainId);
  assert.equal(watchlist.chainId, tokens.chainId);
});

test('every address on the watch list and in the notices passes its checksum', async () => {
  for (const c of watchlist.contracts) await addressBytes(c.address);
  for (const n of notices.notices) if (n.contract) await addressBytes(n.contract);
});

test('every verified Koinos token is watched, under its own symbol', () => {
  const watched = new Map(watchlist.contracts.map((c) => [c.address, c]));
  for (const t of tokens.tokens.filter((x) => (x.tier ?? 'verified') === 'verified')) {
    const c = watched.get(t.address);
    assert.ok(c, `${t.symbol} ${t.address} is not on the watch list`);
    assert.ok(c.name.startsWith(t.symbol), `${t.symbol}: named ${c.name}`);
  }
});

test('every watched contract has a recorded state, and system contracts have their name', () => {
  for (const c of watchlist.contracts) {
    assert.notEqual(c.known, null, `${c.name} has nothing recorded yet: run npm run upgrades:recheck`);
    assert.equal(c.known.system, c.group === 'system', `${c.name}: group and system flag disagree`);
    if (c.systemName) assert.ok(SYSTEM_NAMES.includes(c.systemName), `${c.name}: systemName`);
  }
});

test('a notice that names a fingerprint with a verification record points at the same source', () => {
  for (const n of notices.notices) {
    const sha = n.to?.codeSha256;
    const file = new URL(`site/source-verification/records/${sha}.json`, root);
    if (!sha || !existsSync(file)) continue;
    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.ok(n.links.source?.includes(record.source.commit), `${n.id}: links.source should name commit ${record.source.commit}`);
  }
});

test('where the token list also records a code fingerprint, the two files agree', () => {
  const watched = new Map(watchlist.contracts.map((c) => [c.address, c]));
  for (const t of tokens.tokens) {
    const c = watched.get(t.address);
    if (!c || !t.codeSha256) continue;
    assert.equal(c.known.codeSha256, t.codeSha256, `${t.symbol}: token list and watch list disagree`);
  }
});
