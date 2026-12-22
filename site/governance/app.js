// Governance tracker page. Reads the proposals in the Governance contract and the newest block
// headers from the checked public node list (../health-board/nodes.json), trying the next node when
// one fails. Everything from a node or a file is shown as text (textContent), never as HTML.
// Nothing is signed or sent; no wallet is used.

import { validateNodeList } from '../lib/tools/health-board/src/health.js';
import { headline, meaning, votesPct, GOVERNANCE_ADDRESS, describeOperation, explain, fingerprint, isAddress, namesFromWatchlist, readFromAny, shortId, sourceSentence, sourceSummary, twinsOf, voteConfig } from '../lib/tools/governance/src/governance.js';
import { validateCodeChecks, verifiedFromIndex } from '../lib/tools/governance/src/code-checks.js';
import { noteFor, validateNotes } from '../lib/tools/governance/src/notes.js';
import { copyButton } from '../assets/copy.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const ORDER = { active: 0, approved: 1, pending: 2 };
const VOTE_BLOCKS = 1000;

let busy = false;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const addressLink = (address) => el('a', { href: EXPLORER(address), target: '_blank', rel: 'noopener noreferrer', class: 'addr', text: address });
const when = (step) => `block ${step.height.toLocaleString('en-US')}, ${step.done ? 'done' : `about ${new Date(step.time).toLocaleString()}`}`;
const pct = (share) => `${Math.round(share * 100)}%`;

async function loadJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

/** The card's own anchor: proposal-<id>, letters and digits only (ids are hex). Null for an odd id. */
export function proposalAnchor(id) {
  const clean = String(id).replace(/^0x/i, '');
  return /^[0-9A-Za-z_-]{1,100}$/.test(clean) ? `proposal-${clean}` : null;
}
// After the list is drawn: a #proposal-... link scrolls to its card and lights it up.
export function openLinkedProposal() {
  const id = location.hash.slice(1); // our anchors need no decoding, and a damaged link must not break the list
  if (!/^proposal-[0-9A-Za-z_-]{1,100}$/.test(id)) return;
  const card = document.getElementById(id);
  if (!card) return;
  card.classList.add('proposal-here');
  card.scrollIntoView({ block: 'start' });
}

const sourceLink = (s) => el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.label });

