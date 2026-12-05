#!/usr/bin/env node
// Governance tracker from the command line, and the scheduled GitHub check.
//
//   npm run governance                        what is being voted on now, in plain words
//   npm run governance -- --node https://...  ask this node (repeat for more; default: the public list)
//   npm run governance -- --issues open.json --plan plan.json --page-url https://...
//       also decide which GitHub issues to open, update or close (the workflow does this)
//
// READ ONLY: reads the Governance contract and recent block headers from public mainnet nodes.
// Nothing is signed or sent, and no key is used.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateNodeList } from '../../health-board/src/health.js';
import { GOVERNANCE_ADDRESS, STAGE_TEXT, describeOperation, explain, fingerprint, formatKoin, isProposalId, namesFromWatchlist, readFromAny, shortId, sourceSentence, sourceSummary, twinsOf, voteConfig } from './governance.js';
import { validateCodeChecks, verifiedFromIndex } from './code-checks.js';
import { noteFor, validateNotes } from './notes.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NODES_FILE = `${ROOT}site/health-board/nodes.json`;
const WATCHLIST_FILE = `${ROOT}site/upgrade-transparency/watchlist.json`;
const REGISTRY_DIR = `${ROOT}site/abi-registry/`;
const NOTES_FILE = `${ROOT}site/governance/notes.json`;
const CODE_CHECKS_FILE = `${ROOT}site/governance/code-checks.json`;
const RECORDS_INDEX = `${ROOT}site/source-verification/records/index.json`;

// What is known about new code and public source: verification records and our failed rebuilds.
export function loadSources(checksFile = CODE_CHECKS_FILE, indexFile = RECORDS_INDEX) {
  const checks = JSON.parse(readFileSync(checksFile, 'utf8'));
  const problems = validateCodeChecks(checks);
  if (problems.length) throw new Error(`site/governance/code-checks.json: ${problems.join('; ')}`);
  return { checks, verified: verifiedFromIndex(JSON.parse(readFileSync(indexFile, 'utf8'))) };
}

// { address: [function names] } for the contracts in the ABI registry: what each runs today.
export function currentMethodsFromRegistry(dir = REGISTRY_DIR) {
  const registry = JSON.parse(readFileSync(`${dir}registry.json`, 'utf8'));
  const out = {};
  for (const c of registry.contracts) {
    const abi = registry.abis.find((a) => a.id === c.abi);
    if (abi) out[c.address] = Object.keys(JSON.parse(readFileSync(`${dir}${abi.file}`, 'utf8')).methods).sort();
  }
  return out;
}

// Plain-words notes written for some proposals (site/governance/notes.json), checked first.
export function loadNotes(file = NOTES_FILE) {
  const notes = JSON.parse(readFileSync(file, 'utf8'));
  const problems = validateNotes(notes);
  if (problems.length) throw new Error(`site/governance/notes.json: ${problems.join('; ')}`);
  return notes;
}

// { address: code fingerprint } of every watched contract, as last recorded.
export function loadKnown(file = WATCHLIST_FILE) {
  const known = {};
  for (const c of JSON.parse(readFileSync(file, 'utf8')).contracts ?? []) if (/^[0-9a-f]{64}$/.test(c.known?.codeSha256 ?? '')) known[c.address] = c.known.codeSha256;
  return known;
}
export const LABEL = 'governance-proposal';
export const MAX_NEW_ISSUES = 5;

const MARKER = /<!-- governance-proposal (0x1220[0-9a-f]{64}) status=([a-z]+)(?: end=(\d{1,15}))? -->/;
export const MAX_OPERATION_LINES = 50;
export const MAX_HEAD_AGE_MS = 3600_000;

// The block after which a proposal in this status must have left the contract (expired or applied).
// Until then, a node that does not list it is not trusted to mean it ended.
export function endHeight(p, e) {
  if (p.status === 'approved') return e.timeline.apply.height;
  return e.timeline.voteEnd.height;
}
const day = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

// The proposal id and status an issue was made for (from the hidden line in its body), or null.
export function issueMarker(issue) {
  const m = typeof issue?.body === 'string' ? issue.body.match(MARKER) : null;
  return m && STAGE_TEXT[m[2]] ? { id: m[1], status: m[2], end: m[3] ? Number(m[3]) : 0 } : null;
}

