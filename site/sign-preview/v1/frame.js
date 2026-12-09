// The inside of the transaction preview box. An app's page opens this in a sandboxed frame (via
// preview.js), sends it ONE transaction, and gets back Continue or Cancel.
//
// READ ONLY: no key, no wallet. Nothing is signed or sent from here. Everything shown that comes from
// the transaction, the app or the chain is set with textContent, never as HTML.
// Decoding uses only the ABIs from this site's registry and the standard token ABI (see
// tools/tx-explainer/src/explain.js): never an ABI from the app or the chain (CVE-2026-41242).

import { explainTransaction, loadAbiRegistry, makeContext, checkTransaction, checkIntegrity, MAINNET_CHAIN_ID } from '../../lib/tools/tx-explainer/src/explain.js';
import { loadSiteFiles, readChainId } from '../../lib/tools/wallet-scanner/src/scanner.js';

const MSG = 'koinos-tx-preview';
const MAINNET_NODE = 'https://api.koinos.io';
const ENABLE_MS = 800; // Continue waits a moment after the answer shows: no accidental double click
const LEVEL_WORDS = { danger: 'Do not sign', warning: 'Check this', info: 'Good to know', ok: 'Fine' };
const VERDICT_CLASS = { danger: 'danger', warning: 'unsure', ok: 'good' };
const RANK = ['danger', 'warning', 'info', 'ok'];

const $ = (id) => document.getElementById(id);
const ui = {
  app: $('app'), status: $('status'), verdict: $('verdict'), topWarnings: $('top-warnings'), opsTitle: $('ops-title'), operations: $('operations'),
  more: $('more'), notes: $('notes'), headerRows: $('header-rows'), go: $('go'), cancel: $('cancel'),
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

/**
 * Which node to read. node = a URL from the app, null ("do not read the chain"), or undefined
 * (the official mainnet node for a mainnet transaction, else none). Throws on a bad URL.
 * A mainnet transaction (or one that names no chain) is ALWAYS read from the official node: the app's own
 * node could say an attacker's address is "verified code" or "an app" (audit AB-040). An app's node is
 * only used for a test chain transaction, and only if it is on that same chain (see explain()).
 */
export function pickNode(node, tx) {
  if (node === null) return null;
  const chainId = tx?.header?.chain_id;
  if (!chainId || chainId === MAINNET_CHAIN_ID) return MAINNET_NODE;
  if (typeof node === 'string' && node) {
    let url;
    try {
      url = new URL(node);
    } catch {
      throw new Error('The app gave a node address that is not a web address.');
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The app gave a node address that is not https:// or http://.');
    return url.href;
  }
  return null;
}

let answered = false;
let appOrigin = null;
let requestId = null;

function answer(confirm) {
  if (answered || !appOrigin) return;
  answered = true;
  ui.go.disabled = true;
  ui.cancel.disabled = true;
  window.parent.postMessage({ type: MSG, kind: 'answer', id: requestId, confirm: confirm === true }, appOrigin);
}

function allowContinue(level, blocked = false) {
  if (blocked) {
    // What would be signed is not what is shown: there is nothing to continue to.
    ui.go.textContent = 'Cannot continue';
    ui.go.className = 'secondary risky';
    return;
  }
  if (level === 'danger') {
    ui.go.textContent = 'Continue anyway';
    ui.go.className = 'secondary risky';
  }
  setTimeout(() => {
    if (!answered) ui.go.disabled = false;
  }, ENABLE_MS);
}

function say(text, kind = '') {
  ui.status.className = `status ${kind}`;
  ui.status.textContent = text;
}

function worst(list) {
  return list.reduce((w, x) => (RANK.indexOf(x.level) < RANK.indexOf(w) ? x.level : w), 'ok');
}

function render(r, extraNotes) {
  ui.verdict.className = `verdict ${VERDICT_CLASS[r.verdict.level]}`;
  ui.verdict.replaceChildren(el('strong', { text: r.verdict.text }));
  ui.verdict.hidden = false;
  // Warnings about the whole transaction (its network, whether what is shown is what gets signed).
  const whole = r.findings.filter((f) => !String(f.where).startsWith('operation') && (f.level === 'danger' || f.level === 'warning'));
  ui.topWarnings.replaceChildren(...whole.map((w) => el('li', {}, el('span', { class: `pill pill-${w.level}`, text: LEVEL_WORDS[w.level] }), ' ', el('span', { text: w.text }))));
  ui.opsTitle.hidden = false;
  ui.operations.replaceChildren();
  for (const op of r.operations) {
    const li = el('li', { class: `op level-${worst(op.warnings)}` }, el('p', { class: 'what', text: op.text }));
    const shown = op.warnings.filter((w) => w.level === 'danger' || w.level === 'warning');
    if (shown.length) {
      const ul = el('ul', { class: 'warnings' });
      for (const w of shown) ul.append(el('li', {}, el('span', { class: `pill pill-${w.level}`, text: LEVEL_WORDS[w.level] }), ' ', el('span', { text: w.text })));
      li.append(ul);
    }
    ui.operations.append(li);
  }
  const notes = [...extraNotes.map((text) => ({ level: 'info', text })), ...r.findings.filter((f) => f.level === 'info')];
  ui.notes.replaceChildren(...notes.map((n) => el('li', { text: n.text })));
  ui.headerRows.replaceChildren(...r.header.map((h) => el('tr', {}, el('th', { text: h.label }), el('td', { class: 'addr', text: h.value }))));
  ui.more.hidden = false;
}

async function explain(tx, nodeOption) {
  const extraNotes = [];
  let url = null;
  try {
    url = pickNode(nodeOption, tx);
  } catch (e) {
    extraNotes.push(`${e.message} The chain was not read.`);
  }
  const base = new URL('../../', location.href).href;
  const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiRegistry(base)]);
  // The lists are picked by the transaction's own network, never by the node the app named.
  const txChain = typeof tx.header?.chain_id === 'string' && tx.header.chain_id ? tx.header.chain_id : null;
  let chainId = txChain ?? MAINNET_CHAIN_ID;
  if (url) {
    try {
      const nodeChain = await readChainId(url);
      if (url !== `${MAINNET_NODE}/` && url !== MAINNET_NODE && nodeChain === MAINNET_CHAIN_ID) {
        extraNotes.push('The node the app named says it is Koinos mainnet, but it is not the official node, so it was not read.');
        url = null;
      } else if (txChain && nodeChain !== txChain) {
        extraNotes.push('The node the app named is on another network than this transaction, so it was not read.');
        url = null;
      } else {
        chainId = nodeChain;
      }
    } catch (e) {
      extraNotes.push(`Could not reach the node (${String(e?.message ?? e).slice(0, 80)}), so only the lists were used.`);
      url = null;
    }
  }
  if (!url) extraNotes.push('The chain was not read: names, decimals and who an address is come from the lists only.');
  const ctx = makeContext({ chainId, files: site.files, notes: [...site.notes, ...abi.notes], registry: abi.registry, abis: abi.abis, chain: url ? { url } : null });
  return { result: await explainTransaction({ transaction: tx }, ctx), extraNotes };
}

