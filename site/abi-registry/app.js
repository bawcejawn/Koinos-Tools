// Contract ABI registry page. Shows the ABI for a contract from the registry or the token list, and
// the one attached on chain (read live from the official Koinos node). READ ONLY: no wallet, no key,
// nothing is signed or sent. Everything from the chain or a data file is shown as text
// (textContent), never as HTML, and only https:// links become clickable.

import {
  KOINOS_ADDRESS, compareAbis, lookup, methodList, normalizeAbi, validateRegistry,
} from '../lib/tools/abi-registry/src/abi.js';
import { readChainAbi, readOnlyRpc } from '../lib/tools/abi-registry/src/chain.js';
import { copyButton } from '../assets/copy.js';

const MAINNET_NODE = 'https://api.koinos.io';
const $ = (id) => document.getElementById(id);
const call = readOnlyRpc(MAINNET_NODE, { timeoutMs: 15_000 });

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

function link(url, text) {
  let ok = false;
  try { ok = new URL(url).protocol === 'https:'; } catch { /* not a link */ }
  if (!ok) return document.createTextNode(text);
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text });
}

// Where an ABI comes from: public source code at a fixed commit, or the ABI its owner attached on
// chain, copied with the code fingerprint it came with.
function sourceLink(source) {
  if (source.onChain) return link(`https://koinosscan.com/address/${source.onChain}`, `${source.author} · on chain · ${source.copied}`);
  const host = (() => { try { return new URL(source.url).hostname; } catch { return ''; } })();
  return link(source.url, host ? `${source.author} · ${host}` : source.author);
}

function sourceLine(source) {
  if (source.onChain) {
    return el('p', {}, document.createTextNode('Copied from the ABI its owner attached on chain ('), sourceLink(source),
      document.createTextNode(`, code fingerprint ${source.codeSha256.slice(0, 12)}…), and tested against mainnet every week. ${source.license}.`));
  }
  return el('p', {}, document.createTextNode('From public source code: '), sourceLink(source), document.createTextNode(`. License: ${source.license}.`));
}

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

let registry = null;
let tokens = [];
const abiCache = new Map();

async function registryAbi(id) {
  const entry = registry.abis.find((a) => a.id === id);
  if (!abiCache.has(id)) abiCache.set(id, getJson(entry.file).then(normalizeAbi));
  return { entry, abi: await abiCache.get(id) };
}

function methodTable(abi) {
  const rows = methodList(abi).map((m) => el('tr', {},
    el('td', {}, el('strong', { text: m.name }), m.description ? el('div', { class: 'notes', text: m.description }) : null),
    el('td', { text: m.readOnly ? 'reads' : 'changes something' }),
    el('td', { text: m.argument || '(nothing)' }),
    el('td', {}, el('code', { text: m.entryHex }))));
  return el('table', { class: 'methods' },
    el('thead', {}, el('tr', {}, el('th', { text: 'Function' }), el('th', { text: 'Does' }), el('th', { text: 'Takes' }), el('th', { text: 'Entry point' }))),
    el('tbody', {}, ...rows));
}

function show(kind, ...parts) {
  $('answer').replaceChildren(el('div', { class: `answer ${kind}` }, ...parts.map((p) => (typeof p === 'string' ? el('p', { text: p }) : p))));
}