function proposalCard(p, e, { names, known, codeHashes, votes, launched, currentMethods, twins, notes, sources }) {
  const card = el('article', { class: 'card proposal' });
  const note = p.id ? noteFor(notes, p.id) : null;
  // Upgrade pass: each proposal has its own link (#proposal-<id>) to share; opening it scrolls to the card.
  const anchor = p.id ? proposalAnchor(p.id) : null;
  if (anchor) card.id = anchor;
  const share = anchor ? copyButton(`${location.origin}${location.pathname}#${anchor}`, 'Copy link', 'copy') : null;
  card.append(
    el('h4', {}, el('span', { class: p.broken ? 'bad' : p.status === 'active' ? 'warn' : p.status === 'approved' ? 'ok' : '', text: p.broken ? `${e.stage}, could not be read` : e.stage }), ' ', share),
    el('p', { class: 'lead', text: note ? note.title : p.broken ? e.summary : headline(p) }),
  );
  if (!note && !p.broken) card.append(meaning(p) ? el('p', { text: meaning(p) }) : '', el('p', { class: 'hint', text: e.summary })); // the same with its addresses

  if (p.broken) {
    card.append(el('p', { class: 'hint' }, 'Id: ', el('span', { class: 'addr', text: p.id ?? 'unreadable' })));
    return card;
  }

  // In plain words: a reviewed note when there is one, else what the chain data says. The rest folds.
  const more = el('details', { class: 'more' }, el('summary', { text: 'Everything this proposal changes' }));
  const makers = el('details', { class: 'makers' }, el('summary', { text: 'For block producers: how to vote' }));
  if (note) {
    const first = note.text.match(/^.+?[.!?](?=\s|$)/s)?.[0] ?? note.text;
    const noteSources = el('p', { class: 'hint' }, `Written by Koinos Tools on ${note.written}. Sources: `);
    note.sources.forEach((s, i) => noteSources.append(i ? ', ' : '', sourceLink(s)));
    card.append(el('p', {}, el('strong', { text: 'In plain words: ' }), first));
    more.append(el('p', { text: note.text.slice(first.length).trim() }), el('p', { class: 'hint', text: e.summary }), noteSources);
  }
  const sum = sourceSummary(p, { launched, sources });
  const src = sourceSentence(sum);
  // What it means for someone who only holds KOIN: true for every proposal, plus how far to trust this one.
  card.append(el('p', { class: 'for-you' }, el('strong', { text: 'If you hold KOIN: ' }),
    `there is nothing to sign or send. Block producers vote, not wallets. ${p.status === 'approved' ? 'It passed, so it changes Koinos for everyone by itself.' : 'If it passes, it changes Koinos for everyone by itself.'}${sum?.notFound ? ' Nobody has published the source of the new code yet, so ask your producer why they would vote yes.' : ''}`));
  // In sight unless every new code rebuilds from public source.
  if (src) (sum.verified === sum.total ? more : card).append(el('p', { class: 'notice' }, el('strong', { text: sum.notFound ? 'Warning, public source: ' : 'Public source: ' }), src));
  if (twins[p.id]?.length) {
    card.append(el('p', { class: 'notice', text: `Same changes as proposal ${twins[p.id].map(shortId).join(', ')}: if either one passes, the change happens.` }));
  }

  // Votes, and the one date that matters now.
  if (p.status !== 'pending') {
    const bar = el('progress', { max: String(e.votes.threshold), value: String(Math.min(e.votes.tally, e.votes.threshold)), 'aria-label': 'Yes votes' });
    card.append(
      el('p', {}, el('strong', { text: 'Votes: ' }), `${votesPct(e.votes)} of the yes votes it needs.`),
      bar,
    );
    makers.append(el('p', { text: `${e.votes.tally.toLocaleString('en-US')} yes blocks of ${e.votes.threshold.toLocaleString('en-US')} needed (${e.votes.thresholdPct}% of the voting blocks).` }));
  }
  card.append(el('p', { text: e.outlook }));
  if (e.next) card.append(el('p', {}, el('strong', { text: `${e.next.what}: ` }), `about ${new Date(e.next.time).toLocaleString()}`));
  if (p.status === 'active' && votes) {
    const recent = e.recent;
    if (recent) {
      const who = el('ul');
      for (const pr of recent.producers) who.append(el('li', {}, addressLink(pr.address), ` voted yes in ${pr.blocks} of these blocks`));
      makers.append(el('p', { text: `In the last ${votes.window.blocks.toLocaleString('en-US')} blocks, ${recent.blocks.toLocaleString('en-US')} voted yes (${pct(recent.share)}). Producers voting yes:` }), who);
    } else {
      makers.append(el('p', { text: `No yes votes in the last ${votes.window.blocks.toLocaleString('en-US')} blocks.` }));
    }
  }

  // What it would do, step by step (left out when the one-line summary already says it all).
  const described = p.operations.map((op, i) => describeOperation(op, { names, known, launched, currentMethods, sources, codeHash: codeHashes[i] ?? null }));
  if (described.length > 1 || described[0].details.length) {
    const ops = el('ol');
    for (const d of described) {
      const li = el('li', {}, el('strong', { text: d.title }));
      for (const line of d.details) li.append(el('br'), line);
      ops.append(li);
    }
    more.append(ops);
  }
  const dates = el('ul');
  dates.append(
    el('li', { text: `Voting starts: ${when(e.timeline.voteStart)}` }),
    el('li', { text: `Voting ends: ${when(e.timeline.voteEnd)}` }),
    el('li', { text: `Applied if it passes: ${when(e.timeline.apply)}` }),
  );
  more.append(el('p', {}, el('strong', { text: 'Dates' })), dates);
  if (p.id) more.append(el('p', { class: 'hint' }, `Fee burned: ${e.fee} KOIN. Proposal id: `, el('span', { class: 'addr', text: p.id }), ' ', copyButton(p.id, 'Copy', 'copy copy-id')));
  // What a block producer adds to vote yes (only while it can still count).
  if (['pending', 'active'].includes(p.status)) {
    const lines = voteConfig([p.id]);
    makers.append(
      el('p', {}, el('strong', { text: 'To vote yes: ' }), 'add these lines inside the ', el('code', { text: 'block_producer:' }), ' section of your config.yml, then restart the block producer. To vote no, leave them out.'),
      el('div', { class: 'code' }, copyButton(lines, 'Copy', 'copy'), el('pre', { text: lines })),
    );
  }
  card.append(more);
  if (makers.childElementCount > 1) card.append(makers);
  return card;
}