async function onRequest(event) {
  const data = event.data;
  if (event.source !== window.parent || !data || data.type !== MSG || data.kind !== 'explain') return;
  if (appOrigin) return; // one transaction per box
  if (typeof data.id !== 'string' || !/^[0-9a-f]{32}$/.test(data.id)) return;
  appOrigin = event.origin;
  requestId = data.id;
  ui.app.textContent = appOrigin === 'null' ? 'a page with no address' : appOrigin;
  // First and on its own: is what is shown what a signature would cover? If not, or if that cannot be
  // checked for a transaction that already has an id, Continue stays off, whatever happens next.
  let blocked = false;
  try {
    blocked = (await checkIntegrity(data.transaction ?? {})).some((w) => w.level === 'danger');
  } catch {
    blocked = data.transaction?.id !== undefined;
  }
  try {
    checkTransaction(data.transaction);
    const { result, extraNotes } = await explain(data.transaction, data.node);
    if (answered) return;
    render(result, extraNotes);
    say('');
    ui.status.hidden = true;
    allowContinue(result.verdict.level, blocked || result.findings.some((f) => f.where === 'header' && f.level === 'danger'));
  } catch (e) {
    if (answered) return;
    const why = String(e?.message ?? e).slice(0, 200);
    say(blocked
      ? `We could not explain this transaction (${why}), and what it shows is not what a signature would cover. Press Cancel.`
      : `We could not explain this transaction (${why}). Check it carefully in your wallet, or press Cancel.`, 'bad');
    allowContinue('warning', blocked);
  }
}

ui.cancel.addEventListener('click', () => answer(false));
ui.go.addEventListener('click', () => answer(true));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') answer(false);
});

if (window.parent === window) {
  say('This box only works inside an app, when it asks you to sign a transaction. To read a transaction yourself, use the transaction explainer.', 'bad');
  ui.cancel.disabled = true;
} else {
  window.addEventListener('message', onRequest);
  window.parent.postMessage({ type: MSG, kind: 'ready' }, '*'); // carries nothing: safe for any parent
  ui.cancel.focus();
}
