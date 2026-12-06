// Chain memory page. READ ONLY: it reads this site's own files (the chain memory, the known contracts
// list and the verified token list). No node, no wallet, nothing signed or sent. Every text from the
// chain (token names and symbols) is shown with textContent, never as HTML.

import { KOINOS_ADDRESS, knownLabels, latestUploads, lookup, mostUpgraded, newContractsOverTime, parseUploads, summarize, topFamilies } from '../lib/tools/chain-memory/src/summary.js';
import { report } from '../assets/viewer.js';
import { plainError } from '../assets/errors.js';

const DATA = '../lib/chain-memory/mainnet/';
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), lookup: $('lookup'), result: $('result'), overview: $('overview'), families: $('families'), upgraded: $('upgraded'), latest: $('latest') };
const n = (x) => Number(x).toLocaleString('en-US');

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

let memory = null; // { index, uploads, labels }

// A link that looks up an address on this page (and works as a plain link too).
function pick(address) {
  const a = el('a', { class: 'addr', href: `?address=${encodeURIComponent(address)}`, text: address });
  a.addEventListener('click', (e) => {
    e.preventDefault();
    ui.address.value = address;
    show(address);
    ui.address.scrollIntoView({ block: 'center' });
  });
  return a;
}

function times(count) {
  return count === 1 ? 'once' : `${n(count)} times`;
}

function show(raw) {
  const address = String(raw ?? '').trim();
  if (!memory) return;
  history.replaceState(null, '', address ? `?address=${encodeURIComponent(address)}` : location.pathname);
  if (!address) {
    ui.result.replaceChildren();
    return;
  }
  if (!KOINOS_ADDRESS.test(address)) {
    ui.result.replaceChildren(el('p', { class: 'bad', text: 'That is not a Koinos address. It starts with 1 and has 26 to 35 letters and numbers.' }));
    return;
  }
  const found = lookup(memory.index, memory.uploads, address, memory.labels);
  if (!found) {
    ui.result.replaceChildren(el('div', { class: 'card' },
      el('h3', { text: 'Not a contract in the memory' }),
      el('p', { text: `No contract was uploaded at this address up to block ${n(memory.index.scannedTo)}. It may be a plain wallet, a typo, or a contract made after that block.` }),
      el('p', {}, el('a', { href: `../address-book/?address=${encodeURIComponent(address)}`, text: 'Check this address in the address book' }))));
    return;
  }
  const { contract, what, familySize, sameCode, history: ups, upgrades, sharedSymbol } = found;
  const warn = sharedSymbol.length > 0 || upgrades > 0;
  const next = [{ label: upgrades > 0 ? 'Compare its versions, and who can change it' : 'Who can change it', href: `../contract-diff/?a=${encodeURIComponent(contract.address)}`, primary: true }];
  if (contract.token) next.push({ label: 'Token report card', href: `../token-report-card/?token=${encodeURIComponent(contract.address)}` });
  const summary = report(el('div'), {
    items: [
      { value: n(contract.firstUpload.height), label: 'first uploaded at block', tone: 'info' },
      { value: upgrades === 0 ? 'Never' : n(upgrades), label: upgrades === 0 ? 'changed since' : (upgrades === 1 ? 'upgrade' : 'upgrades'), tone: upgrades === 0 ? 'good' : 'warn' },
      { value: n(familySize), label: familySize === 1 ? 'contract with this code (only this one)' : 'contracts with this exact code', tone: 'info' },
    ],
    says: sharedSymbol.length
      ? `${sharedSymbol.length} other ${sharedSymbol.length === 1 ? 'contract calls itself' : 'contracts call themselves'} ${contract.token.symbol} too. Check you have the right one before you buy or accept it.`
      : upgrades > 0
        ? `Its code was replaced ${times(upgrades)}. Whoever controls it can change what it does: check who with the button below.`
        : 'Its code has never changed since it was uploaded.',
    mood: warn ? 'warn' : 'good',
    next,
  });
  const card = el('div', { class: 'card' },
    el('h3', { text: what }),
    el('p', {}, el('a', { class: 'addr', href: EXPLORER(contract.address), target: '_blank', rel: 'noopener noreferrer', text: contract.address })),
    summary);
  if (contract.token) {
    card.append(el('p', { class: 'hint', text: `It answers like a token: ${contract.token.name} (${contract.token.symbol}), ${contract.token.decimals} decimals. That is what the token says about itself.` }));
  }
  if (sharedSymbol.length) {
    card.append(el('h4', { text: `Others called ${contract.token.symbol}` }), el('ul', {}, ...sharedSymbol.slice(0, 10).map((a) => el('li', {}, pick(a)))));
  }
  if (sameCode.length) {
    card.append(el('h4', { text: 'Some contracts with the same code' }), el('ul', {}, ...sameCode.map((a) => el('li', {}, pick(a)))));
  }
  card.append(el('h4', { text: 'Upload history' }), el('ol', {}, ...ups.slice(-10).map((u, i, list) => el('li', { text: `Block ${n(u.height)}${u === ups[0] ? ' (first upload)' : ''}` + (i === list.length - 1 && ups.length > 10 ? ` (last ${list.length} of ${ups.length} shown)` : '') }))));
  ui.result.replaceChildren(card);
}

