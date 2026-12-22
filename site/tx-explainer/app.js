// Transaction explainer page. READ ONLY: no wallet, no key; nothing is signed or sent. Pasting a
// transaction here does not send it. Everything decoded from the transaction or read from the chain
// is shown with textContent, never as HTML.

import { explainTransaction, fetchTransaction, loadAbiRegistry, makeContext, parseInput, MAINNET_CHAIN_ID } from '../lib/tools/tx-explainer/src/explain.js';
import { loadSiteFiles, reachableNode, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { plainError } from '../assets/errors.js';
import { copyButton } from '../assets/copy.js';
import { actions, keepNodes } from '../assets/viewer.js';
import { headline } from './headline.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const NODES = {
  mainnet: 'https://api.koinos.io',
  local: 'http://127.0.0.1:8280',
};
const BACKUP_NODE = 'https://api.koinosblocks.com'; // asked only when the usual mainnet node does not answer
const LEVEL_WORDS = { danger: 'Do not sign', warning: 'Check this', info: 'Good to know', ok: 'Fine' };
// A transaction looked up by its id was already sent: "do not sign" would come too late.
const SENT_WORDS = { ...LEVEL_WORDS, danger: 'Serious' };
const VERDICT_CLASS = { danger: 'danger', warning: 'unsure', ok: 'good' };

const $ = (id) => document.getElementById(id);
const ui = {
  input: $('input'), network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), explain: $('explain'),
  status: $('status'), results: $('results'), verdict: $('verdict'), operations: $('operations'), findings: $('findings'),
  headerRows: $('header-rows'), resultBox: $('result-box'), receipt: $('receipt'), events: $('events'), examples: $('examples'),
};

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

function say(text, kind = '') {
  ui.status.replaceChildren(el('span', { class: kind, text }));
}

function nodeUrl() {
  const choice = ui.network.value;
  if (choice === 'offline') return null;
  if (choice !== 'custom') return NODES[choice];
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}

let lists = null;
async function loadLists() {
  if (!lists) {
    const base = new URL('../', location.href).href;
    const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiRegistry(base)]);
    lists = { files: site.files, registry: abi.registry, abis: abi.abis, notes: [...site.notes, ...abi.notes] };
  }
  return lists;
}

ui.network.addEventListener('change', () => {
  ui.customRow.hidden = ui.network.value !== 'custom';
});
ui.explain.addEventListener('click', () => run());