async function lookUp(raw) {
  const address = String(raw ?? '').trim();
  if (!KOINOS_ADDRESS.test(address)) {
    show('danger', 'That is not a Koinos address. It starts with 1 and has 26 to 35 letters and digits.');
    return;
  }
  show('unsure', 'Looking up…');
  const known = registry ? lookup(address, { registry, tokens }) : null;
  const [mine, chain] = await Promise.all([
    known ? registryAbi(known.abiId).catch((e) => ({ error: e.message })) : null,
    readChainAbi(call, address).catch((e) => ({ unreachable: e.message })),
  ]);

  const chainLine = (() => {
    if (chain.unreachable) return `Could not read the chain just now (${chain.unreachable}).`;
    if (!chain.published) return 'No ABI is attached on the chain.';
    if (chain.error) return `The ABI attached on the chain is not usable: ${chain.error}`;
    if (mine?.abi) {
      const diff = compareAbis(mine.abi, chain.abi);
      return diff.same ? 'The ABI attached on the chain lists the same functions.' : `The ABI attached on the chain is different (only there: ${diff.onlyB.length}, only here: ${diff.onlyA.length}). Use the one above.`;
    }
    return null;
  })();

  if (mine?.abi) {
    const what = known.from === 'registry' ? `${known.name}` : `${known.name}, a token on the token list`;
    show('good',
      el('p', {}, el('strong', { text: `${what}: checked ABI “${mine.entry.name}”` })),
      sourceLine(mine.entry.source),
      mine.entry.note ? el('p', { class: 'notes', text: mine.entry.note }) : null,
      chainLine ? el('p', { class: 'notes', text: chainLine }) : null,
      el('p', {}, copyButton(JSON.stringify(mine.abi, null, 1), 'Copy ABI'), ' ', copyButton(address, 'Copy address'), ' ',
        // Upgrade pass: try its read functions with no code.
        el('a', { href: `../contract-playground/?address=${encodeURIComponent(address)}`, text: 'Try its read functions in the playground' })),
      methodTable(mine.abi));
    return;
  }
  if (chain.abi) {
    show('unsure',
      el('p', {}, el('strong', { text: 'ABI attached on the chain by the uploader: not checked' })),
      'Nobody has checked this ABI against the contract\'s code. Function names could be wrong or misleading, so do not trust them alone before you sign.',
      el('p', {}, copyButton(JSON.stringify(chain.abi, null, 1), 'Copy ABI'), ' ', copyButton(address, 'Copy address')),
      methodTable(chain.abi));
    return;
  }
  // Only say "none" when both places were really read.
  if (!registry || chain.unreachable || mine?.error) {
    show('unsure',
      el('p', {}, el('strong', { text: 'Could not check this address' })),
      registry && !mine?.error ? null : 'Our own list did not load.',
      chainLine,
      'So we do not know yet if it has an ABI. Reload the page and try again in a minute.');
    return;
  }
  show('unsure',
    el('p', {}, el('strong', { text: 'No ABI found for this address' })),
    chainLine ?? '',
    'Wallets will show calls to it only as numbers. If it is your contract, attach the ABI when you upload it, or ask for it to be added to this list.');
}

function fillLists() {
  const ids = new Map(registry.abis.map((a) => [a.id, a]));
  $('count').textContent = `(${registry.contracts.length} contracts, ${registry.abis.length} ABIs)`;
  $('contracts').replaceChildren(...registry.contracts.map((c) => {
    const abi = ids.get(c.abi);
    const button = el('button', { type: 'button', class: 'secondary', 'data-demo': c.address, text: c.name });
    return el('tr', {}, el('td', {}, button, el('div', { class: 'notes', text: c.address })), el('td', { text: abi.name }), el('td', {}, sourceLink(abi.source)));
  }));
  $('standards').replaceChildren(...registry.abis.filter((a) => a.kind === 'standard').map((a) => el('tr', {},
    el('td', {}, el('strong', { text: a.name })), el('td', { text: a.note ?? '' }), el('td', {}, sourceLink(a.source)))));
  $('updated').textContent = `List updated ${registry.updated}.`;
}

document.addEventListener('click', (event) => {
  const demo = event.target.closest('[data-demo]');
  if (!demo) return;
  $('address').value = demo.dataset.demo;
  lookUp(demo.dataset.demo);
  $('answer').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});
$('lookup').addEventListener('click', () => lookUp($('address').value));
$('address').addEventListener('keydown', (e) => { if (e.key === 'Enter') lookUp($('address').value); });

try {
  const [r, list] = await Promise.all([getJson('registry.json'), getJson('../token-list/mainnet.json').catch(() => null)]);
  const problems = validateRegistry(r);
  if (problems.length) throw new Error(problems[0]);
  registry = r;
  tokens = Array.isArray(list?.tokens) ? list.tokens : [];
  fillLists();
} catch (e) {
  const msg = `The registry file has a problem: ${e.message}`;
  $('contracts').replaceChildren(el('tr', {}, el('td', { colspan: '3', text: msg })));
  $('standards').replaceChildren();
}
