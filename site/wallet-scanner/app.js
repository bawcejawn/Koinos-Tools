// Wallet safety scanner page. Read only: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown with textContent, never as HTML, and only
// https:// links (or this site's own pages) become clickable.

import { UNLIMITED, formatAmount, groupFindings, healthScore, loadSiteFiles, reachableNode, scanWallet, verdict } from '../lib/tools/wallet-scanner/src/scanner.js';
import { addressBytes } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { actions } from '../assets/viewer.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', network: 'mainnet', label: 'Koinos mainnet', backup: 'https://api.koinosblocks.com' },
  local: { url: 'http://127.0.0.1:8280', network: 'test', label: 'Local test chain' },
};
const LEVEL_WORDS = { danger: 'Fix now', warning: 'Look at this', info: 'For your information', ok: 'Fine' };
const VERDICT_CLASS = { danger: 'danger', warning: 'unsure', incomplete: 'unsure', ok: 'good' };
const TOOL_PAGES = new Set(['allowances', 'token-list', 'source-verification', 'upgrade-transparency', 'token-launch', 'report-scam', 'contract-safety', 'token-report-card']);
// The one address each of those pages takes from a link (its own ?name=).
const TOOL_PARAM = { allowances: 'owner', 'token-list': 'q', 'token-launch': 'token', 'report-scam': 'q', 'contract-safety': 'address', 'token-report-card': 'token', 'upgrade-transparency': 'address', 'source-verification': 'address' };
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owner: $('owner'), tokens: $('tokens'),
  scan: $('scan'), exampleFix: $('example-fix'),
  status: $('status'), results: $('results'), verdict: $('verdict'), findings: $('findings'),
  health: $('health'), healthValue: $('health-value'), healthLabel: $('health-label'),
  healthNote: $('health-note'), healthCheer: $('health-cheer'), healthNext: $('health-next'), healthOwner: $('health-owner'),
  todoTitle: $('todo-title'), todoNone: $('todo-none'), missing: $('missing'), missingFindings: $('missing-findings'), more: $('more'), moreTitle: $('more-title'), moreFindings: $('more-findings'),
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

