// Verified token list page. Everything from the list or the chain is shown as text (textContent),
// never as HTML, and only https:// links from the list are used. Reading the chain is read only.

import { KOINOS_ADDRESS, checkToken, nearMiss, search, readTokenInfo, tierOf, validateList } from '../lib/tools/token-list/src/token-list.js';
import { sameNameGroup, validateSameNames } from '../lib/tools/token-list/src/same-names.js';
import { logoMap } from '../lib/tools/token-list/src/logo-list.js';
import { describeLaunchToken, readLaunchToken } from '../lib/tools/token-launch/src/settings.js';
import { indexReports, reportLine, validateReports } from '../lib/tools/report-scam/src/report-scam.js';
import { plainText, tokenText } from '../lib/tools/kit/src/text.js';
import { copyButton } from '../assets/copy.js';
import { AFP_TOKENS, actions, afpSwap } from '../assets/viewer.js';

const MAINNET_NODE = 'https://api.koinos.io';
const $ = (id) => document.getElementById(id);
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const OTHER_EXPLORER = {
  ethereum: (a) => `https://etherscan.io/token/${encodeURIComponent(a)}`,
  solana: (a) => `https://solscan.io/token/${encodeURIComponent(a)}`,
};
const CHAIN_NAME = { koinos: 'Koinos', ethereum: 'Ethereum', solana: 'Solana' };
// Logos come only from logos.json (own site, made from profiles the token's own address signed).
let LOGOS = new Map();
let REPORTS = null; // checked scam reports, by address (null: they did not load)
function logoCell(t) {
  const logo = LOGOS.get(t.address);
  const img = logo ? el('img', { class: 'token-logo', src: logo.file, width: '28', height: '28', alt: '', loading: 'lazy' }) : el('span', { class: `token-logo is-blank tint-${[...String(t.address)].reduce((n, c) => n + c.charCodeAt(0), 0) % 5}`, 'aria-hidden': 'true', text: String(t.symbol ?? '?').slice(0, 1) });
  return el('span', { class: 'token-name' }, img, el('span', {}, el('strong', { text: t.symbol }), el('br'), t.name));
}

const TIER_TEXT = {
  'known-code': 'Known code, not reviewed: found on chain, and it runs exactly a token code that was checked before. Who made it was not checked.',
  unreviewed: 'Found on chain, not reviewed: only its symbol, name and decimals were read. Its code and its maker were not checked.',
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

// Only https:// links ever become clickable.
function link(url, text) {
  let safe = null;
  try {
    if (new URL(url).protocol === 'https:') safe = url;
  } catch { /* not a link */ }
  if (!safe) return document.createTextNode(text);
  return el('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', text });
}

function tokenCard(t) {
  const links = el('div', { class: 'links' });
  for (const app of t.apps ?? []) links.append(link(app.url, app.name));
  if (t.website) links.append(link(t.website, 'Website'));
  links.append(link(EXPLORER(t.address), 'KoinosScan'));
  const notes = el('div', { class: 'hint' });
  if (t.note) notes.append(t.note);
  for (const o of t.otherChains ?? []) {
    notes.append(el('br'), `On ${CHAIN_NAME[o.chain] ?? o.chain}: ${o.symbol} `, el('span', { class: 'addr', text: o.address }));
  }
  return el('li', { class: 'token-card' },
    logoCell(t),
    el('div', { class: 'token-where' }, el('span', { class: 'addr', text: t.address }), copyButton(t.address)),
    t.note || t.otherChains ? notes : null,
    el('details', {}, el('summary', { text: 'Where to use it' }), links));
}

function foundRow(t, list) {
  const where = el('div', { class: 'links' });
  for (const source of t.sources ?? []) where.append(link(source.url, source.name));
  where.append(link(EXPLORER(t.address), 'KoinosScan'));
  const template = (list.codeTemplates ?? []).find((c) => c.codeSha256 === t.codeSha256);
  return el('tr', {},
    el('td', {}, logoCell(t)),
    el('td', { 'data-label': 'Address' }, el('span', { class: 'addr', text: t.address }), el('br'), copyButton(t.address)),
    el('td', { 'data-label': 'Where it was found' }, where, template ? el('div', { class: 'hint', text: `Code: ${template.name}` }) : null, t.note ? el('div', { class: 'hint', text: t.note }) : null));
}

