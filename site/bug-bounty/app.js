// Bug bounty board: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the list, the chain or a person is shown as text (textContent), never as HTML.
// Balances are read through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { SEVERITIES, SEVERITY_WORDS, fundingStatus, loadBounties, paidTotal, postUrl, readFunding } from '../lib/tools/bug-bounty/src/bug-bounty.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const ui = { show: $('show'), network: $('network'), status: $('status'), list: $('bounties'), post: $('post') };
const EXPLORER = (a) => `https://koinosscan.com/address/${encodeURIComponent(a)}`;
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('show') === 'all') ui.show.value = 'all';
ui.post.href = postUrl();
ui.post.target = '_blank';
ui.post.rel = 'noopener noreferrer';

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}
function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function link(text, href, outside = true) {
  const a = el('a', text);
  a.href = href;
  if (outside) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

let all = [];
const funding = new Map(); // bounty id -> status

function card(b) {
  const box = el('article', '', `bounty-card is-${b.status}`);
  box.dataset.bounty = b.id;
  box.append(el('h3', `🐞 ${b.project}`));
  const f = funding.get(b.id);
  box.append(el('p', f ? f.text : 'Checking the reward money…', `result bounty-funding ${f ? { funded: 'good', short: 'warn', empty: 'bad', closed: '', error: 'warn' }[f.state] : ''}`));
  const rewards = el('ul', '', 'bounty-rewards');
  for (const s of SEVERITIES) {
    if (b.rewards[s] === undefined) continue;
    const li = el('li');
    li.append(el('strong', `${formatUnits(b.rewards[s], b.token.decimals)} ${b.token.symbol}`), ` · ${SEVERITY_WORDS[s]}`);
    rewards.append(li);
  }
  box.append(rewards);
  const scope = el('p', '', 'hint');
  scope.append('In scope: ');
  b.contracts.forEach((c, i) => {
    if (i) scope.append(', ');
    scope.append(link(`${c.slice(0, 6)}…${c.slice(-4)}`, `../contract-safety/?address=${encodeURIComponent(c)}`, false));
  });
  scope.append(` · Reward money at `, link(`${b.fundsAt.slice(0, 6)}…${b.fundsAt.slice(-4)}`, EXPLORER(b.fundsAt)), ` · Posted ${b.posted}`);
  box.append(scope);
  const paid = b.paid ?? [];
  if (paid.length) {
    const d = el('details');
    d.append(el('summary', `${paid.length} payout${paid.length === 1 ? '' : 's'}: ${formatUnits(paidTotal(b), b.token.decimals)} ${b.token.symbol} in all`));
    const ul = el('ul');
    for (const x of paid) {
      const li = el('li', `${x.date}: ${formatUnits(x.amount, b.token.decimals)} ${b.token.symbol} (${x.severity}) `);
      li.append(link('see the payment', `../tx-explainer/?id=${encodeURIComponent(x.tx)}`, false));
      ul.append(li);
    }
    d.append(ul);
    box.append(d);
  }
  const actions = el('p', '', 'row');
  if (b.status === 'open') actions.append(link('Report privately', b.contact));
  if (b.status === 'open') actions.append(' · ');
  actions.append(link('The bounty on GitHub', `https://github.com/bawcejawn/Koinos-Tools/issues/${b.issue}`));
  box.append(actions);
  return box;
}

function draw() {
  // A filter over an empty list is only noise.
  ui.show.hidden = document.querySelector('label[for="show"]').hidden = !all.length;
  const shown = ui.show.value === 'all' ? all : all.filter((b) => b.status === 'open');
  ui.list.replaceChildren(...shown.map(card));
  $('example').hidden = shown.length > 0; // the example stands in only while there is no real one
  if (!shown.length) ui.list.append(el('p', all.length ? 'No open bounties right now. Choose "All" to see closed ones.' : 'No bounties posted yet. Running a Koinos project? Press Post a bounty.', 'hint'));
}

async function start() {
  say('Loading the bounties…');
  const { bounties, problem } = await loadBounties(new URL('../', location.href).href);
  all = bounties;
  draw();
  if (problem) return say(problem, 'bad');
  say(`${all.filter((b) => b.status === 'open').length} open bount${all.filter((b) => b.status === 'open').length === 1 ? 'y' : 'ies'}. Checking that each is funded…`);
  const reader = createReader({ network: ui.network.value });
  for (const b of all) {
    if (b.status === 'closed') {
      funding.set(b.id, fundingStatus(b, 0n));
      continue;
    }
    try {
      funding.set(b.id, fundingStatus(b, await readFunding(reader, b)));
    } catch (e) {
      funding.set(b.id, { state: 'error', text: plainError(e, 'Could not check the reward money: ') });
    }
    draw();
  }
  draw();
  say(all.length ? 'Done. Nothing was signed or sent.' : '', all.length ? 'ok' : '');
}

ui.show.addEventListener('change', draw);
ui.network.addEventListener('change', () => {
  funding.clear();
  start();
});
start();
