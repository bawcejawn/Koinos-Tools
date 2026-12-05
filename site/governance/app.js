// Governance tracker page. Reads the proposals in the Governance contract and the newest block
// headers from the checked public node list (../health-board/nodes.json), trying the next node when
// one fails. Everything from a node or a file is shown as text (textContent), never as HTML.
// Nothing is signed or sent; no wallet is used.

import { validateNodeList } from '../lib/tools/health-board/src/health.js';
import { GOVERNANCE_ADDRESS, describeOperation, explain, fingerprint, isAddress, namesFromWatchlist, readFromAny, shortId } from '../lib/tools/governance/src/governance.js';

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

function copyButton(text) {
  const b = el('button', { type: 'button', class: 'copy', text: 'Copy' });
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = 'Copied ✓';
    } catch {
      b.textContent = 'Select and press Ctrl+C';
    }
    setTimeout(() => { b.textContent = 'Copy'; }, 2500);
  });
  return b;
}

const addressLink = (address) => el('a', { href: EXPLORER(address), target: '_blank', rel: 'noopener noreferrer', class: 'addr', text: address });
const when = (step) => `block ${step.height.toLocaleString('en-US')}, ${step.done ? 'done' : `about ${new Date(step.time).toLocaleString()}`}`;
const pct = (share) => `${Math.round(share * 100)}%`;

async function loadJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

function proposalCard(p, e, { names, known, codeHashes, votes }) {
  const card = el('article', { class: 'card proposal' });
  card.append(
    el('h4', {}, el('span', { class: p.broken ? 'bad' : p.status === 'active' ? 'warn' : p.status === 'approved' ? 'ok' : '', text: p.broken ? `${e.stage}, could not be read` : e.stage }), ` · Proposal ${p.id ? shortId(p.id) : '(no id)'} `, p.id ? copyButton(p.id) : null),
    el('p', { class: 'lead', text: e.summary }),
  );

  if (p.broken) {
    card.append(el('p', { class: 'hint' }, 'Id: ', el('span', { class: 'addr', text: p.id ?? 'unreadable' })));
    return card;
  }

  // Votes.
  if (p.status !== 'pending') {
    const bar = el('progress', { max: String(e.votes.threshold), value: String(Math.min(e.votes.tally, e.votes.threshold)) });
    card.append(
      el('p', {}, el('strong', { text: 'Votes: ' }), `${e.votes.tally.toLocaleString('en-US')} yes blocks of ${e.votes.threshold.toLocaleString('en-US')} needed (${e.votes.thresholdPct}% of the voting blocks).`),
      bar,
    );
  }
  card.append(el('p', { text: e.outlook }));
  if (p.status === 'active' && votes) {
    const recent = e.recent;
    if (recent) {
      const who = el('ul');
      for (const pr of recent.producers) who.append(el('li', {}, addressLink(pr.address), ` voted yes in ${pr.blocks} of these blocks`));
      card.append(el('p', { text: `In the last ${votes.window.blocks.toLocaleString('en-US')} blocks, ${recent.blocks.toLocaleString('en-US')} voted yes (${pct(recent.share)}). Producers voting yes:` }), who);
    } else {
      card.append(el('p', { text: `No yes votes in the last ${votes.window.blocks.toLocaleString('en-US')} blocks.` }));
    }
  }

  // Dates.
  const dates = el('ul');
  dates.append(
    el('li', { text: `Voting starts: ${when(e.timeline.voteStart)}` }),
    el('li', { text: `Voting ends: ${when(e.timeline.voteEnd)}` }),
    el('li', { text: `Applied if it passes: ${when(e.timeline.apply)}` }),
  );
  card.append(el('p', {}, el('strong', { text: 'Dates' })), dates);

  // What it would do, step by step (left out when the one-line summary already says it all).
  const described = p.operations.map((op, i) => describeOperation(op, { names, known, codeHash: codeHashes[i] ?? null }));
  if (described.length > 1 || described[0].details.length) {
    const ops = el('ol');
    for (const d of described) {
      const li = el('li', {}, el('strong', { text: d.title }));
      for (const line of d.details) li.append(el('br'), line);
      ops.append(li);
    }
    card.append(el('p', {}, el('strong', { text: 'What it would do' })), ops);
  }
  card.append(el('p', { class: 'hint' }, `Fee burned: ${e.fee} KOIN. Id: `, el('span', { class: 'addr', text: p.id })));
  return card;
}

async function check() {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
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
      summary.append(el('div', { class: 'answer good' }, el('p', { text: 'No proposals right now: nothing is in review, being voted on or waiting to be applied.' })));
    } else {
      const parts = Object.entries(counts).map(([stage, n]) => `${n} ${stage.toLowerCase()}`);
      summary.append(el('div', { class: 'answer unsure' }, el('p', { text: `${proposals.length} proposal${proposals.length === 1 ? '' : 's'} right now: ${parts.join(', ')}.` })));
    }
    const box = $('proposals');
    box.replaceChildren();
    for (const [i, p] of proposals.entries()) {
      const codeHashes = {};
      for (const [j, op] of p.operations.entries()) if (op.type === 'upload_contract') codeHashes[j] = await fingerprint(op.bytecode);
      box.append(proposalCard(p, explained[i], { names, known, codeHashes, votes: r.votes }));
    }
  } catch (err) {
    $('status').textContent = err.message;
  } finally {
    busy = false;
    $('refresh').disabled = false;
  }
}

$('refresh').addEventListener('click', check);
check();