function lookalikeRow(l, list) {
  const real = list.tokens.find((t) => t.address === l.looksLike);
  const explorer = l.chain === 'koinos' ? EXPLORER(l.address) : OTHER_EXPLORER[l.chain]?.(l.address);
  return el('tr', {},
    el('td', {}, el('strong', { class: 'bad', text: `“${l.symbol}”` }), el('br'), `on ${CHAIN_NAME[l.chain] ?? l.chain}`,
      real ? el('div', { class: 'hint', text: `The real one: ${real.symbol}` }) : null),
    el('td', { 'data-label': 'Address' }, el('span', { class: 'addr', text: l.address }), el('br'), explorer ? link(explorer, 'Explorer') : null),
    el('td', { 'data-label': 'Why it is not the real one' }, l.reason));
}

function show(kind, ...lines) {
  const box = $('answer');
  const gap = REPORTS ? null : el('p', { class: 'hint', text: 'Our list of reported scams did not load, so a warning may be missing. Reload the page to try again.' });
  box.hidden = false; // the example beside the box leaves (shell.js)
  box.replaceChildren(el('div', { class: `answer ${kind}` }, ...[...lines, gap].filter(Boolean).map((line) => (typeof line === 'string' ? el('p', { text: line }) : line))));
}

// What to do next: look closer at the token, or swap the real one where A Few Pools lists it.
function nextSteps({ real = null, address = null }) {
  const swap = real && real.symbol !== 'KOIN' && AFP_TOKENS.includes(real.symbol);
  const steps = [
    swap ? { label: `🔁 Swap the real ${real.symbol} on A Few Pools`, href: afpSwap('KOIN', real.symbol), primary: true } : null,
    address ? { label: `📋 ${real ? `${real.symbol} report card` : 'See its report card'}`, href: `../token-report-card/?token=${encodeURIComponent(address)}`, primary: !swap } : null,
  ].filter(Boolean);
  return steps.length ? actions(steps) : null;
}

// Look-alikes from the whole chain (item 63): every token on chain that shares the name typed.
function sameNameLine(list, text) {
  const group = list.sameNames ? sameNameGroup(list.sameNames.names, text) : null;
  if (!group) return null;
  const verified = group.verified ? list.tokens.find((t) => t.address === group.verified) : null;
  return el('div', { class: 'same-note' },
    el('p', {}, el('strong', { text: `${group.count} tokens on Koinos call themselves ${group.symbols.join(' or ')}.` }), ' ',
      el('span', { text: verified ? `Only ${verified.symbol} at ${verified.address} is verified.` : 'None of them is on our verified list.' }),
      group.famous ? el('span', { text: ` ${group.symbols[0]} is also the name of ${group.famous}, a coin on another chain: none of these is that coin.` }) : null),
    el('ul', { class: 'same-list' }, ...group.tokens.slice(0, 12).map((a) => el('li', {},
      el('a', { href: `../token-report-card/?token=${encodeURIComponent(a)}`, class: 'addr', text: a }),
      a === group.verified ? el('span', { class: 'ok', text: ' ✓ verified' }) : null))));
}

function listedLine(t) {
  return el('p', {}, el('strong', { class: 'warn', text: `• ${t.symbol}` }), ` (${t.name}): `, el('span', { class: 'addr', text: t.address }), ' ', copyButton(t.address),
    el('br'), el('span', { class: 'hint', text: TIER_TEXT[tierOf(t)] ?? '' }));
}

function verifiedLine(t) {
  return el('p', {}, el('strong', { class: 'ok', text: `✓ Real ${t.symbol}` }), ` (${t.name}): `, el('span', { class: 'addr', text: t.address }), ' ', copyButton(t.address));
}

