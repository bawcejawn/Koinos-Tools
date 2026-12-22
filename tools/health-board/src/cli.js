// The scheduled health check (run on the owner's computer before each site update, and by anyone):
//   npm run health-board -- --out site/health-board/data [--previous <history.json URL or file>]
//                           [--plan issue-plan.json] [--issue-open] [--blocks 1000] [--page-url <url>]
//                           [--rpc-out site/rpc-nodes/data/rpc-nodes.json]
// Checks every node in site/health-board/nodes.json, reads the newest blocks from the best one, and
// writes latest.json and history.json into --out. With --plan it also writes what to do with the
// alert issue (nothing opens one since 2026-12-12). READ ONLY: nothing is signed or sent to the chain.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LIMITS, assess, checkNode, pickReadNode, producerStats, rateNodes, readRecentBlocks, validateNodeList } from './health.js';
import { buildRpcNodes } from '../../rpc-nodes/src/rpc-nodes.js';
import { LATEST_FORMAT, appendHistory, confirmAlerts, emptyHistory, historyEntry, parseHistory, planIssue } from './history.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DEFAULT_NODES = join(ROOT, 'site', 'health-board', 'nodes.json');
export const DEFAULT_PAGE = 'https://koinos-tools.pages.dev/health-board/';

// The previous history: from the published site (https only) or a file. A missing file (404) starts
// a new history; any other failure is retried, then also starts a new one, with a warning.
export async function loadPrevious(source, { nodeUrls, fetchImpl = globalThis.fetch, log = console.log, tries = 3, waitMs = 2000 } = {}) {
  if (!source) return emptyHistory();
  if (!/^https:\/\//.test(source)) return parseHistory(JSON.parse(readFileSync(source, 'utf8')), { nodeUrls });
  for (let i = 1; i <= tries; i += 1) {
    try {
      const res = await fetchImpl(source, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) {
        log('No earlier history was published yet: starting a new one.');
        return emptyHistory();
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseHistory(await res.json(), { nodeUrls });
    } catch (e) {
      log(`Could not read the earlier history (try ${i} of ${tries}): ${e.message}`);
      if (i < tries) await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
  log('WARNING: starting a new history, the earlier one could not be read.');
  return emptyHistory();
}

export async function runCheck({ list, previous, blocks = LIMITS.maxBlocks, issueOpen = false, pageUrl = DEFAULT_PAGE, now = Date.now, ...opts }) {
  const problems = validateNodeList(list);
  if (problems.length) throw new Error(`The node list has problems:\n- ${problems.join('\n- ')}`);
  const results = await Promise.all(list.nodes.map((n) => checkNode(n.url, { now, ...opts })));
  const t = now();
  const nodes = rateNodes(results, { now: t, chainId: list.chainId }).map((n, i) => ({ name: list.nodes[i].name, operator: list.nodes[i].operator, ...n }));
  let producers = null;
  let producerError = null;
  const reader = pickReadNode(nodes);
  if (reader && blocks > 0) {
    try {
      producers = { node: reader.url, ...producerStats(await readRecentBlocks(reader.url, { headId: reader.headId, headHeight: reader.height, count: blocks, ...opts })) };
    } catch (e) {
      producerError = String(e.message).slice(0, 200);
    }
  }
  const alerts = assess({ nodes, producers });
  const confirmed = confirmAlerts(alerts, previous);
  const plan = planIssue({ alerts, confirmed, history: previous, issueOpen, now: t, pageUrl });
  const history = appendHistory(previous, historyEntry({ t, nodes, alerts, confirmed: confirmed.map((a) => a.key), opened: plan.action === 'open', producers }));
  const latest = { format: LATEST_FORMAT, checkedAt: t, chainId: list.chainId, nodes, producers, producerError, alerts, confirmed: confirmed.map((a) => a.key) };
  return { latest, history, plan };
}

async function main() {
  const { values } = parseArgs({
    options: {
      nodes: { type: 'string', default: DEFAULT_NODES },
      out: { type: 'string' },
      previous: { type: 'string' },
      plan: { type: 'string' },
      'issue-open': { type: 'boolean', default: false },
      blocks: { type: 'string', default: String(LIMITS.maxBlocks) },
      'page-url': { type: 'string', default: DEFAULT_PAGE },
      // The public node list for apps, best first (tools/rpc-nodes, format koinos-rpc-nodes/1).
      'rpc-out': { type: 'string' },
    },
  });
  const list = JSON.parse(readFileSync(values.nodes, 'utf8'));
  const previous = await loadPrevious(values.previous, { nodeUrls: list.nodes?.map((n) => n.url) });
  const { latest, history, plan } = await runCheck({
    list,
    previous,
    blocks: Number(values.blocks),
    issueOpen: values['issue-open'],
    pageUrl: values['page-url'],
  });
  for (const n of latest.nodes) console.log(`${n.status.padEnd(12)} ${n.url}${n.ok ? `  height ${n.height}, ${n.latencyMs} ms` : `  (${n.error}: ${n.message})`}`);
  if (latest.producers) console.log(`${latest.producers.producers.length} producers made the last ${latest.producers.window.blocks} blocks.`);
  if (latest.producerError) console.log(`Could not read recent blocks: ${latest.producerError}`);
  for (const a of latest.alerts) console.log(`ALERT ${a.level}: ${a.text}`);
  console.log(`History: ${history.entries.length} checks. Alert issue: ${plan.action}${plan.capped ? ' (daily limit reached)' : ''}.`);
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'latest.json'), `${JSON.stringify(latest, null, 1)}\n`);
    writeFileSync(join(values.out, 'history.json'), `${JSON.stringify(history)}\n`);
  }
  if (values['rpc-out']) {
    const ranked = buildRpcNodes({ list, latest, history });
    mkdirSync(dirname(values['rpc-out']), { recursive: true });
    writeFileSync(values['rpc-out'], `${JSON.stringify(ranked, null, 1)}\n`);
    console.log(`Node order for apps: ${ranked.order.join(', ')}.`);
  }
  if (values.plan) {
    mkdirSync(dirname(values.plan), { recursive: true });
    writeFileSync(values.plan, `${JSON.stringify(plan, null, 1)}\n`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
