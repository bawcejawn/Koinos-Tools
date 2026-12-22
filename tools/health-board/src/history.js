// The health board's history and its alert issue. A job on the owner's computer checks the nodes
// before each site update, adds one short entry to history.json and publishes it with the website, so the
// page can show how often each node was up. No server and no database: the next run reads the
// published file back and adds to it. Works in browsers and in Node.js.

import { STATUSES, isUp } from './health.js';
import { historyProducers, parseHistoryProducers } from './cards.js';

export const HISTORY_FORMAT = 'koinos-health-history/1';
export const LATEST_FORMAT = 'koinos-health-latest/1';
export const KEEP_MS = 14 * 24 * 3600_000; // two weeks
export const MAX_ENTRIES = 1500;

// Alert issue rules: an alert must be seen in two checks in a row before anyone is told (a node
// that misses one check is not news), at most this many new issues a day, and an issue closes only
// after two clear checks in a row.
export const ISSUE_LABEL = 'health-alert';
export const MAX_NEW_ISSUES_PER_DAY = 3;

const STATUS_CODES = new Set(STATUSES);
const KEY = /^[a-z-]{2,40}:[A-Za-z0-9:/._\-[\]]{1,200}$/;

export function emptyHistory() {
  return { format: HISTORY_FORMAT, entries: [] };
}

// Reads a history file that came over the network. Anything that does not have exactly the expected
// shape is dropped, and nodes no longer on the list are forgotten.
export function parseHistory(data, { nodeUrls = null } = {}) {
  const out = emptyHistory();
  if (!data || typeof data !== 'object' || data.format !== HISTORY_FORMAT || !Array.isArray(data.entries)) return out;
  const known = nodeUrls ? new Set(nodeUrls) : null;
  for (const e of data.entries.slice(-MAX_ENTRIES)) {
    if (!e || typeof e !== 'object' || !Number.isSafeInteger(e.t) || e.t <= 0) continue;
    const nodes = {};
    if (e.nodes && typeof e.nodes === 'object') {
      for (const [url, v] of Object.entries(e.nodes)) {
        if (known && !known.has(url)) continue;
        if (!Array.isArray(v) || !STATUS_CODES.has(v[0])) continue;
        nodes[url] = [v[0], Number.isSafeInteger(v[1]) ? v[1] : null, Number.isSafeInteger(v[2]) ? v[2] : null];
      }
    }
    const keys = (list) => (Array.isArray(list) ? list.filter((k) => typeof k === 'string' && KEY.test(k)).slice(0, 50) : []);
    out.entries.push({
      t: e.t,
      best: Number.isSafeInteger(e.best) ? e.best : null,
      nodes,
      alerts: keys(e.alerts),
      confirmed: keys(e.confirmed),
      opened: e.opened === true,
      ...(parseHistoryProducers(e.prod) ? { prod: parseHistoryProducers(e.prod) } : {}),
    });
  }
  out.entries.sort((a, b) => a.t - b.t);
  return out;
}

// Adds one check to the history, keeping two weeks.
export function appendHistory(history, entry, { now = entry.t } = {}) {
  const entries = [...history.entries, entry].filter((e) => now - e.t <= KEEP_MS).slice(-MAX_ENTRIES);
  return { format: HISTORY_FORMAT, entries };
}

// One history entry from one check.
export function historyEntry({ t, nodes, alerts, confirmed = [], opened = false, producers = null }) {
  const best = Math.max(0, ...nodes.filter((n) => n.ok).map((n) => n.height));
  return {
    t,
    best: best || null,
    nodes: Object.fromEntries(nodes.map((n) => [n.url, [n.status, n.ok ? n.height : null, Math.round(n.latencyMs)]])),
    alerts: alerts.map((a) => a.key),
    confirmed,
    opened,
    ...(historyProducers(producers) ? { prod: historyProducers(producers) } : {}),
  };
}

// For each node: how many checks it was in, and the share of them it was usable (ok or slow).
export function uptime(history, url, { since = 0 } = {}) {
  let checks = 0;
  let up = 0;
  for (const e of history.entries) {
    if (e.t < since || !e.nodes[url]) continue;
    checks += 1;
    if (isUp(e.nodes[url][0])) up += 1;
  }
  return { checks, up, share: checks ? up / checks : null };
}

// Alerts seen in this check and in the one before it.
export function confirmAlerts(alerts, history) {
  const last = history.entries.at(-1);
  if (!last) return [];
  const before = new Set(last.alerts);
  return alerts.filter((a) => before.has(a.key));
}

// What to do with the alert issue on GitHub. Decided here from the history alone, so it can be
// tested; the workflow then only carries it out. Returns { action, title, body }:
//  - open: confirmed alerts and no open issue (unless the daily cap is reached: then "none");
//  - comment: an issue is open and the set of confirmed alerts changed;
//  - close: an issue is open and this check and the one before had no alerts at all;
//  - none: nothing to say.
export function planIssue({ alerts, confirmed, history, issueOpen, now, pageUrl }) {
  const last = history.entries.at(-1);
  const lastConfirmed = new Set(last?.confirmed ?? []);
  const keys = confirmed.map((a) => a.key).sort();
  const changed = keys.length !== lastConfirmed.size || keys.some((k) => !lastConfirmed.has(k));
  if (issueOpen) {
    if (!alerts.length && last && !last.alerts.length) return { action: 'close', body: closeBody(pageUrl) };
    if (keys.length && changed) return { action: 'comment', body: alertBody(confirmed, pageUrl, 'The problems changed.') };
    return { action: 'none' };
  }
  if (!keys.length) return { action: 'none' };
  const openedToday = history.entries.filter((e) => e.opened && now - e.t < 24 * 3600_000).length;
  if (openedToday >= MAX_NEW_ISSUES_PER_DAY) return { action: 'none', capped: true };
  const critical = confirmed.some((a) => a.level === 'critical');
  const title = critical ? 'Koinos health alert: the network has a problem' : `Koinos health alert: ${confirmed.length} problem${confirmed.length === 1 ? '' : 's'}`;
  return { action: 'open', title, body: alertBody(confirmed, pageUrl, 'Seen in two checks in a row.') };
}

// Issue text is made only from our own words, node names and addresses from the reviewed node
// list, and checked numbers and addresses: nothing a node sent is copied in. Markdown and @ are
// taken out anyway.
export const mdSafe = (text) => String(text).replace(/[^A-Za-z0-9 .,:;%()/_-]/g, '').slice(0, 300);

function alertBody(confirmed, pageUrl, lead) {
  const lines = confirmed.map((a) => `- **${a.level === 'critical' ? 'Critical' : 'Warning'}:** ${mdSafe(a.text)}`);
  return [
    `${lead} Checked by the scheduled health check of this repository (read only).`,
    '',
    ...lines,
    '',
    `Live board: ${mdSafe(pageUrl)}`,
    '',
    'This issue closes by itself after two clear checks in a row. To get these alerts by email, press **Subscribe** on this issue, or **Watch > Custom > Issues** on the repository.',
  ].join('\n');
}

function closeBody(pageUrl) {
  return `All clear: two checks in a row found no problems. Live board: ${mdSafe(pageUrl)}`;
}