async function check(list, text) {
  const query = String(text ?? '').trim();
  if (!query) return show('unsure', 'Type a symbol, a name or an address first.');
  const report = REPORTS?.get(query);
  if (report) {
    return show('danger', el('p', {}, el('strong', { class: 'bad', text: '✗ Do not buy, approve or send this.' })), reportLine(report),
      actions([{ label: '📄 Read the report', href: `../report-scam/?q=${encodeURIComponent(query)}`, primary: true }]));
  }
  const found = search(list, query);
  if (found.verified.length || found.lookalikes.length || found.listed.length) {
    const lines = [];
    if (found.verdict === 'danger' && !found.disguised) {
      lines.push(el('p', {}, el('strong', { class: 'bad', text: '✗ This address is a known look-alike, not the real token.' })));
    }
    if (found.disguised) {
      lines.push(el('p', {}, el('strong', { class: 'bad', text: '✗ Careful: what you typed is not plain text.' }),
        ' It reads like a verified symbol, but uses look-alike letters or symbols. Copies use this trick.'));
    }
    for (const t of found.verified) lines.push(verifiedLine(t));
    for (const t of found.listed) lines.push(listedLine(t));
    for (const l of found.lookalikes) {
      lines.push(el('p', {}, el('strong', { class: 'bad', text: `✗ Not the real one: “${l.symbol}” on ${CHAIN_NAME[l.chain] ?? l.chain}` }), ' ',
        el('span', { class: 'addr', text: l.address }), `. ${l.reason}`));
    }
    const same = sameNameLine(list, query);
    const real = found.verified.length === 1 ? found.verified[0] : null;
    const other = !found.verified.length && found.listed.length === 1 && !found.lookalikes.length ? found.listed[0].address : null;
    const next = nextSteps({ real, address: real?.address ?? other });
    return show(found.verdict, ...lines, ...(next ? [next] : []), ...(same ? [same] : []));
  }
  if (!KOINOS_ADDRESS.test(query)) {
    const same = sameNameLine(list, query);
    const near = nearMiss(list, query);
    if (near) {
      return show('unsure', el('p', {}, el('strong', { text: `No verified token has that symbol. Did you mean ${near.symbol}?` }), ' A name that is almost the same is a trick copies use.'),
        verifiedLine(near), nextSteps({ real: near, address: near.address }), ...(same ? [same] : []));
    }
    if (same) return show('unsure', 'No verified token has that symbol or name.', same);
    return show('unsure', 'No verified token has that symbol or name.', 'That does not make it fake: most tokens are simply not on this list. Check its address with its own project before you trade.');
  }
  // An address that is not on either list: read its symbol from the chain to see if it copies a name.
  show('unsure', 'Not on the list. Reading this token\'s name from the chain…');
  let info;
  try {
    info = await readTokenInfo(MAINNET_NODE, query, { timeoutMs: 10_000 });
  } catch (e) {
    return show('unsure', 'This address is not on the verified list.', `Its name could not be read from the chain (${e.message}). It may not be a token.`);
  }
  const result = checkToken(list, { address: query, symbol: info.symbol });
  // (A listed but unverified address was answered above by search(); here it is on no list.)
  const named = `It calls itself “${tokenText(info.symbol)}” (${tokenText(info.name)}).`;
  if (result.status === 'lookalike') {
    return show('danger',
      el('p', {}, el('strong', { class: 'bad', text: `✗ Look-alike: this is NOT the real ${result.real.symbol}.` })),
      `${named} The real ${result.real.symbol} has a different address:`, verifiedLine(result.real), ...result.warnings.map(plainText), nextSteps({ real: result.real, address: result.real.address }));
  }
  // A token launched from our launch page says what its taxes, owner and code lock are: show it.
  const launch = await launchLines(query);
  return show(launch.danger ? 'danger' : 'unsure', `This address is not on the verified list. ${named}`, ...result.warnings.map(plainText), ...launch.lines,
    'Not being listed does not make it fake. Check its address with its own project before you trade.', nextSteps({ address: query }));
}

async function launchLines(address) {
  try {
    const info = await readLaunchToken(MAINNET_NODE, address, { timeoutMs: 10_000 });
    if (!info.isLaunchToken) return { lines: [] };
    const d = describeLaunchToken(info);
    return { danger: d.level === 'danger', lines: [el('p', {}, el('strong', { text: d.title })), el('ul', {}, ...d.lines.map((l) => el('li', { text: l })))] };
  } catch {
    return { lines: [] };
  }
}

function showSameNames(list) {
  const names = list.sameNames.names;
  $('count-same').textContent = `(${names.length} names, ${names.reduce((s, n) => s + n.count, 0)} tokens, up to block ${Number(list.sameNames.scannedTo).toLocaleString('en-US')})`;
  $('same-grid').replaceChildren(...names.map((n) => el('button', {
    type: 'button', class: `same-chip${n.famous ? ' is-famous' : ''}${n.verified ? ' has-verified' : ''}`, 'data-name': n.symbols[0],
    title: n.famous ? `Also the name of ${n.famous}` : '',
  }, el('strong', { text: n.symbols[0] }), el('span', { class: 'same-count', text: `×${n.count}` }))));
  $('same-grid').addEventListener('click', (e) => {
    const chip = e.target.closest('button.same-chip');
    if (!chip) return;
    $('query').value = chip.dataset.name;
    check(list, chip.dataset.name);
    $('query').scrollIntoView({ block: 'center' });
  });
  $('same-names').hidden = false;
}