// { address: [function names] } of the contracts in the ABI registry (what each runs today). Only
// the method names are read from the files, as plain JSON.
async function loadCurrentMethods() {
  const out = {};
  try {
    const registry = await loadJson('../abi-registry/registry.json');
    // System contracts: the ones whose ABI comes from public source code.
    await Promise.all(registry.contracts.map(async (c) => {
      const abi = registry.abis.find((a) => a.id === c.abi);
      if (!abi?.source?.url || !/^abis\/[a-z0-9-]+\.json$/.test(abi.file)) return;
      const file = await loadJson(`../abi-registry/${abi.file}`);
      out[c.address] = Object.keys(file.methods ?? {}).sort();
    }));
  } catch {
    // Without it the page lists the new functions instead of comparing them.
  }
  return out;
}

async function check() {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
  $('status').className = 'result';
  $('status').textContent = 'Reading the Governance contract…';
  try {
    let list;
    try {
      list = await loadJson('../health-board/nodes.json');
    } catch (err) {
      throw new Error(`The node list could not be loaded (${err.message}).`);
    }
    const problems = validateNodeList(list);
    if (problems.length) throw new Error(`The node list has a problem, so it was not used: ${problems[0]}.`);
    let names = {};
    const known = {};
    try {
      const watchlist = await loadJson('../upgrade-transparency/watchlist.json');
      names = namesFromWatchlist(watchlist);
      for (const c of watchlist.contracts ?? []) if (isAddress(c.address) && /^[0-9a-f]{64}$/.test(c.known?.codeSha256 ?? '')) known[c.address] = c.known.codeSha256;
    } catch {
      names = namesFromWatchlist({});
    }

    let notes = {};
    try {
      const n = await loadJson('notes.json');
      if (!validateNotes(n).length) notes = n;
    } catch {
      notes = {};
    }
    const currentMethods = await loadCurrentMethods();
    let sources = null;
    try {
      const [checks, index] = await Promise.all([loadJson('code-checks.json'), loadJson('../source-verification/records/index.json')]);
      if (!validateCodeChecks(checks).length) sources = { checks, verified: verifiedFromIndex(index) };
    } catch {
      sources = null;
    }

    const r = await readFromAny(list.nodes.map((n) => n.url), { contract: GOVERNANCE_ADDRESS, chainId: list.chainId, voteBlocks: VOTE_BLOCKS });
    const skipped = r.errors.length ? ` (${r.errors.map((x) => new URL(x.url).hostname).join(', ')} did not answer)` : '';
    $('status').textContent = `Read from ${new URL(r.url).hostname} at block ${r.head.height.toLocaleString('en-US')}, ${new Date().toLocaleTimeString()}${skipped}.`;

    const proposals = [...r.proposals].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || a.voteStartHeight - b.voteStartHeight);
    const explained = proposals.map((p) => explain(p, { head: r.head, names, votes: r.votes, msPerBlock: r.votes?.msPerBlock ?? undefined }));
    const counts = {};
    for (const e of explained) counts[e.stage] = (counts[e.stage] ?? 0) + 1;
    const summary = $('summary');
    summary.replaceChildren();
    if (!proposals.length) {
      summary.append(el('div', { class: 'answer good' }, el('p', { class: 'answer-big' }, el('strong', { text: 'Nothing to vote on right now.' })), el('p', { text: 'No proposals right now: nothing is in review, being voted on or waiting to be applied.' })));
    } else {
      const parts = Object.entries(counts).map(([stage, n]) => `${n} ${stage.toLowerCase()}`);
      summary.append(el('div', { class: 'answer unsure' }, el('p', { class: 'answer-big' }, el('strong', { text: `${proposals.length} proposal${proposals.length === 1 ? '' : 's'} right now: ${parts.join(', ')}.` }))));
    }
    const twins = twinsOf(proposals);
    const box = $('proposals');
    box.replaceChildren();
    for (const [i, p] of proposals.entries()) {
      const codeHashes = {};
      for (const [j, op] of p.operations.entries()) if (op.type === 'upload_contract') codeHashes[j] = await fingerprint(op.bytecode);
      box.append(proposalCard(p, explained[i], { names, known, codeHashes, votes: r.votes, launched: r.launched ?? {}, currentMethods, twins, notes, sources }));
    }
    openLinkedProposal();
  } catch (err) {
    $('status').className = 'result bad';
    $('status').textContent = plainError(err);
  } finally {
    busy = false;
    $('refresh').disabled = false;
  }
}

$('refresh').addEventListener('click', check);
check();
