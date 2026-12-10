// Wallet safety scanner page. Read only: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown with textContent, never as HTML, and only
// https:// links (or this site's own pages) become clickable.

import { UNLIMITED, formatAmount, healthScore, loadSiteFiles, scanWallet, verdict } from '../lib/tools/wallet-scanner/src/scanner.js';
import { addressBytes } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { report as fillReport } from '../assets/viewer.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', network: 'mainnet', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', network: 'test', label: 'Local test chain' },
};
const LEVEL_WORDS = { danger: 'Fix now', warning: 'Look at this', info: 'For your information', ok: 'Fine' };
const VERDICT_CLASS = { danger: 'danger', warning: 'unsure', incomplete: 'unsure', ok: 'good' };
const TOOL_PAGES = new Set(['allowances', 'token-list', 'source-verification', 'upgrade-transparency', 'token-launch', 'report-scam']);
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owner: $('owner'), tokens: $('tokens'),
  scan: $('scan'), exampleFix: $('example-fix'), exampleClean: $('example-clean'),
  status: $('status'), results: $('results'), verdict: $('verdict'), findings: $('findings'),
  health: $('health'), healthValue: $('health-value'), healthLabel: $('health-label'),
  healthNote: $('health-note'), healthCheer: $('health-cheer'), healthTodos: $('health-todos'),
  share: $('share'), tokenRows: $('token-rows'), allowanceRows: $('allowance-rows'), contractRows: $('contract-rows'),
  coverage: $('coverage'),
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

const addressLink = (address) => el('a', { class: 'addr', href: EXPLORER(address), target: '_blank', rel: 'noopener noreferrer', text: address });

// A link to another tool on this site. Only known tool folders, and parameters are encoded.
function toolLink(action, choice) {
  if (!action || !TOOL_PAGES.has(action.tool)) return null;
  const href = new URL(`../${action.tool}/`, location.href);
  if (action.tool === 'allowances') {
    href.searchParams.set('owner', action.params.owner);
    if (choice === 'local') href.searchParams.set('network', 'local');
  }
  if (action.tool === 'token-launch' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(action.params?.token ?? ''))) {
    href.searchParams.set('token', action.params.token);
    if (choice === 'local') href.searchParams.set('network', 'local');
  }
  if (action.tool === 'report-scam' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(action.params?.q ?? ''))) {
    href.searchParams.set('q', action.params.q);
  }
  return el('a', { href: href.href, text: action.text });
}

function parseNodeUrl(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The node address must start with https:// or http://');
  if (url.username || url.password) throw new Error('The node address must not hold a user name or password.');
  return url.href;
}

async function parseTokens(text) {
  const out = [];
  for (const part of String(text ?? '').split(/[\s,;]+/)) {
    if (!part) continue;
    try {
      await addressBytes(part);
    } catch {
      throw new Error(`"${part.slice(0, 40)}" is not a token address.`);
    }
    if (!out.includes(part)) out.push(part);
  }
  if (out.length > 50) throw new Error('At most 50 extra tokens, please.');
  return out;
}

ui.network.addEventListener('change', () => {
  ui.customRow.hidden = ui.network.value !== 'custom';
});
ui.scan.addEventListener('click', () => scan());
ui.exampleFix.addEventListener('click', () => showExample('fix'));
ui.exampleClean.addEventListener('click', () => showExample('clean'));
ui.owner.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') scan();
});