// What a code family is, in a few words. A family is many contracts, so a label of one of them is
// shown as "includes ...", never as the name of the whole family.
function familyText(f) {
  if (f.symbols.length === 1 && f.symbols[0] === 'KOINDX-LP') return 'KoinDX pool shares (one per pair)';
  if (f.label) return f.count === 1 ? f.label : `includes ${f.label}`;
  if (f.symbols.length) return `tokens, e.g. ${f.symbols.slice(0, 4).join(', ')}${f.symbols.length > 4 ? '…' : ''}`;
  return 'no name yet';
}

// Bars of new contracts per bucket of blocks. Heights are set through the style object (allowed by the
// page's CSP, which only forbids inline style attributes in the HTML).
function timeline(index) {
  const buckets = newContractsOverTime(index, 20);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const box = $('timeline');
  box.setAttribute('aria-label', `New contracts over time: ${buckets.map((b) => b.count).join(', ')}`);
  box.replaceChildren(...buckets.map((b) => {
    const bar = el('span', { class: b.count ? 'bar' : 'bar empty', title: `Blocks ${n(b.from)} to ${n(b.to)}: ${n(b.count)} new contracts` });
    bar.style.height = `${Math.max(2, Math.round((b.count / max) * 100))}%`;
    return bar;
  }));
  $('timeline-end').textContent = `Block ${n(index.scannedTo)}`;
}

function overview() {
  const { index, uploads, labels } = memory;
  const s = summarize(index, uploads);
  report(ui.overview, {
    items: [
      { value: n(s.contracts), label: 'contracts ever uploaded', tone: 'info' },
      { value: n(s.upgraded), label: 'were upgraded at least once', tone: 'warn' },
      { value: n(s.codeFamilies), label: 'different codes', tone: 'info' },
      { value: n(s.otherTokens), label: `tokens, plus ${n(s.koindxPairs)} KoinDX pool shares`, tone: 'info' },
    ],
    says: `Up to block ${n(s.scannedTo)}. Most contracts are copies: the 4 biggest codes are used by ${n(s.biggestFamilies.reduce((a, b) => a + b, 0))} contracts.`,
  });
  timeline(index);
  ui.families.replaceChildren(...topFamilies(index, labels, 10).map((f) => el('li', {},
    el('strong', { text: `${n(f.count)} contracts` }), ' ',
    el('span', { text: `· ${familyText(f)} ` }),
    el('span', { class: 'hint', text: 'e.g. ' }), pick(f.example))));
  ui.upgraded.replaceChildren(...mostUpgraded(index, 10).map((c) => el('li', {},
    el('strong', { text: `${n(c.uploads)} uploads` }), ' ', el('span', { text: `· ${labels.get(c.address)?.name ?? (c.token ? `${c.token.symbol}` : 'no name yet')} ` }), pick(c.address))));
  ui.latest.replaceChildren(...latestUploads(uploads, 10).map((u) => el('li', {},
    el('span', { text: `Block ${n(u.height)} · ` }), pick(u.contract))));
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`could not read ${url} (HTTP ${res.status})`);
  return res.json();
}

ui.lookup.addEventListener('click', () => show(ui.address.value));
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') show(ui.address.value); });

try {
  const [index, uploadsText, known, tokenList] = await Promise.all([
    getJson(`${DATA}contract-index.json`),
    fetch(`${DATA}uploads.jsonl`, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('could not read uploads.jsonl'); return r.text(); }),
    getJson('../known-contracts/mainnet.json').catch(() => null),
    getJson('../token-list/mainnet.json').catch(() => null),
  ]);
  if (index?.standard !== 'koinos-contract-index/1' || !Array.isArray(index.contracts)) throw new Error('The chain memory file is damaged.');
  memory = { index, uploads: parseUploads(uploadsText), labels: knownLabels({ known, tokenList }) };
  overview();
  const asked = new URLSearchParams(location.search).get('address');
  if (asked && asked.length <= 40) {
    ui.address.value = asked;
    show(asked);
  }
} catch (e) {
  ui.overview.replaceChildren(el('p', { class: 'bad', text: plainError(e, 'Could not read the chain memory: ') }));
}
