import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAINNET_CHAIN_ID, rateNodes } from '../src/health.js';
import {
  HISTORY_FORMAT, KEEP_MS, MAX_NEW_ISSUES_PER_DAY, appendHistory, confirmAlerts, emptyHistory, historyEntry, mdSafe,
  parseHistory, planIssue, uptime,
} from '../src/history.js';

const NOW = 1_800_000_000_000;
const PAGE = 'https://bawcejawn.github.io/Koinos-Tools/health-board/';
const alert = (key, level = 'warning') => ({ key, level, code: key.split(':')[0], subject: key.split(':').slice(1).join(':'), text: `Problem ${key}` });
const entry = (t, alerts = [], extra = {}) => ({ t, best: 10, nodes: {}, alerts, confirmed: [], opened: false, ...extra });
const hist = (...entries) => ({ format: HISTORY_FORMAT, entries });

test('historyEntry and uptime', () => {
  const nodes = rateNodes([
    { url: 'https://a', ok: true, latencyMs: 120.4, chainId: MAINNET_CHAIN_ID, height: 50, headId: '0x', headTime: NOW, lib: null },
    { url: 'https://b', ok: false, latencyMs: 10000, error: 'timeout' },
  ], { now: NOW });
  const e = historyEntry({ t: NOW, nodes, alerts: [alert('node-down:https://b')] });
  assert.deepEqual(e, { t: NOW, best: 50, nodes: { 'https://a': ['ok', 50, 120], 'https://b': ['down', null, 10000] }, alerts: ['node-down:https://b'], confirmed: [], opened: false });
  let h = emptyHistory();
  h = appendHistory(h, e);
  h = appendHistory(h, { ...e, t: NOW + 1, nodes: { 'https://a': ['slow', 51, 4000], 'https://b': ['ok', 51, 90] } });
  h = appendHistory(h, { ...e, t: NOW + 2, nodes: { 'https://a': ['stale', 51, 100] } });
  assert.deepEqual(uptime(h, 'https://a'), { checks: 3, up: 2, share: 2 / 3 });
  assert.deepEqual(uptime(h, 'https://b'), { checks: 2, up: 1, share: 0.5 });
  assert.deepEqual(uptime(h, 'https://zzz'), { checks: 0, up: 0, share: null });
  assert.deepEqual(uptime(h, 'https://a', { since: NOW + 1 }), { checks: 2, up: 1, share: 0.5 });
});

test('appendHistory keeps two weeks', () => {
  let h = hist(entry(NOW - KEEP_MS - 1), entry(NOW - KEEP_MS + 1));
  h = appendHistory(h, entry(NOW));
  assert.deepEqual(h.entries.map((e) => e.t), [NOW - KEEP_MS + 1, NOW]);
});

test('parseHistory keeps only the expected shape', () => {
  assert.deepEqual(parseHistory(null), emptyHistory());
  assert.deepEqual(parseHistory({ format: 'other', entries: [entry(1)] }), emptyHistory());
  const raw = {
    format: HISTORY_FORMAT,
    entries: [
      entry(NOW + 1, ['node-down:https://a'], { nodes: { 'https://a': ['down', null, 1], 'https://old': ['ok', 1, 1], 'https://b': ['<b>', 1, 1] }, opened: 'yes' }),
      entry(NOW, ['<img src=x onerror=alert(1)>', 'node-down:https://a'], { nodes: { 'https://a': ['ok', 1.5, 'x'] } }),
      { t: 'soon' },
      null,
      entry(-5),
    ],
  };
  const h = parseHistory(raw, { nodeUrls: ['https://a', 'https://b'] });
  assert.deepEqual(h.entries.map((e) => e.t), [NOW, NOW + 1]);
  assert.deepEqual(h.entries[0].alerts, ['node-down:https://a']);
  assert.deepEqual(h.entries[0].nodes, { 'https://a': ['ok', null, null] });
  assert.deepEqual(h.entries[1].nodes, { 'https://a': ['down', null, 1] });
  assert.equal(h.entries[1].opened, false);
});

