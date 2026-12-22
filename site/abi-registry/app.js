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

// "balance_of" reads as "balance of": the names are the uploader's own words, shown as text.
const spoken = (name) => String(name).replaceAll('_', ' ');

function nameList(methods) {
  const shown = methods.slice(0, 8).map((m) => el('li', { text: spoken(m.name) }));
  if (methods.length > 8) shown.push(el('li', { text: `and ${methods.length - 8} more, in the full list below` }));
  return shown.length ? el('ul', {}, ...shown) : el('p', { text: 'Nothing.' });
}

// The answer in words first; the table with entry points is for people who write code.
function methodTable(abi) {
  const methods = methodList(abi);
  const rows = methods.map((m) => el('tr', {},
    el('td', {}, el('strong', { text: m.name }), m.description ? el('div', { class: 'notes', text: m.description }) : null),
    el('td', { text: m.readOnly ? 'reads' : 'changes something' }),
    el('td', { text: m.argument || '(nothing)' }),
    el('td', {}, el('code', { text: m.entryHex }))));
  return el('div', {},
    el('div', { class: 'dev-can' },
      el('section', {}, el('h3', { text: '✍️ It can change' }), nameList(methods.filter((m) => !m.readOnly))),
      el('section', {}, el('h3', { text: '👀 It can tell you' }), nameList(methods.filter((m) => m.readOnly)))),
    el('details', {}, el('summary', { text: `All ${methods.length} functions, for code` }),
      el('table', { class: 'methods' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Function' }), el('th', { text: 'Does' }), el('th', { text: 'Takes' }), el('th', { text: 'Entry point' }))),
        el('tbody', {}, ...rows))));
}

function countLine(name, abi) {
  const methods = methodList(abi);
  const writes = methods.filter((m) => !m.readOnly).length;
  return el('p', { class: 'dev-big', text: `${name} can do ${methods.length} thing${methods.length === 1 ? '' : 's'}: ${writes} change something, ${methods.length - writes} only answer questions.` });
}

function show(kind, ...parts) {
  $('answer').replaceChildren(el('div', { class: `answer ${kind}` }, ...parts.map((p) => (typeof p === 'string' ? el('p', { text: p }) : p))));
}

let latest = 0; // a slow answer never replaces a newer one
async function lookUp(raw) {
  const mineNow = latest += 1;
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

  if (mineNow !== latest) return;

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
      countLine(known.name, mine.abi),
      methodTable(mine.abi),
      el('p', {}, copyButton(JSON.stringify(mine.abi, null, 1), 'Copy ABI'), ' ', copyButton(address, 'Copy address'), ' ',
        // Upgrade pass: try its read functions with no code.
        el('a', { href: `../contract-playground/?address=${encodeURIComponent(address)}`, text: 'Try its read functions in the playground' })),
      el('details', {}, el('summary', { text: 'Checked: where this comes from' }),
        el('p', {}, el('strong', { text: `${what}: checked ABI “${mine.entry.name}”` })),
        sourceLine(mine.entry.source),
        mine.entry.note ? el('p', { class: 'notes', text: mine.entry.note }) : null,
        chainLine ? el('p', { class: 'notes', text: chainLine }) : null));
    return;
  }
  if (chain.abi) {
    show('unsure',
      el('p', {}, el('strong', { text: 'ABI attached on the chain by the uploader: not checked' })),
      'Nobody has checked this ABI against the contract\'s code. Function names could be wrong or misleading, so do not trust them alone before you sign.',
      countLine('By its own words, it', chain.abi),
      methodTable(chain.abi),
      el('p', {}, copyButton(JSON.stringify(chain.abi, null, 1), 'Copy ABI'), ' ', copyButton(address, 'Copy address')));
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
  // Something real on the first screen: the contract in the link, or KOIN.
  const asked = new URLSearchParams(location.search).get('address');
  if (!latest) {
    $('address').value = (asked ?? '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK').slice(0, 40);
    lookUp($('address').value);
  }
} catch (e) {
  const msg = `The registry file has a problem: ${e.message}`;
  $('contracts').replaceChildren(el('tr', {}, el('td', { colspan: '3', text: msg })));
  $('standards').replaceChildren();
}
