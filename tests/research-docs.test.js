import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const researchFiles = readdirSync(new URL('docs/research/', root)).filter((f) => f.endsWith('.md'));

// Koinos addresses (base58, start with 1) and Ethereum addresses (0x + 40 hex).
const KOINOS_ADDRESS = /(?<![0-9A-Za-z])1[1-9A-HJ-NP-Za-km-z]{25,34}(?![0-9A-Za-z])/;
const ETH_ADDRESS = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;

export function findAddresses(text) {
  return [KOINOS_ADDRESS, ETH_ADDRESS].map((re) => text.match(re)).filter(Boolean).map((m) => m[0]);
}

test('there is at least one research note, and the docs index links each one', () => {
  assert.ok(researchFiles.length > 0);
  const index = read('docs/README.md');
  for (const file of researchFiles) assert.ok(index.includes(`(research/${file})`), `docs/README.md does not link ${file}`);
});

test('research notes have a title and name no wallet or contract addresses', () => {
  for (const file of researchFiles) {
    const text = read(`docs/research/${file}`);
    assert.match(text, /^# \S/, `${file} must start with a "# " title`);
    assert.deepEqual(findAddresses(text), [], `${file} names an address`);
  }
});

test('the address finder catches both kinds and ignores commit hashes', () => {
  assert.equal(findAddresses('pool 1' + 'A'.repeat(33)).length, 1);
  assert.equal(findAddresses('fee 0x' + 'ab'.repeat(20)).length, 1);
  assert.deepEqual(findAddresses('commit 6b05493c59e97ad497ae55f61242a5190949a799'), []);
  assert.deepEqual(findAddresses('item 11 and 2026-12-05'), []);
});

// Planned items are on the roadmap before anyone researches them; the research section comes in
// the pull request that builds the item, so it is required once the item is live.
test('every live item except the test chain kit has a research section', () => {
  const all = researchFiles.map((f) => read(`docs/research/${f}`)).join('\n');
  const { tools } = JSON.parse(read('site/tools.json'));
  for (const tool of tools.filter((t) => t.id !== 'local-chain' && t.status === 'live')) {
    assert.match(all, new RegExp(`^## Item ${tool.number}: `, 'm'), `missing a section for item ${tool.number} (${tool.name})`);
  }
  assert.match(read('docs/research/a-few-pools-reuse.md'), /^## Read this first: the license/m);
});

test('the new-tools note covers items 19 to 27, states both licenses, and pins both commits', () => {
  const text = read('docs/research/new-tools-sources.md');
  for (let n = 19; n <= 27; n++) {
    // Item 24 (public node list) became part of item 16, the network health page (PR 41).
    const heading = n === 24 ? /^## Public node list with health checks \(was item 24; since PR 41 part of item 16/m : new RegExp(`^## Item ${n}: `, 'm');
    assert.match(text, heading, `item ${n}`);
  }
  assert.match(text, /^## Read this first: the licenses/m);
  assert.match(text, /Knode Games\*\* is proprietary/);
  assert.match(text, /ideas only/i);
  assert.match(text, /A-Few-Pools\/tree\/[0-9a-f]{40}/);
  assert.match(text, /KnodeGames2\/tree\/[0-9a-f]{40}/);
});