// Without the list nothing can be told apart: say so wherever a check is asked for, instead of a button that does nothing.
function listFailed(text) {
  $('tokens').replaceChildren(el('li', { text }));
  const say = () => show('unsure', 'Not checked: the token list did not load. This does not mean the token is safe. Reload the page to try again.');
  $('check').addEventListener('click', say);
  $('query').addEventListener('keydown', (e) => { if (e.key === 'Enter') say(); });
  for (const button of document.querySelectorAll('[data-demo]')) button.addEventListener('click', say);
  if (new URLSearchParams(location.search).get('q')) say();
}

async function main() {
  let list;
  try {
    const res = await fetch('mainnet.json', { cache: 'no-cache' });
    list = await res.json();
  } catch (e) {
    listFailed(`The list could not be loaded (${e.message}). Reload the page to try again.`);
    return;
  }
  const errors = validateList(list);
  if (errors.length) {
    listFailed(`The list file has a problem: ${errors[0]}`);
    return;
  }
  // Optional: every same-name token on chain. Left out (never trusted) when missing or damaged.
  try {
    const res = await fetch('same-names.json', { cache: 'no-cache' });
    const file = res.ok ? await res.json() : null;
    if (file && file.chainId === list.chainId && !validateSameNames(file).length) {
      list.sameNames = file;
      showSameNames(list);
    }
  } catch {
    // the page works without it
  }
  // Optional: the open logo list. A missing or damaged list just means no logos.
  try {
    const res = await fetch('logos.json', { cache: 'no-cache' });
    LOGOS = logoMap(res.ok ? await res.json() : null);
    $('count-logos').textContent = `${LOGOS.size} ${LOGOS.size === 1 ? 'token has' : 'tokens have'} a signed logo so far.`;
  } catch {
    // the page works without it
  }
  // Optional: checked scam reports. Missing or damaged: the token checks still work.
  try {
    const res = await fetch('../report-scam/reports.json', { cache: 'no-cache' });
    const file = res.ok ? await res.json() : null;
    if (file && !validateReports(file).length) REPORTS = indexReports(file);
  } catch {
    // the page works without it
  }
  const byTier = (tier) => list.tokens.filter((t) => tierOf(t) === tier);
  const verified = byTier('verified').map(tokenCard);
  $('tokens').replaceChildren(...verified);
  // The first few, then the rest on a tap: 35 cards are a long scroll on a phone. The check box searches them all.
  const FIRST = 8;
  if (verified.length > FIRST + 2) {
    for (const row of verified.slice(FIRST)) row.hidden = true;
    $('show-all').textContent = `Show all ${verified.length}`;
    $('show-all').hidden = false;
    $('show-all').addEventListener('click', () => {
      for (const row of verified) row.hidden = false;
      $('show-all').hidden = true;
    });
  }
  $('tokens-known').replaceChildren(...byTier('known-code').map((t) => foundRow(t, list)));
  $('tokens-unreviewed').replaceChildren(...byTier('unreviewed').map((t) => foundRow(t, list)));
  $('count-known').textContent = `(${byTier('known-code').length})`;
  $('count-unreviewed').textContent = `(${byTier('unreviewed').length})`;
  $('lookalikes').replaceChildren(...list.lookalikes.map((l) => lookalikeRow(l, list)));
  $('count').textContent = `(${byTier('verified').length})`;
  $('updated').textContent = `List version ${list.version.major}.${list.version.minor}.${list.version.patch}, updated ${list.updated}.`;

  const run = () => check(list, $('query').value);
  $('check').addEventListener('click', run);
  $('query').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  for (const button of document.querySelectorAll('[data-demo]')) {
    button.addEventListener('click', () => {
      $('query').value = button.dataset.demo;
      run();
      $('answer').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }
  // A token in the link (?q=KOIN or ?q=1..., like the wallet safety scanner sends) is checked right away.
  const asked = (new URLSearchParams(location.search).get('q') ?? '').trim().slice(0, 64);
  if (asked) {
    $('query').value = asked;
    run();
  }
}

main();
