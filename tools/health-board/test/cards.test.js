// Producer report cards (item 98): names, expected blocks from VHP, verdicts, two weeks of checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NAMES_FORMAT, VERDICT_TEXT, historyProducers, namesFromAudit, parseHistoryProducers, parseNames, producerCards, producerUptime, readVhp, verdict,
} from '../src/cards.js';
import { appendHistory, emptyHistory, historyEntry, parseHistory } from '../src/history.js';
import { build, render } from '../src/names-cli.js';

const A = '1DGNQQimsyBQajzQdWXY96m84YyDC2pUpB';
const B = '14iHqMGBznBM7xJXhkrQ266FgoFdymCqLM';
const C = '16Qdyv5rTRuyB5pDEEsYFUoSGiu6VuW9do';
const E8 = 100_000_000n;
const stats = {
  window: { blocks: 1000 },
  producers: [{ address: A, blocks: 700, share: 0.7, lastTime: 5 }, { address: B, blocks: 300, share: 0.3, lastTime: 4 }],
};

test('verdicts: luck allowed, silence and too-few-to-tell said plainly', () => {
  assert.equal(verdict(100, 100), 'on-track');
  assert.equal(verdict(80, 100), 'on-track', 'within 2.5 times the square root');
  assert.equal(verdict(70, 100), 'behind');
  assert.equal(verdict(130, 100), 'ahead');
  assert.equal(verdict(0, 100), 'silent');
  assert.equal(verdict(0, 3), 'unsure', 'a tiny producer can make none by chance');
  assert.equal(verdict(2, 3), 'on-track');
  assert.equal(verdict(5, NaN), 'unsure');
  for (const v of ['ahead', 'on-track', 'behind', 'silent', 'unsure']) assert.ok(VERDICT_TEXT[v]);
  assert.doesNotMatch(Object.values(VERDICT_TEXT).join(' '), /missed/i, 'Koinos has no slots to miss');
});

test('cards: expected blocks from each one\'s share of the VHP on the cards; watched producers get a card', () => {
  const vhp = { [A]: 500n * E8, [B]: 500n * E8, [C]: 0n };
  const cards = producerCards(stats, { vhp, names: { [A]: { name: 'Fogata pool', kind: 'pool', project: 'Fogata (Koinos Box)', link: null } }, watch: [C, 'nope'] });
  assert.equal(cards.length, 3);
  const [a, b, c] = cards;
  assert.equal(a.name, 'Fogata pool');
  assert.equal(a.kind, 'pool');
  assert.equal(a.expected, 500);
  assert.equal(a.verdict, 'ahead');
  assert.equal(b.verdict, 'behind');
  assert.equal(b.fewer, 200);
  assert.equal(b.kind, 'producer');
  assert.equal(c.address, C);
  assert.equal(c.watched, true);
  assert.equal(c.blocks, 0);
  assert.equal(c.expected, 0);
  assert.equal(c.verdict, 'unsure');
});

test('cards: one VHP read failed: no expected numbers at all, never a guess', () => {
  const cards = producerCards(stats, { vhp: { [A]: 5n, [B]: null } });
  assert.ok(cards.every((c) => c.expected === null && c.vhpShare === null && c.verdict === 'unsure'));
  assert.equal(cards[0].vhp, 5n);
  assert.equal(producerCards(null).length, 0);
});

test('two weeks of checks: producers are kept in the history and counted', () => {
  let h = emptyHistory();
  const nodes = [{ url: 'https://api.koinos.io', ok: true, status: 'ok', height: 10, latencyMs: 100 }];
  h = appendHistory(h, historyEntry({ t: 1000, nodes, alerts: [] })); // an old check without producers
  h = appendHistory(h, historyEntry({ t: 2000, nodes, alerts: [], producers: stats }));
  h = appendHistory(h, historyEntry({ t: 3000, nodes, alerts: [], producers: { window: { blocks: 5 }, producers: [{ address: A, blocks: 5 }] } }));
  const parsed = parseHistory(JSON.parse(JSON.stringify(h)));
  assert.deepEqual(parsed.entries[1].prod, { [A]: 700, [B]: 300 });
  assert.equal(parsed.entries[0].prod, undefined);
  assert.deepEqual(producerUptime(parsed, A), { checks: 2, active: 2, share: 1 });
  assert.deepEqual(producerUptime(parsed, B), { checks: 2, active: 1, share: 0.5 });
  assert.deepEqual(producerUptime(emptyHistory(), B), { checks: 0, active: 0, share: null });
  assert.deepEqual(parseHistoryProducers({ [A]: 3, nope: 4, [B]: -1, [C]: 1.5 }), { [A]: 3 });
  assert.equal(parseHistoryProducers([1]), null);
  assert.equal(historyProducers({ producers: [] }), null);
});

test('names: from the contract audit (Fogata named), hand names win, bad entries dropped', () => {
  const audit = { families: [
    { kind: 'pool', name: 'Fogata KOIN staking pool', addresses: [B, A] },
    { kind: 'pool', name: 'KOIN staking pool', addresses: [C] },
    { kind: 'dex', name: 'Swap pool', addresses: ['1KcZ6LfmdW5HzBLLMZ9gxXWBweis7dP6jo'] },
  ] };
  const file = namesFromAudit(audit, [{ address: A, name: 'Knode Games', kind: 'producer', project: 'Knode Games', link: 'https://knodegames.com' }]);
  assert.equal(file.format, NAMES_FORMAT);
  const names = parseNames(file);
  assert.deepEqual(Object.keys(names).sort(), [A, B, C].sort());
  assert.equal(names[A].name, 'Knode Games');
  assert.equal(names[A].link, 'https://knodegames.com');
  assert.equal(names[B].name, 'Fogata pool');
  assert.equal(names[C].name, 'KOIN staking pool');
  const bad = parseNames({ format: NAMES_FORMAT, producers: [{ address: A, name: 'x', kind: 'boss' }, { address: B, name: 'y', kind: 'pool', link: 'javascript:alert(1)' }] });
  assert.deepEqual(Object.keys(bad), [B]);
  assert.equal(bad[B].link, null);
  assert.deepEqual(parseNames({ format: 'other', producers: [] }), {});
});

test('the published names file is fresh (npm run producer-names) and names every Fogata pool', () => {
  const file = readFileSync(new URL('../../../site/health-board/producers.json', import.meta.url), 'utf8');
  assert.equal(file, render(build()), 'run: npm run producer-names');
  assert.ok(JSON.parse(file).producers.filter((p) => p.name === 'Fogata pool').length >= 10);
});

test('VHP reads: one read-only balance call each; a failed read is null', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    const body = params.args && params.contract_id && calls.length === 1 ? { result: { result: 'CICAgICAAQ==' } } : { error: { message: 'nope' } };
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) };
  };
  const out = await readVhp('https://node.example', [A, B], { fetchImpl, fetchFn: fetchImpl });
  assert.equal(typeof out[A], 'bigint');
  assert.equal(out[B], null);
  assert.ok(calls.every((m) => m === 'chain.read_contract'));
});