// The issue text for one proposal. Made only from checked chain values (hex ids, addresses,
// numbers) and this repo's own words, so nothing in it comes from a person's free text.
export function issueBody(p, { head, names = {}, codeHashes = {}, pageUrl, launched = {}, known = {}, currentMethods = {}, twins = {}, notes = {}, sources = null }) {
  const e = explain(p, { head, names });
  const lines = [
    `<!-- governance-proposal ${p.id} status=${p.status} end=${endHeight(p, e)} -->`,
    `**Stage:** ${e.stage}`,
    '',
    `**What it would do:** ${e.summary}`,
    '',
  ];
  const note = noteFor(notes, p.id);
  if (note) lines.push(`**In plain words:** ${note.text}`, '');
  const src = sourceSentence(sourceSummary(p, { launched, sources }));
  if (src) lines.push(`**Public source:** ${src}`, '');
  if (twins[p.id]?.length) lines.push(`**Same changes as:** ${twins[p.id].map((id) => `\`${shortId(id)}\``).join(', ')}. If either one passes, the change happens.`, '');
  p.operations.slice(0, MAX_OPERATION_LINES).forEach((op, i) => {
    const d = describeOperation(op, { names, known, launched, currentMethods, sources, codeHash: codeHashes[`${p.id}:${i}`] ?? null });
    lines.push(`${i + 1}. ${d.title}${d.details.length ? `: ${d.details.join(' ')}` : ''}`);
  });
  if (p.operations.length > MAX_OPERATION_LINES) lines.push(`... and ${p.operations.length - MAX_OPERATION_LINES} more operations (see the page).`);
  lines.push(
    '',
    `**Votes:** ${e.votes.tally.toLocaleString('en-US')} yes blocks of ${e.votes.threshold.toLocaleString('en-US')} needed (${e.votes.thresholdPct}% of the voting blocks).`,
    `**Outlook:** ${e.outlook}`,
    `**Voting starts:** block ${e.timeline.voteStart.height.toLocaleString('en-US')} (${e.timeline.voteStart.done ? 'started' : `about ${day(e.timeline.voteStart.time)}`})`,
    `**Voting ends:** block ${e.timeline.voteEnd.height.toLocaleString('en-US')} (${e.timeline.voteEnd.done ? 'ended' : `about ${day(e.timeline.voteEnd.time)}`})`,
    `**Applied if it passes:** block ${e.timeline.apply.height.toLocaleString('en-US')} (about ${day(e.timeline.apply.time)})`,
    `**Fee burned:** ${formatKoin(p.fee)} KOIN`,
    '',
    `Proposal id: \`${p.id}\``,
    '',
    '**What you can do**',
    '- Everyone: read what it changes (above) and say what you think in the Koinos community. KOIN holders do not vote directly: block producers vote with the blocks they make.',
    '- If you burn KOIN for VHP through a pool or service: ask its operator how it will vote, and tell them what you want.',
    `- Block producers: to vote yes, add this inside the \`block_producer:\` section of your node's \`config.yml\`, then restart the block producer. To vote no, leave it out.`,
    '',
    '```yaml',
    voteConfig([p.id]),
    '```',
    '',
    `See it live, with which block producers vote yes: ${pageUrl}`,
    '',
    '_Opened by the scheduled governance check (read only). This issue is updated when the proposal moves to its next stage and closed when it leaves the contract._',
  );
  return lines.join('\n');
}

const closingWords = (status) => {
  if (status === 'active') return 'Voting ended and it did not get enough yes votes, so it expired. The contract no longer lists it.';
  if (status === 'approved') return 'It passed and was applied (or applying it failed). The contract no longer lists it: check the chain for the outcome.';
  return 'The governance contract no longer lists this proposal.';
};

// What to do with the GitHub issues: open one per new proposal, update one whose proposal moved to a
// new stage, close one whose proposal has left the contract. openIssues: [{ number, title, body }].
export function planIssues({ proposals, head, openIssues = [], names = {}, codeHashes = {}, pageUrl, ...context }) {
  if (!/^https:\/\/[^\s<>()]+$/.test(pageUrl ?? '')) throw new Error('page url must be an https:// address');
  const actions = [];
  const tracked = new Map();
  for (const issue of openIssues) {
    const m = issueMarker(issue);
    if (m && Number.isSafeInteger(issue.number) && !tracked.has(m.id)) tracked.set(m.id, { ...m, number: issue.number });
  }
  const live = new Set(proposals.map((p) => p.id));
  let opened = 0;
  for (const p of proposals) {
    // One that cannot be read gets no issue text; its issue (if any) is left as it is.
    if (p.broken || !p.id) continue;
    const t = tracked.get(p.id);
    const body = issueBody(p, { head, names, codeHashes, pageUrl, twins: twinsOf(proposals), ...context });
    if (!t) {
      if (opened >= MAX_NEW_ISSUES) continue;
      opened += 1;
      actions.push({ action: 'open', id: p.id, title: `Koinos governance proposal ${shortId(p.id)}`, body });
    } else if (t.status !== p.status) {
      actions.push({ action: 'update', id: p.id, number: t.number, body, comment: `Now: **${STAGE_TEXT[p.status]}**. ${explain(p, { head, names }).outlook}` });
    }
  }
  for (const [id, t] of tracked) {
    // Closed only once the chain is past the block where it must have ended, so a node with a
    // missing or partial list cannot close issues early.
    if (!live.has(id) && head.height >= t.end) actions.push({ action: 'close', id, number: t.number, comment: closingWords(t.status) });
  }
  return { label: LABEL, actions };
}

// Fingerprints of uploaded code, keyed "proposalId:operationIndex".
export async function codeHashesOf(proposals) {
  const out = {};
  for (const p of proposals) {
    for (const [i, op] of p.operations.entries()) if (op.type === 'upload_contract') out[`${p.id}:${i}`] = await fingerprint(op.bytecode);
  }
  return out;
}

