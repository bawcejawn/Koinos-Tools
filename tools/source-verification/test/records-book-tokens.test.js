// BUN and FLOUR (the picture book's tokens on mainnet) have source records (walk-through, 2026-12-16): their report
// cards said "nobody has checked the code". The fingerprints are the ones the build must give (contract/wasm.sha256)
// and the ones the upgrade watch list read from mainnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordProblems } from '../src/verify.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

for (const [token, address, folder] of [
  ['BUN', '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc', 'tools/book-rewards/contract'],
  ['FLOUR', '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb', 'tools/book-flour/contract'],
]) {
  test(`${token}: a source record for the code it runs on mainnet`, () => {
    const sha = read(`${folder}/wasm.sha256`).trim();
    const watch = JSON.parse(read('site/upgrade-transparency/watchlist.json'));
    assert.match(JSON.stringify(watch), new RegExp(`"address":"${address}"[^}]*"codeSha256":"${sha}"`), 'mainnet fingerprint = build fingerprint');
    const record = JSON.parse(read(`site/source-verification/records/${sha}.json`));
    if (token === 'FLOUR') assert.match(record.description, /owner/, 'FLOUR has an owner: the record says so');
    assert.deepEqual(recordProblems(record), []);
    assert.equal(record.codeSha256, sha);
    assert.equal(record.build.workdir, folder);
    assert.ok(record.build.output.startsWith(`${folder}/build/`));
    assert.deepEqual(record.deployments, [{ network: 'mainnet', address }]);
    assert.match(record.source.repo, /^https:\/\/github\.com\/bawcejawn\/Koinos-Tools$/);
    const index = JSON.parse(read('site/source-verification/records/index.json'));
    assert.ok(index.records.some((r) => r.codeSha256 === sha));
  });
}
