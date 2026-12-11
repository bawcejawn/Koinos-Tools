// Contract diff page. Reads a contract's upload history and current code from the official Koinos
// node (read only), then compares two versions. Everything from the chain is shown as text
// (textContent), never as HTML. No wallet, nothing is sent.

import {
  KOINOS_ADDRESS, addTimes, compareVersions, readCurrent, readVersions, shortSha,
} from '../lib/tools/contract-diff/src/diff.js';
import { plainError } from '../assets/errors.js';
import { copyButton } from '../assets/copy.js';
import { addContractPicker } from '../assets/token-picker.js';
import { describeFamily, indexAudit, loadAudit } from '../lib/tools/contract-audit/src/lookup.js';

const NODE = 'https://api.koinos.io';
const $ = (id) => document.getElementById(id);
// What each code on mainnet is and can do (known-contracts/code-audit.json), read once; null if unreadable.
let audit;
async function auditIndex() {
  if (audit === undefined) audit = await loadAudit(new URL('../', location.href).href).then(indexAudit, () => null);
  return audit;
}
const familyName = (sha) => audit?.bySha.get(sha)?.name ?? '';

let versions = []; // shown in the table and the pickers: { label, codeSha256, size, flags, abi, abiError, time }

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

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const kb = (n) => (n == null ? 'unknown' : `${(n / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`);
const date = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'unknown');
const count = (v) => (v.abi ? String(Object.keys(v.abi.methods).length) : v.abiError ? 'bad ABI' : 'no ABI');

function list(title, items) {
  if (!items.length) return null;
  return el('div', {}, el('p', {}, el('strong', { text: title })), el('ul', {}, ...items.map((t) => el('li', { text: t }))));
}

function showResult(a, b, title) {
  const r = compareVersions(a, b);
  $('result-box').hidden = false;
  $('result-title').textContent = title;
  const box = $('summary');
  box.className = `answer ${r.level === 'warning' ? 'danger' : r.level === 'changed' || r.level === 'unknown' ? 'unsure' : 'good'}`;
  const head = r.level === 'warning' ? 'Look closely: this change gives the contract more power.'
    : r.level === 'changed' ? 'These are different.' : r.level === 'unknown' ? 'Could not compare: the code of one side could not be read.' : 'No difference found.';
  box.replaceChildren(el('p', {}, el('strong', { text: head })), ...r.notes.map((n) => el('p', { text: n })));
  const details = $('details');
  details.replaceChildren();
  const sizeText = r.size.change == null ? `Size: ${kb(r.size.a)} and ${kb(r.size.b)}.`
    : `Size: ${kb(r.size.a)} → ${kb(r.size.b)} (${r.size.change >= 0 ? '+' : ''}${r.size.change.toLocaleString()} bytes).`;
  details.append(el('p', { text: sizeText }));
  if (r.abi) {
    // list() gives null for an empty list; append(null) would print the word "null" (seen live, 2026-12-09)
    details.append(...[
      list('Functions added', r.abi.added.map((m) => `${m.name} (${m.readOnly ? 'read only' : 'can change things'}, ${m.entryHex})`)),
      list('Functions removed', r.abi.removed.map((m) => `${m.name} (${m.entryHex})`)),
      list('Functions renamed', r.abi.renamed.map((x) => `${x.from} → ${x.to} (${x.entryHex})`)),
      list('Functions changed', r.abi.changed.map((c) => `${c.name}: ${c.what.join('; ')}`)),
      list('Events added', r.abi.eventsAdded),
      list('Events removed', r.abi.eventsRemoved),
    ].filter(Boolean));
  }
  for (const v of [a, b]) if (v.abiError) details.append(el('p', { class: 'hint', text: `${v.label}: the attached ABI is not usable (${v.abiError}).` }));
}

function fillPickers() {
  for (const id of ['pick-a', 'pick-b']) {
    $(id).replaceChildren(...versions.map((v, i) => el('option', { value: String(i), text: `${v.label} (${shortSha(v.codeSha256)})` })));
  }
  $('pick-b').value = '0';
  $('pick-a').value = String(Math.min(1, versions.length - 1));
}

function showVersions(address, found) {
  const body = $('versions');
  body.replaceChildren();
  for (const v of versions) {
    body.append(el('tr', {},
      el('td', { text: v.label }),
      el('td', { text: date(v.time) }),
      el('td', { text: shortSha(v.codeSha256), title: v.codeSha256 ?? '' }),
      el('td', { text: kb(v.size) }),
      el('td', { text: count(v) }),
      el('td', { text: familyName(v.codeSha256) })));
  }
  $('versions-note').textContent = `${short(address)}: ${versions.length} version${versions.length === 1 ? '' : 's'} found`
    + (found.complete ? ' (its whole history was read).' : ' (its history is long: older uploads in the middle may be missing).');
  $('versions-box').hidden = false;
}

