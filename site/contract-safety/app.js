// Contract safety check: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain, this site's files or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { ChainError, createReader } from '../lib/tools/kit/src/chain-read.js';
import { checkAddress, verdictLine } from '../lib/tools/contract-safety/src/contract-safety.js';
import { listAlerts, moodOf } from '../lib/tools/contract-safety/src/alerts.js';
import { buildKnowledge, checkFiles, loadSiteFiles } from '../lib/tools/wallet-scanner/src/scanner.js';
import { ENTRY_POINTS, MAINNET_CHAIN_ID, decodeField1 } from '../lib/tools/token-list/src/token-list.js';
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
  const [site, index] = await Promise.all([loadSiteFiles(new URL('../', location.href).href), get('../lib/chain-memory/mainnet/contract-index.json')]);
  const checked = checkFiles(site.files);
  const knowledge = buildKnowledge({ chainId: MAINNET_CHAIN_ID, ...checked.files });
  const { audit } = knowledge;
  // Without these two a warning could be missing: say so instead of looking calm.
  const missing = [!checked.files.scamReports && 'scam reports', !checked.files.tokenList && 'token list'].filter(Boolean);
  const memoryIndex = new Map();
  for (const c of index?.contracts ?? []) memoryIndex.set(c.address, { codeSha256: c.codeSha256 ?? null, uploads: Number(c.uploads) || 1, symbol: c.token?.symbol });
  const loaded = { audit, memoryIndex, knowledge, missing };
  if (audit && !missing.length) files = loaded; // a list that did not load is asked for again at the next check
  return loaded;
}

function show(result, alerts) {
  const danger = alerts.filter((a) => a.level === 'danger');
  ui.verdict.textContent = danger.length ? danger.map((a) => a.text).join(' ') : verdictLine(result);
  ui.verdict.className = `safety-verdict ${moodOf(result, alerts)}`;
  const name = result.name ?? result.family?.name ?? null;
  ui.what.textContent = result.kind === 'wallet'
    ? 'Nothing to check here. If someone told you this is a contract, they were wrong.'
    : `${name ? `${name}. ` : 'A contract we have no name for. '}${result.family?.summary ?? ''}`.trim();
  // Code nobody has read: one card says so for all of it, instead of the same "Unknown" four times.
  const unread = result.questions.filter((q) => q.answer === 'unknown');
  const questions = unread.length < 2 ? result.questions
    : [{ ...unread[0], ask: 'Can someone make more coins, pause it, block wallets or take coins out?' }, ...result.questions.filter((q) => q.answer !== 'unknown')];
  ui.answers.replaceChildren(...questions.map((q) => {
    const [label, cls] = PILL[q.answer] ?? PILL.unknown;
    return el('li', { class: `safety-q ${q.answer}` },
      el('span', { class: 'safety-ask', text: q.ask }),
      el('span', { class: `pill ${cls}`, text: label }),
      el('span', { class: 'safety-words', text: q.words }),
      q.functions.length ? el('code', { class: 'safety-fns', text: q.functions.join(', ') }) : null);
  }));
  // With a warning on top, what its code says moves down here.
  const notes = [danger.length ? `Its code: ${verdictLine(result)}` : null, ...alerts.filter((a) => a.level !== 'danger').map((a) => a.text), ...result.notes];
  ui.notes.replaceChildren(...notes.filter(Boolean).map((n) => el('li', { text: n })));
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
    const { audit, memoryIndex, knowledge, missing } = await siteFiles();
    // Our audit and chain memory describe mainnet only: on a test chain every answer stays "Unknown".
    const reader = createReader({ network: ui.network.value });
    const result = await checkAddress(reader, address, local ? {} : { audit, memoryIndex });
    // Its name from chain memory, or from the chain when it is newer than our scan or its code changed since.
    let nameFailed = false;
    let symbol = result.changedSinceAudit ? undefined : memoryIndex.get(result.address)?.symbol;
    if (!local && result.kind === 'contract' && symbol === undefined) {
      symbol = await reader.readContract(result.address, ENTRY_POINTS.symbol).then((bytes) => decodeField1(bytes, 'string') || undefined).catch((e) => {
        nameFailed = !(e instanceof ChainError && e.kind === 'chain'); // the node said no: not a token, nothing to compare
        return undefined;
      });
    }
    const alerts = local ? [] : listAlerts(result, knowledge, { symbol });
    if (nameFailed) alerts.push({ level: 'warning', text: 'Its name did not load, so we could not compare it with the real tokens. Check again in a minute.' });
    show(result, alerts);
    const problems = local ? [] : [
      audit ? null : 'Our code audit file did not load, so the answers about functions are Unknown.',
      missing.length ? `Our ${missing.join(' and ')} did not load, so a warning may be missing.` : null,
    ].filter(Boolean);
    say(problems.length ? `${problems.join(' ')} Check again.` : '', problems.length ? 'bad' : '');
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