let busy = false;
async function scan() {
  if (busy) return;
  const owner = ui.owner.value.trim();
  try {
    await addressBytes(owner);
  } catch {
    say('Type or paste a valid Koinos wallet address (it starts with 1). Check for a typo.', 'bad');
    return;
  }
  const choice = ui.network.value;
  let node;
  let extraTokens;
  try {
    node = choice === 'custom' ? { url: parseNodeUrl(ui.customUrl.value), network: 'any' } : NODES[choice];
    extraTokens = await parseTokens(ui.tokens.value);
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  busy = true;
  ui.scan.disabled = true;
  ui.results.hidden = true;
  say('Reading the lists…');
  try {
    const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
    const report = await scanWallet({
      url: node.url,
      owner,
      network: node.network,
      files,
      notes,
      extraTokens,
      onProgress: (p) => say({
        node: 'Connecting to the node…',
        self: 'Is this address a contract?…',
        history: 'Reading the wallet history…',
        tokens: `Checking tokens and allowances (${p.done ?? 0} of ${p.total ?? 0})…`,
        contracts: `Looking up ${p.total ?? 0} contracts…`,
      }[p.step] ?? 'Working…'),
    });
    render(report, choice);
    say(`Scan done: ${new Date().toLocaleString()}.`, 'ok');
  } catch (error) {
    say(plainError(error, 'The scan could not run: '), 'bad');
  } finally {
    busy = false;
    ui.scan.disabled = false;
  }
}

// Made-up findings so a visitor can see the score before pasting an address. Not a chain read.
function showExample(kind) {
  const findings = kind === 'clean'
    ? [{ level: 'ok', kind: 'tokens-verified', title: '1 verified token held: KOIN.', detail: 'Example only. This is the real token of that name.' }]
    : [
      { level: 'danger', kind: 'allowance', title: 'A plain wallet may spend your KOIN (no limit).', detail: 'Example only. A person with that key could take the KOIN. Cancel it in the allowance checker.' },
      { level: 'warning', kind: 'allowance', title: 'A known app may spend your VHP (no limit).', detail: 'Example only. Cancel it when you no longer use the app.' },
    ];
  render({
    example: true,
    owner: 'Example only',
    verdict: verdict(findings),
    findings,
    allowanceRows: [],
    tokens: [],
    contracts: new Map(),
    activity: { scanned: 0, complete: true },
  }, 'mainnet');
  say(kind === 'clean'
    ? 'Example only: a finished scan with nothing to fix. This did not read the chain.'
    : 'Example only: two things to do, so the score is 65. This did not read the chain.', 'ok');
}

function paintHealth(findings) {
  const h = healthScore(findings);
  ui.health.hidden = false;
  ui.health.className = `health-card ${h.fixed ? 'is-fixed' : h.score >= 80 ? 'is-ok' : h.score >= 50 ? 'is-mid' : 'is-low'}`;
  ui.healthValue.textContent = String(h.score);
  ui.healthLabel.textContent = h.label;
  ui.healthNote.textContent = h.note;
  ui.healthNote.hidden = !h.note;
  ui.healthCheer.textContent = h.cheer;
  ui.healthCheer.hidden = !h.cheer;
  ui.healthTodos.replaceChildren();
  if (!h.todos.length) {
    ui.healthTodos.append(el('li', { text: h.fixed ? 'Nothing left on the list.' : 'No to-do items in this scan.' }));
    return;
  }
  for (const item of h.todos) {
    const li = el('li', {},
      el('span', { class: `pill pill-${item.level}`, text: item.level === 'danger' ? 'Fix now' : 'Look at this' }),
      ' ',
      el('strong', { text: item.title }));
    if (item.detail) li.append(el('p', { text: item.detail }));
    ui.healthTodos.append(li);
  }
}

function render(report, choice) {
  paintHealth(report.findings);
  const v = report.verdict;
  ui.verdict.className = `answer ${VERDICT_CLASS[v.level]}`;
  ui.verdict.replaceChildren(el('p', {}, el('strong', { text: v.text })), el('p', { class: 'addr', text: report.owner }));
  // Big numbers, what they mean, what to do next (Carl, 2026-12-06).
  const n = (lvl) => report.findings.filter((f) => f.level === lvl).length;
  const fixNow = n('danger');
  const look = n('warning');
  const loose = report.allowanceRows.length;
  const enc = encodeURIComponent(report.owner) + (choice === 'local' ? '&network=local' : '');
  const box = el('div');
  fillReport(box, {
    items: [
      { value: fixNow, label: 'to fix now', tone: fixNow ? 'bad' : 'good' },
      { value: look, label: 'to look at', tone: look ? 'warn' : 'good' },
      { value: loose, label: `spending right${loose === 1 ? '' : 's'} given`, tone: loose ? 'warn' : 'good' },
      { value: report.tokens.length, label: 'tokens checked', tone: 'info' },
    ],
    says: fixNow ? 'Something here can cost you money. Start with the red items below: most are fixed by cancelling a spending right.'
      : look ? `${v.text.includes('did not finish') ? 'Some checks did not load, so click Scan again. ' : 'Nothing urgent, but '}some items deserve a look. Read the orange ones below.`
        : v.level === 'incomplete' ? 'The node was busy, so some checks did not load. Nothing is wrong with the wallet because of that: click Scan again.'
          : 'Nothing risky found. Scan again after you use a new app.',
    mood: fixNow ? 'bad' : look || v.level === 'incomplete' ? 'warn' : 'good',
    next: [
      loose ? { label: '✋ Cancel spending rights', href: `../allowances/?address=${enc}`, primary: true } : null,
      { label: '💼 See holdings', href: `../portfolio/?address=${enc}`, primary: !loose },
      { label: '🔍 Check a token is real', href: '../token-list/' },
    ],
  });
  ui.verdict.prepend(box);

  ui.findings.replaceChildren();
  for (const f of report.findings) {
    const li = el('li', { class: `finding level-${f.level}` },
      el('span', { class: `pill pill-${f.level}`, text: f.kind === 'retry' ? 'Not loaded' : LEVEL_WORDS[f.level] }), ' ',
      el('strong', { text: f.title }));
    if (f.detail) li.append(el('p', { text: f.detail }));
    if (f.kind === 'retry') {
      const again = el('button', { type: 'button', class: 'scan-again', text: '🔄 Scan again' });
      again.addEventListener('click', () => scan());
      li.append(el('p', {}, again));
    }
    const extra = el('p', { class: 'links' });
    if (f.address && f.address !== report.owner) extra.append(addressLink(f.address));
    const action = toolLink(f.action, choice);
    if (action) extra.append(action);
    if (extra.childNodes.length) li.append(extra);
    if (Array.isArray(f.addresses)) {
      const list = el('ul', { class: 'notes' });
      for (const a of f.addresses.slice(0, 20)) list.append(el('li', {}, addressLink(a)));
      li.append(list);
    }
    ui.findings.append(li);
  }

  ui.tokenRows.replaceChildren();
  for (const t of report.tokens) {
    const listed = t.error ? (t.notToken ? 'Not a token' : 'Could not read') : !t.check ? 'No list for this chain' : {
      verified: 'Verified', listed: `Listed, ${t.check.token?.tier ?? 'not reviewed'}`, 'known-lookalike': 'Known copy', lookalike: 'Look-alike', unknown: 'Not listed',
    }[t.check.status];
    ui.tokenRows.append(el('tr', {},
      el('td', {}, el('strong', { text: t.symbol ?? '?' }), el('br'), addressLink(t.address)),
      el('td', { text: t.balance === undefined ? '–' : formatAmount(t.balance, t.decimals) }),
      el('td', { text: listed })));
  }
  if (!report.tokens.length) ui.tokenRows.append(el('tr', {}, el('td', { colspan: '3', text: 'No tokens found.' })));

  ui.allowanceRows.replaceChildren();
  for (const r of report.allowanceRows) {
    const c = report.contracts.get(r.spender);
    const who = c?.name ?? (c?.isContract === false ? 'A plain wallet' : c?.verified ? c.verified.name : 'Unknown');
    ui.allowanceRows.append(el('tr', {},
      el('td', { text: r.token.symbol ?? '?' }),
      el('td', {}, el('span', { text: who }), el('br'), addressLink(r.spender)),
      el('td', { text: r.value === UNLIMITED ? 'Unlimited' : formatAmount(r.value, r.token.decimals) })));
  }
  if (!report.allowanceRows.length) ui.allowanceRows.append(el('tr', {}, el('td', { colspan: '3', text: 'None found.' })));

  ui.contractRows.replaceChildren();
  for (const c of report.contracts.values()) {
    const what = c.error ? 'Could not read' : !c.isContract ? 'A plain wallet (not a contract)'
      : [c.name ?? (c.verified ? `Verified code: ${c.verified.name}` : 'Not on any list here'), c.verified ? 'source verified' : null].filter(Boolean).join(' · ');
    ui.contractRows.append(el('tr', {},
      el('td', {}, addressLink(c.address)),
      el('td', { text: what }),
      el('td', { text: c.rule?.text ?? '–' })));
  }
  if (!report.contracts.size) ui.contractRows.append(el('tr', {}, el('td', { colspan: '3', text: 'None.' })));

  const a = report.activity;
  ui.coverage.textContent = `Read ${a.scanned} history entr${a.scanned === 1 ? 'y' : 'ies'}${a.complete ? ' (all of them)' : ''}. Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.`;

  const link = new URL(location.href);
  link.search = '';
  if (!report.example) {
    link.searchParams.set('address', report.owner);
    if (choice === 'local') link.searchParams.set('network', 'local');
    ui.share.href = link.href;
    ui.share.textContent = 'Link to this scan';
  } else {
    ui.share.href = '#results';
    ui.share.textContent = 'Example scans have no share link';
  }
  showRelated(document.getElementById('related'), report.owner, 'wallet-scanner', choice);
  ui.results.hidden = false;
}

// An address in the link (?address=1...) is filled in; nothing runs until Scan is clicked.
const params = new URLSearchParams(location.search);
const fromLink = params.get('address');
if (fromLink && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.owner.value = fromLink;
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