// Plain text report for the terminal.
export function report({ head, proposals, votes, url, names = {}, codeHashes = {}, launched = {}, known = {}, currentMethods = {}, notes = {}, sources = null }) {
  const twins = twinsOf(proposals);
  const lines = [`Koinos governance, read from ${url} at block ${head.height.toLocaleString('en-US')} (${day(head.headTime)}).`];
  if (!proposals.length) {
    lines.push('No proposals right now: nothing is in review, being voted on or waiting to be applied.');
    return lines.join('\n');
  }
  lines.push(`${proposals.length} proposal${proposals.length === 1 ? '' : 's'}:`);
  for (const p of proposals) {
    const e = explain(p, { head, names, votes, msPerBlock: votes?.msPerBlock ?? undefined });
    lines.push('', `${shortId(p.id)}  ${e.stage}`, `  ${e.summary}`);
    const note = noteFor(notes, p.id);
    if (note) lines.push(`  In plain words: ${note.text}`);
    const src = sourceSentence(sourceSummary(p, { launched, sources }));
    if (src) lines.push(`  Public source: ${src}`);
    if (twins[p.id]?.length) lines.push(`  Same changes as ${twins[p.id].map(shortId).join(', ')}: if either passes, the change happens.`);
    p.operations.forEach((op, i) => {
      const d = describeOperation(op, { names, known, launched, currentMethods, sources, codeHash: codeHashes[`${p.id}:${i}`] ?? null });
      lines.push(`  ${i + 1}. ${d.title}`, ...d.details.map((x) => `     ${x}`));
    });
    lines.push(`  Votes: ${e.votes.tally} of ${e.votes.threshold} yes blocks needed. ${e.outlook}`);
    if (e.recent) lines.push(`  Recent blocks voting yes: ${e.recent.blocks} of ${votes.window.blocks} (${e.recent.producers.length} producers).`);
    if (e.next) lines.push(`  ${e.next.what}: block ${e.next.height} (about ${day(e.next.time)}).`);
    lines.push(`  Id: ${p.id}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const opts = { nodes: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const value = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${a} needs a value`);
      i += 1;
      return v;
    };
    if (a === '--node') opts.nodes.push(value());
    else if (a === '--issues') opts.issues = value();
    else if (a === '--plan') opts.plan = value();
    else if (a === '--page-url') opts.pageUrl = value();
    else if (a === '--json') opts.json = value();
    else throw new Error(`unknown option ${a}`);
  }
  if (opts.plan && !opts.pageUrl) throw new Error('--plan needs --page-url');
  return opts;
}

export async function main(argv = process.argv.slice(2), { fetchImpl, log = console.log, now = Date.now } = {}) {
  const opts = parseArgs(argv);
  const list = JSON.parse(readFileSync(NODES_FILE, 'utf8'));
  const problems = validateNodeList(list);
  if (problems.length) throw new Error(`the node list has problems: ${problems.join('; ')}`);
  const urls = opts.nodes.length ? opts.nodes : list.nodes.map((n) => n.url);
  const names = namesFromWatchlist(JSON.parse(readFileSync(WATCHLIST_FILE, 'utf8')));
  const context = { known: loadKnown(), currentMethods: currentMethodsFromRegistry(), notes: loadNotes(), sources: loadSources() };
  const r = await readFromAny(urls, { contract: GOVERNANCE_ADDRESS, chainId: list.chainId, fetchImpl });
  const codeHashes = await codeHashesOf(r.proposals);
  for (const e of r.errors) log(`(${e.url} did not answer: ${e.message})`);
  log(report({ ...r, names, codeHashes, ...context, launched: r.launched }));
  if (opts.json) {
    mkdirSync(dirname(opts.json), { recursive: true });
    const out = r.proposals.map((p) => ({ ...explain(p, { head: r.head, names, votes: r.votes }), operations: p.operations.map((op) => ({ ...op, bytecode: undefined })) }));
    writeFileSync(opts.json, `${JSON.stringify({ head: r.head, proposals: out }, null, 2)}\n`);
  }
  if (opts.plan) {
    // A node that is far behind could miss new proposals or list old ones: no issue changes then.
    if (now() - r.head.headTime > MAX_HEAD_AGE_MS) throw new Error(`the node's newest block is more than an hour old (${day(r.head.headTime)}): no issue changes`);
    const openIssues = opts.issues ? JSON.parse(readFileSync(opts.issues, 'utf8')) : [];
    if (!Array.isArray(openIssues)) throw new Error('--issues must be a JSON list');
    const plan = planIssues({ proposals: r.proposals, head: r.head, openIssues, names, codeHashes, pageUrl: opts.pageUrl, launched: r.launched, ...context });
    mkdirSync(dirname(opts.plan), { recursive: true });
    writeFileSync(opts.plan, `${JSON.stringify(plan, null, 2)}\n`);
    log(`Issue plan: ${plan.actions.map((a) => `${a.action} ${shortId(a.id)}`).join(', ') || 'nothing to do'}.`);
  }
  return r;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`Governance check failed: ${e.message}`);
    process.exit(1);
  });
}

export { isProposalId };