test('confirmAlerts: only alerts seen in the last check too', () => {
  const a = alert('node-down:https://a');
  const b = alert('node-stale:https://b');
  assert.deepEqual(confirmAlerts([a, b], emptyHistory()), []);
  assert.deepEqual(confirmAlerts([a, b], hist(entry(NOW - 1, ['node-down:https://a']))), [a]);
});

test('planIssue: open only after two checks in a row', () => {
  const a = alert('node-down:https://a');
  const once = planIssue({ alerts: [a], confirmed: [], history: emptyHistory(), issueOpen: false, now: NOW, pageUrl: PAGE });
  assert.equal(once.action, 'none');
  const twice = planIssue({ alerts: [a], confirmed: [a], history: hist(entry(NOW - 1, [a.key])), issueOpen: false, now: NOW, pageUrl: PAGE });
  assert.equal(twice.action, 'open');
  assert.equal(twice.title, 'Koinos health alert: 1 problem');
  assert.match(twice.body, /Problem node-down:https:\/\/a/);
  assert.match(twice.body, /Subscribe/);
  const crit = alert('all-down:network', 'critical');
  assert.match(planIssue({ alerts: [crit], confirmed: [crit], history: hist(entry(NOW - 1, [crit.key])), issueOpen: false, now: NOW, pageUrl: PAGE }).title, /network has a problem/);
});

test('planIssue: comment only when the problems change, close after two clear checks', () => {
  const a = alert('node-down:https://a');
  const b = alert('node-down:https://b');
  const same = hist(entry(NOW - 1, [a.key], { confirmed: [a.key] }));
  assert.equal(planIssue({ alerts: [a], confirmed: [a], history: same, issueOpen: true, now: NOW, pageUrl: PAGE }).action, 'none');
  const more = planIssue({ alerts: [a, b], confirmed: [a, b], history: hist(entry(NOW - 1, [a.key, b.key], { confirmed: [a.key] })), issueOpen: true, now: NOW, pageUrl: PAGE });
  assert.equal(more.action, 'comment');
  assert.match(more.body, /changed/);
  // First clear check: wait. Second: close.
  assert.equal(planIssue({ alerts: [], confirmed: [], history: same, issueOpen: true, now: NOW, pageUrl: PAGE }).action, 'none');
  const close = planIssue({ alerts: [], confirmed: [], history: hist(entry(NOW - 1, [])), issueOpen: true, now: NOW, pageUrl: PAGE });
  assert.equal(close.action, 'close');
  assert.match(close.body, /All clear/);
  // Nothing open, nothing wrong.
  assert.equal(planIssue({ alerts: [], confirmed: [], history: hist(entry(NOW - 1, [])), issueOpen: false, now: NOW, pageUrl: PAGE }).action, 'none');
});

test('planIssue: at most a few new issues a day', () => {
  const a = alert('node-down:https://a');
  const opened = Array.from({ length: MAX_NEW_ISSUES_PER_DAY }, (_, i) => entry(NOW - 3600_000 * (i + 1), [], { opened: true }));
  const capped = planIssue({ alerts: [a], confirmed: [a], history: hist(...opened, entry(NOW - 1, [a.key])), issueOpen: false, now: NOW, pageUrl: PAGE });
  assert.deepEqual(capped, { action: 'none', capped: true });
  const old = opened.map((e) => ({ ...e, t: e.t - 24 * 3600_000 }));
  assert.equal(planIssue({ alerts: [a], confirmed: [a], history: hist(...old, entry(NOW - 1, [a.key])), issueOpen: false, now: NOW, pageUrl: PAGE }).action, 'open');
});

test('issue text can carry no markdown, links or mentions from data', () => {
  assert.equal(mdSafe('@everyone [click](https://evil) <b>x</b> `code` #1'), 'everyone click(https://evil) bx/b code 1');
  const evil = { ...alert('node-down:https://a'), text: '@bawcejawn [x](javascript:alert(1)) <img>' };
  const plan = planIssue({ alerts: [evil], confirmed: [evil], history: hist(entry(NOW - 1, [evil.key])), issueOpen: false, now: NOW, pageUrl: PAGE });
  assert.doesNotMatch(plan.body, /@bawcejawn|\[x\]|<img>/);
});