// A link to another tool on this site. Only known tool folders, and only an address goes in the link.
function toolLink(action, choice, attrs = {}) {
  if (!action || !TOOL_PAGES.has(action.tool)) return null;
  const href = new URL(`../${action.tool}/`, location.href);
  const name = TOOL_PARAM[action.tool];
  const value = String(action.params?.[name] ?? '');
  if (ADDRESS.test(value)) href.searchParams.set(name, value);
  if (choice === 'local') href.searchParams.set('network', 'local');
  return el('a', { href: href.href, text: action.text, ...attrs });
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
    ui.results.hidden = true; // never the last wallet's answer under a new address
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
    // The first node that answers; the whole scan then asks only that one.
    const url = node.backup ? (await reachableNode([node.url, node.backup])).url : node.url;
    const report = await scanWallet({
      url,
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
    // On a phone the answer is below the screen. One frame later: the example above it has left by then (shell.js).
    if (matchMedia('(max-width: 700px)').matches) requestAnimationFrame(() => ui.health.scrollIntoView({ block: 'start' }));
    const whole = healthScore(report.findings).complete;
    say(`${whole ? 'Scan done' : 'Scan not finished'}: ${new Date().toLocaleString()}.${url === node.url ? '' : ' The usual node did not answer, so the backup node was used.'}`, whole ? 'ok' : 'warn');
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
      { level: 'danger', kind: 'allowance', title: 'A plain wallet may spend your KOIN (no limit).', detail: 'Example only. A person with that key could take the KOIN. Cancel it now.' },
      { level: 'warning', kind: 'allowance', title: 'A known app may spend your VHP (no limit).', detail: 'Example only. Cancel it when you no longer use the app.' },
    ];
  render({
    example: kind,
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

// One card with the whole answer: the score, what it means, and the next step.
function paintHealth(report, choice) {
  const h = healthScore(report.findings);
  const v = report.verdict;
  ui.health.className = `health-card ${!h.complete && !h.todos.length ? 'is-mid' : h.fixed ? 'is-fixed' : h.score >= 80 ? 'is-ok' : h.score >= 50 ? 'is-mid' : 'is-low'}`;
  // A number would look final when nothing bad was found but part of the scan is missing.
  ui.healthValue.textContent = h.complete || h.todos.length ? String(h.score) : '?';
  ui.healthLabel.textContent = h.label;
  ui.verdict.className = `answer ${VERDICT_CLASS[v.level]}`;
  ui.verdict.replaceChildren(el('p', {}, el('strong', { text: v.text })));
  ui.healthNote.textContent = h.note;
  ui.healthNote.hidden = !h.note;
  ui.healthCheer.textContent = h.cheer;
  ui.healthCheer.hidden = !h.cheer;
  ui.healthOwner.textContent = report.owner;

  const enc = encodeURIComponent(report.owner) + (choice === 'local' ? '&network=local' : '');
  const allowed = report.allowanceRows.length;
  ui.healthNext.replaceChildren(actions(report.example
    ? [{ label: 'Scan a real wallet', primary: true, onClick: () => { ui.results.hidden = true; say(''); ui.owner.focus(); } },
      report.example === 'clean' ? null : { label: 'See an all-clear example', onClick: () => showExample('clean') }]
    : [
      allowed ? { label: `See and cancel ${allowed === 1 ? 'the allowance' : `${allowed} allowances`}`, href: `../allowances/?address=${enc}`, primary: true } : null,
      { label: 'See holdings', href: `../portfolio/?address=${enc}` },
    ]));
}

function findingItem(f, report, choice, again) {
  const li = el('li', { class: `finding level-${f.level}` },
    el('span', { class: `pill pill-${f.level}`, text: f.kind === 'retry' ? 'Not loaded' : f.partial ? 'Not checked' : LEVEL_WORDS[f.level] }), ' ',
    el('strong', { text: f.title }));
  if (f.detail) li.append(el('p', { text: f.detail }));
  if (again) {
    const button = el('button', { type: 'button', class: 'scan-again', text: 'Scan again' });
    button.addEventListener('click', () => scan());
    li.append(el('p', {}, button));
  }
  // The fix first, as a button when it is something to do; then the address, to look it up.
  const extra = el('p', { class: 'links finding-links' });
  const todo = f.level === 'danger' || f.level === 'warning';
  const action = toolLink(f.action, choice, todo ? { class: 'button' } : {});
  if (action) extra.append(action);
  if (f.address && f.address !== report.owner) extra.append(addressLink(f.address));
  if (extra.childNodes.length) li.append(extra);
  if (Array.isArray(f.addresses) && f.addresses.length) {
    const list = el('ul', { class: 'notes' });
    for (const a of f.addresses.slice(0, 20)) list.append(el('li', {}, addressLink(a)));
    if (f.addresses.length > 20) list.append(el('li', { text: `and ${f.addresses.length - 20} more` }));
    li.append(list);
  }
  return li;
}

function render(report, choice) {
  paintHealth(report, choice);
  // What needs doing stays in view; the rest is one tap away.
  const { act, unfinished, rest } = groupFindings(report.findings);
  ui.findings.replaceChildren(...act.map((f) => findingItem(f, report, choice, false)));
  ui.todoTitle.hidden = !act.length;
  // Nothing to do, but not everything was read: said here, so an empty list never looks like an all-clear.
  ui.todoNone.hidden = Boolean(act.length) || !unfinished.length;
  const again = unfinished.find((f) => f.kind === 'retry'); // one Scan again button, however many lines say it
  ui.missingFindings.replaceChildren(...unfinished.map((f) => findingItem(f, report, choice, f === again)));
  ui.missing.hidden = !unfinished.length;
  ui.moreFindings.replaceChildren(...rest.map((f) => findingItem(f, report, choice, false)));
  ui.more.hidden = !rest.length;
  ui.moreTitle.textContent = `${rest.length} more thing${rest.length === 1 ? '' : 's'} we looked at`;

  ui.tokenRows.replaceChildren();
  for (const t of report.tokens) {
    const name = report.knowledge?.names.get(t.address);
    const listed = t.error ? (t.notToken ? (name ? 'An app, not a token' : 'Not a token') : 'Could not read') : !t.check ? 'No list for this chain' : {
      verified: 'Verified', listed: t.check.token?.tier === 'known-code' ? 'Listed: known code, maker not reviewed' : 'Listed, not reviewed', 'known-lookalike': 'Known copy', lookalike: 'Look-alike', unknown: 'Not listed',
    }[t.check.status];
    ui.tokenRows.append(el('tr', {},
      el('td', { 'data-label': 'Token' }, el('strong', { text: t.symbol ?? name ?? 'Unknown contract' }), el('br'), addressLink(t.address)),
      el('td', { 'data-label': 'Held', text: t.balance === undefined ? '–' : formatAmount(t.balance, t.decimals) }),
      el('td', { 'data-label': 'On the token list', text: listed })));
  }
  if (!report.tokens.length) ui.tokenRows.append(el('tr', {}, el('td', { colspan: '3', text: 'No tokens found.' })));

  ui.allowanceRows.replaceChildren();
  for (const r of report.allowanceRows) {
    const c = report.contracts.get(r.spender);
    const who = c?.name ?? (c?.isContract === false ? 'A plain wallet' : c?.verified ? c.verified.name : 'Unknown');
    ui.allowanceRows.append(el('tr', {},
      el('td', { 'data-label': 'Token', text: r.token.symbol ?? '?' }),
      el('td', { 'data-label': 'Who may spend it' }, el('span', { text: who }), el('br'), addressLink(r.spender)),
      el('td', { 'data-label': 'Amount', text: r.value === UNLIMITED ? 'Unlimited' : formatAmount(r.value, r.token.decimals) })));
  }
  if (!report.allowanceRows.length) ui.allowanceRows.append(el('tr', {}, el('td', { colspan: '3', text: 'None found.' })));

  ui.contractRows.replaceChildren();
  for (const c of report.contracts.values()) {
    const what = c.error ? 'Could not read' : !c.isContract ? 'A plain wallet (not a contract)'
      : [c.name ?? (c.verified ? `Verified code: ${c.verified.name}` : 'Not on any list here'), c.verified ? (c.verified.edited ? 'source verified, with a small change' : 'source verified') : null].filter(Boolean).join(' · ');
    ui.contractRows.append(el('tr', {},
      el('td', { 'data-label': 'Address' }, addressLink(c.address)),
      el('td', { 'data-label': 'What it is', text: what }),
      el('td', { 'data-label': 'Who may change its code', text: c.rule?.text ?? '–' })));
  }
  if (!report.contracts.size) ui.contractRows.append(el('tr', {}, el('td', { colspan: '3', text: 'None.' })));

  const a = report.activity;
  ui.coverage.textContent = `Read ${a.scanned} history entr${a.scanned === 1 ? 'y' : 'ies'}${a.complete ? ' (all of them)' : ''}. Network: ${choice === 'custom' ? 'your own node' : NODES[choice].label}.`;

  const link = new URL(location.href);
  link.search = '';
  ui.share.closest('p').hidden = Boolean(report.example);
  if (!report.example) {
    link.searchParams.set('address', report.owner);
    if (choice === 'local') link.searchParams.set('network', 'local');
    ui.share.href = link.href;
    ui.share.textContent = 'Link to this scan';
  }
  showRelated(document.getElementById('related'), report.owner, 'wallet-scanner', choice);
  ui.results.hidden = false;
}

// An address in the link (?address=1...) is filled in and scanned: it only reads public data, and whoever
// opened the link came to see this wallet.
const params = new URLSearchParams(location.search);
const fromLink = params.get('address');
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
if (fromLink && ADDRESS.test(fromLink)) {
  ui.owner.value = fromLink;
  scan();
}