let busy = false;
async function run() {
  if (busy) return;
  let parsed;
  let url;
  try {
    parsed = parseInput(ui.input.value);
    url = nodeUrl();
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  if (parsed.id && !url) {
    say('To look up a transaction id, pick a network (not "Do not read the chain").', 'bad');
    return;
  }
  const sent = Boolean(parsed.id);
  busy = true;
  ui.explain.disabled = true;
  ui.results.hidden = true;
  try {
    say('Reading the lists…');
    const l = await loadLists();
    let chainId = MAINNET_CHAIN_ID;
    if (url) {
      say('Connecting to the node…');
      if (ui.network.value === 'mainnet') ({ url, chainId } = await reachableNode([url, BACKUP_NODE]));
      else chainId = await readChainId(url);
      if (ui.network.value === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
      if (ui.network.value === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    }
    if (parsed.id) {
      say('Getting the transaction from the node…');
      parsed = await fetchTransaction(url, parsed.id);
    }
    say('Reading the transaction…');
    const ctx = makeContext({ chainId, files: l.files, notes: l.notes, registry: l.registry, abis: l.abis, chain: url ? { url } : null });
    const report = await explainTransaction(parsed, ctx);
    render(sent ? alreadySent(report) : report, sent);
    say(sent ? 'Done. This page only read it.' : 'Done. Nothing was signed or sent.', 'ok');
  } catch (error) {
    say(plainError(error, 'Could not explain it: '), 'bad');
  } finally {
    busy = false;
    ui.explain.disabled = false;
  }
}

/** The same report in words that fit a transaction that is already on the chain: signing is behind us. */
export function alreadySent(r) {
  const past = (text) => String(text).replace(/ ?Do not sign[^.]*\./g, '').replace(/ ?If you did not write this code, do not sign\./g, '').replace(/: do not sign unless you know what it is\./g, '.').trim();
  const serious = r.findings.filter((f) => f.level === 'danger').length;
  const check = r.findings.filter((f) => f.level === 'warning').length;
  const things = (n) => `${n} thing${n === 1 ? '' : 's'}`;
  const failed = r.findings.some((f) => f.where === 'result');
  const text = failed ? 'Already sent, but it failed: nothing changed except the Mana it used.'
    : serious ? `Already sent, with ${serious} serious warning${serious === 1 ? '' : 's'}. It cannot be undone. If it gave spending rights, you can still cancel those.`
    : check ? `Already sent, with ${things(check)} to check.` : 'Already sent. Nothing worrying found.';
  return {
    ...r,
    verdict: { ...r.verdict, text },
    findings: r.findings.map((f) => ({ ...f, text: past(f.text) })).filter((f) => f.text),
  };
}

function finding(f, words) {
  const li = el('li', { class: `finding level-${f.level}` }, el('span', { class: `pill pill-${f.level}`, text: words[f.level] }), ' ', el('span', { text: f.text }));
  if (f.where) li.append(' ', el('span', { class: 'hint', text: `(${f.where})` }));
  return li;
}

/** Upgrade pass: a link that opens this explanation again, for a sent transaction id on mainnet or the kit. */
export function shareLinkFor(input, network, href) {
  const id = String(input).trim();
  if (!/^0x1220[0-9a-f]{64}$/.test(id) || !['mainnet', 'local'].includes(network)) return null;
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('id', id);
  if (network === 'local') url.searchParams.set('network', 'local');
  return url.href;
}

function render(r, sent = false) {
  ui.verdict.className = `answer ${VERDICT_CLASS[r.verdict.level]}`;
  const big = headline(r, { sent }); // what it does in a few words, when we can say it; the verdict always stays
  ui.verdict.replaceChildren(el('p', { class: 'answer-big' }, el('strong', { text: big ?? r.verdict.text })), ...(big ? [el('p', { text: r.verdict.text })] : []));
  const share = shareLinkFor(ui.input.value, ui.network.value, location.href);
  if (share) ui.verdict.append(el('p', {}, copyButton(share, 'Copy a link to this explanation')));

  // After a sent transaction the useful next step is its wallet: cancel what it allowed, or see the rest.
  // A sponsor may have paid: the wallet to look at is the one that gave the approval, then the one it was for.
  const inHeader = (label) => r.header.find((h) => h.label === label)?.value;
  const wallet = r.operations.find((o) => o.approvedBy)?.approvedBy ?? inHeader('For account') ?? inHeader('Paid by (Mana)');
  const q = wallet ? `?address=${encodeURIComponent(wallet)}${ui.network.value === 'local' ? '&network=local' : ''}` : '';
  const showNext = sent && wallet && ['mainnet', 'local'].includes(ui.network.value);
  ui.verdict.append(...keepNodes(showNext ? actions([
    { label: '✋ See what this wallet allows', href: `../allowances/${q}`, primary: r.verdict.level === 'danger' },
    { label: '📜 See this wallet\'s history', href: `../wallet-history/${q}` },
  ]) : null));

  ui.operations.replaceChildren();
  for (const op of r.operations) {
    const worst = op.warnings.reduce((w, x) => (['danger', 'warning', 'info', 'ok'].indexOf(x.level) < ['danger', 'warning', 'info', 'ok'].indexOf(w) ? x.level : w), 'ok');
    const li = el('li', { class: `finding level-${worst}` }, el('strong', { text: op.text }));
    if (op.args?.length) {
      const d = el('details', {}, el('summary', { text: `Function ${op.method}: its inputs` }));
      const t = el('table');
      for (const a of op.args) t.append(el('tr', {}, el('td', {}, el('code', { text: a.name })), el('td', { class: 'addr', text: a.value })));
      d.append(t);
      li.append(d);
    }
    ui.operations.append(li);
  }

  ui.findings.replaceChildren();
  const shown = r.findings.filter((f) => f.level !== 'ok');
  for (const f of shown) ui.findings.append(finding(f, sent ? SENT_WORDS : LEVEL_WORDS));
  if (!shown.length) ui.findings.append(el('li', { text: 'None.' }));

  ui.resultBox.hidden = !r.receiptText;
  ui.receipt.textContent = r.receiptText ?? '';
  ui.events.replaceChildren(...r.events.map((e) => el('li', { text: e.text })));

  ui.headerRows.replaceChildren(...r.header.map((h) => el('tr', {}, el('th', { text: h.label }), el('td', { class: 'addr', text: h.value }))));
  ui.results.hidden = false;
}

// Example buttons, from examples.json (made-up addresses; nothing there was signed or sent).
(async () => {
  try {
    const res = await fetch('examples.json', { cache: 'no-cache' });
    const { examples } = await res.json();
    for (const e of examples) {
      const b = el('button', { type: 'button', class: 'secondary', text: String(e.label) });
      b.addEventListener('click', async () => {
        ui.input.value = JSON.stringify(e.transaction, null, 2);
        // Examples use made-up addresses, so they are explained without reading the chain, just this once.
        // The network setting is put back afterwards, so a pasted transaction is still checked on chain.
        const before = ui.network.value;
        ui.network.value = 'offline';
        try {
          await run();
        } finally {
          ui.network.value = before;
          ui.customRow.hidden = before !== 'custom';
        }
        if (before !== 'offline') ui.status.append(el('span', { class: 'hint', text: ' This example was explained without reading the chain (its addresses are made up). Your own transactions are still checked on the network you picked.' }));
      });
      ui.examples.append(b);
    }
  } catch {
    ui.examples.textContent = '(examples could not be loaded)';
  }
})();

// A transaction id in the link (?id=0x1220…, from the wallet history page) is filled in and read
// right away: looking up a sent transaction only reads public data. ?network=local picks the kit.
const params = new URLSearchParams(location.search);
const linkedId = params.get('id');
if (linkedId && /^0x1220[0-9a-f]{64}$/.test(linkedId)) {
  if (params.get('network') === 'local') {
    ui.network.value = 'local';
    ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
  }
  ui.input.value = linkedId;
  run();
}
