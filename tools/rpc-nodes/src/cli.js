#!/usr/bin/env node
// The public node order, from the command line:   npm run rpc-nodes
// Reads the ranked file GitHub publishes (rpc-nodes.json), then checks each node now from this
// computer. READ ONLY: it only asks nodes for their newest block and chain id.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STATUS_TEXT, checkNode, rateNodes, validateNodeList } from '../../health-board/src/health.js';
import { PUBLISHED_URL, loadNodes } from './rpc-nodes.js';

const NODES_FILE = fileURLToPath(new URL('../../../site/health-board/nodes.json', import.meta.url));

export async function main({ fetchImpl = globalThis.fetch, log = console.log, url = PUBLISHED_URL, now = Date.now } = {}) {
  const list = JSON.parse(readFileSync(NODES_FILE, 'utf8'));
  const problems = validateNodeList(list);
  if (problems.length) throw new Error(`the node list has problems: ${problems.join('; ')}`);
  const picked = await loadNodes({ url, fetchImpl, chainId: list.chainId, now: now(), fallback: list.nodes.map((n) => n.url) });
  log(picked.fromFile
    ? `Order published by GitHub (${Math.round((now() - picked.checkedAt) / 60_000)} min ago):`
    : `GitHub's ranking could not be used${picked.problem ? ` (${picked.problem})` : ''}: list order:`);
  const rated = rateNodes(await Promise.all(picked.urls.map((u) => checkNode(u, { fetchImpl }))), { chainId: list.chainId, now: now() });
  rated.forEach((r, i) => log(`${i + 1}. ${r.url}  now: ${STATUS_TEXT[r.status]}${r.ok ? `, block ${r.height}, ${Math.round(r.latencyMs)} ms` : ` (${r.message})`}`));
  return { picked, rated };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`Node list check failed: ${e.message}`);
    process.exitCode = 1;
  });
}