async function oneContract(address) {
  const found = await readVersions(NODE, address);
  const current = await readCurrent(NODE, address, { versions: found.versions });
  if (!current.exists) throw new Error('No contract runs at this address (it is a plain wallet, or nothing was uploaded).');
  await addTimes(NODE, found.versions);
  const n = found.versions.length;
  versions = found.versions.map((v, i) => ({ ...v, label: i === 0 && v.codeSha256 === current.codeSha256 ? `Version ${n} (now)` : `Version ${n - i}` }));
  // History may miss the upload of the code that runs now (very long histories): add it from the chain.
  if (!versions.some((v) => v.codeSha256 === current.codeSha256)) versions.unshift({ ...current, label: 'Now (upload not found in history)', time: null });
  // The rights in force now come from the chain, not from the upload.
  versions[0] = { ...versions[0], flags: current.flags };
  await auditIndex();
  showVersions(address, found);
  const family = audit?.bySha.get(current.codeSha256);
  const about = describeFamily(family);
  $('audit-note').replaceChildren(...(about ? [el('strong', { text: 'Its code now: ' }), about.lines.join(' ')] : []));
  $('audit-note').hidden = !about;
  fillPickers();
  if (versions.length === 1) {
    $('result-box').hidden = true;
    $('status').textContent = current.system
      ? 'Only one version found. This is a system contract: new code comes only through governance.'
      : 'Only one version found: its code has not changed since it was uploaded.';
    return;
  }
  showResult(versions[1], versions[0], `${versions[1].label} → ${versions[0].label}`);
}

async function twoContracts(first, second) {
  const [a, b] = await Promise.all([
    readVersions(NODE, first, { pages: 2 }).then((f) => readCurrent(NODE, first, { versions: f.versions })),
    readVersions(NODE, second, { pages: 2 }).then((f) => readCurrent(NODE, second, { versions: f.versions })),
  ]);
  if (!a.exists) throw new Error('No contract runs at the first address.');
  if (!b.exists) throw new Error('No contract runs at the second address.');
  $('versions-box').hidden = true;
  showResult({ ...a, label: short(first) }, { ...b, label: short(second) }, `${short(first)} compared with ${short(second)}`);
}

let busy = false; // one lookup at a time, so an older answer never replaces a newer one

async function run(first, second) {
  if (busy) return;
  const status = $('status');
  status.className = 'result';
  $('result-box').hidden = true;
  $('versions-box').hidden = true;
  if (!KOINOS_ADDRESS.test(first) || (second && !KOINOS_ADDRESS.test(second))) {
    status.className = 'result bad';
    status.textContent = 'That is not a Koinos address (they start with 1 and have 26 to 35 letters and numbers).';
    return;
  }
  if (second === first) {
    status.className = 'result bad';
    status.textContent = 'Those are the same address. Leave the second box empty to compare its versions.';
    return;
  }
  status.textContent = 'Reading the chain...';
  busy = true;
  const button = $('lookup').querySelector('button');
  if (button) button.disabled = true;
  try {
    if (second) await twoContracts(first, second);
    else await oneContract(first);
    if (status.textContent === 'Reading the chain...') status.textContent = '';
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('a', first);
    if (second) url.searchParams.set('b', second);
    history.replaceState(null, '', url);
    $('share-row').replaceChildren(copyButton(url.href, 'Copy a link to this comparison'));
  } catch (e) {
    status.className = 'result bad';
    status.textContent = /typo|not a Koinos address|No contract/.test(e.message) ? e.message : plainError(e, 'Could not read the chain: ');
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}

$('lookup').addEventListener('submit', (e) => {
  e.preventDefault();
  run($('first').value.trim(), $('second').value.trim());
});
$('pick').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = versions[Number($('pick-a').value)];
  const b = versions[Number($('pick-b').value)];
  if (!a || !b) return;
  if (a === b) {
    $('status').className = 'result bad';
    $('status').textContent = 'Pick two different versions.';
    return;
  }
  $('status').className = 'result';
  $('status').textContent = '';
  showResult(a, b, `${a.label} → ${b.label}`);
});

addContractPicker([$('first'), $('second')]);

// ?a=1...&b=1... opens straight to a comparison (shareable links).
const params = new URL(location.href).searchParams;
const startA = params.get('a');
const startB = params.get('b') ?? '';
if (startA && KOINOS_ADDRESS.test(startA)) {
  $('first').value = startA;
  if (KOINOS_ADDRESS.test(startB)) $('second').value = startB;
  run(startA, KOINOS_ADDRESS.test(startB) ? startB : '');
}
