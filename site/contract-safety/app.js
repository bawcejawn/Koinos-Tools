// Contract safety check: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain, this site's files or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { checkAddress, verdictLine } from '../lib/tools/contract-safety/src/contract-safety.js';
import { indexAudit, validateAudit } from '../lib/tools/contract-audit/src/lookup.js';
import { plainError } from '../assets/errors.js';
import { addTokenPicker } from '../assets/token-picker.js';

const $ = (id) => document.getElementById(id);
const ui = {
  address: $('address'), check: $('check'), network: $('network'), status: $('status'), result: $('result'),
  verdict: $('verdict'), what: $('what'), answers: $('answers'), notes: $('notes'), next: $('next'),
};
const PILL = {
  yes: ['Yes', 'pill-danger'], normal: ['Yes, normal', 'pill-ok'], once: ['No, made once', 'pill-ok'], never: ['No, sealed', 'pill-ok'], no: ['Not found', 'pill-ok'], unknown: ['Unknown', ''],
  key: ['Yes, by its key', 'pill-warning'], contract: ['Its own rules', 'pill-warning'], governance: ['Only by vote', 'pill-ok'],
};
const MOOD = { watch: 'bad', ok: 'good', unknown: 'warn', wallet: 'info' };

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

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
addTokenPicker(ui.address);
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

// This site's checked files, loaded once. Missing or damaged files leave the answers "Unknown", never "safe".
let files = null;
async function siteFiles() {
  if (files) return files;
  const get = (url) => fetch(url, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [auditFile, index] = await Promise.all([get('../known-contracts/code-audit.json'), get('../lib/chain-memory/mainnet/contract-index.json')]);
  const audit = auditFile && !validateAudit(auditFile).length ? indexAudit(auditFile) : null;
  const memoryIndex = new Map();
  for (const c of index?.contracts ?? []) memoryIndex.set(c.address, { codeSha256: c.codeSha256 ?? null, uploads: Number(c.uploads) || 1 });
  files = { audit, memoryIndex, chainId: auditFile?.chainId ?? null };
  return files;
}

function show(result) {
  ui.verdict.textContent = verdictLine(result);
  ui.verdict.className = `safety-verdict ${MOOD[result.level] ?? 'info'}`;
  const name = result.name ?? result.family?.name ?? null;
  ui.what.textContent = result.kind === 'wallet'
    ? 'Nothing to check here. If someone told you this is a contract, they were wrong.'
    : `${name ? `${name}. ` : 'A contract we have no name for. '}${result.family?.summary ?? ''}`.trim();
  ui.answers.replaceChildren(...result.questions.map((q) => {
    const [label, cls] = PILL[q.answer] ?? PILL.unknown;
    return el('li', { class: `safety-q ${q.answer}` },
      el('span', { class: 'safety-ask', text: q.ask }),
      el('span', { class: `pill ${cls}`, text: label }),
      el('span', { class: 'safety-words', text: q.words }),
      q.functions.length ? el('code', { class: 'safety-fns', text: q.functions.join(', ') }) : null);
  }));
  ui.notes.replaceChildren(...result.notes.map((n) => el('li', { text: n })));
  const a = encodeURIComponent(result.address);
  const links = result.kind === 'wallet'
    ? [['Scan this wallet', `../wallet-scanner/?address=${a}`]]
    : [['Its history in chain memory', `../chain-memory/?address=${a}`], ['Check your approvals', '../allowances/'], ['Find similar contracts', `../contract-finder/?q=${a}`]];
  ui.next.replaceChildren(...links.map(([label, href]) => el('a', { class: 'button secondary', href, text: label })));
  ui.result.hidden = false;
}

async function check() {
  const address = ui.address.value.trim();
  ui.result.hidden = true;
  if (!address) return say('Paste a contract address first, or tap an example.', 'bad');
  ui.check.disabled = true;
  say('Reading the code this contract runs now…');
  try {
    const local = ui.network.value === 'local';
    const { audit, memoryIndex } = await siteFiles();
    // Our audit and chain memory describe mainnet only: on a test chain every answer stays "Unknown".
    const result = await checkAddress(createReader({ network: ui.network.value }), address, local ? {} : { audit, memoryIndex });
    show(result);
    say(!local && !audit ? 'Our code audit file did not load, so the answers about functions are Unknown. Check again.' : '');
  } catch (e) {
    say(plainError(e, 'Could not check: '), 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', check);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
$('demos').addEventListener('click', (event) => {
  const button = event.target.closest('[data-demo]');
  if (!button) return;
  ui.address.value = button.dataset.demo;
  check();
});
if (params.get('address')) check();
