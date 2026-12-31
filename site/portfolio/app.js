// Portfolio page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read from the
// chain (symbols, names) is shown with textContent, never as HTML.

import { labelCells } from '../assets/stack-table.js';
import { checkInput, formatAmount, formatKoin, formatUsdShort, withCommas, formatUsd, formatUsdPrice, readPortfolio, revalue, MAINNET_CHAIN_ID, LIMITS } from '../lib/tools/portfolio/src/portfolio.js';
import { NOT_SPAM_KEY, readNotSpam, splitSpam, writeNotSpam } from '../lib/tools/portfolio/src/spam.js';
import { GOAL_STORAGE_KEY, formatGoalAmount, goalProgress, parseGoal } from '../lib/tools/portfolio/src/goals.js';
import { loadSiteFiles, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { afpSwap, report } from '../assets/viewer.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owners: $('owners'), tokens: $('tokens'),
  spamLine: $('spam-line'), spamCount: $('spam-count'), showSpam: $('show-spam'),
  show: $('show'), status: $('status'), results: $('results'), total: $('total'), rows: $('rows'), notes: $('notes'), share: $('share'),
  goalName: $('goal-name'), goalTarget: $('goal-target'), goalUnit: $('goal-unit'),
  goalSave: $('goal-save'), goalSample: $('goal-sample'), goalClear: $('goal-clear'),
  goalStatus: $('goal-status'), goalWrap: $('goal-bar-wrap'), goalCaption: $('goal-caption'),
  goalTrack: $('goal-track'), goalCheer: $('goal-cheer'),
};

let savedGoal = null;
let lastPortfolio = null;
let exampleHeld = null;

function sayGoal(text, kind = '') {
  ui.goalStatus.className = `result${kind ? ` ${kind}` : ''}`;
  ui.goalStatus.textContent = text;
}

// The browser may block or fill up its storage (private mode, strict settings). This stands in for it on this page, so
// the page still works and nothing throws: setItem answers false when the browser did not keep it.
const localStorage = {
  getItem(key) { try { return window.localStorage.getItem(key); } catch { return null; } },
  setItem(key, text) { try { window.localStorage.setItem(key, text); return true; } catch { return false; } },
  removeItem(key) { try { window.localStorage.removeItem(key); } catch { /* blocked: nothing was kept */ } },
};
let goalKept = true;
const goalSaid = () => `${goalKept ? 'Goal saved on this computer.' : 'Goal set, but this browser could not save it: it is gone when you close the page.'} Show a portfolio, or try the sample, to see the bar.`;

function rememberGoal(goal) {
  savedGoal = goal;
  $('goal').open = true; // a goal someone set is never folded away
  goalKept = localStorage.setItem(GOAL_STORAGE_KEY, JSON.stringify({ name: goal.name, target: goal.target, unit: goal.unit }));
}

function forgetGoal() {
  savedGoal = null;
  exampleHeld = null;
  localStorage.removeItem(GOAL_STORAGE_KEY);
}

function heldForGoal() {
  if (!lastPortfolio || !savedGoal) return null;
  if (!isMainnetChainId(lastPortfolio.chainId)) return { problem: 'This network has no dollar or KOIN prices, so the bar uses a sample until you read mainnet.' };
  if (savedGoal.unit === 'usd') {
    if (lastPortfolio.totals.usd === null) return lastPortfolio.noDollars
      ? { problem: 'There is no dollar value for now, so this goal waits. Your goal is kept, or you can count it in KOIN.', calm: true }
      : { problem: 'The dollar total did not load, so this goal cannot be measured yet.' };
    return { held: lastPortfolio.totals.usd };
  }
  return { held: Number(lastPortfolio.totals.koin) / 1e8 };
}

function paintGoal() {
  if (!savedGoal) {
    ui.goalWrap.hidden = true;
    ui.goalCheer.hidden = true;
    return;
  }
  let held = exampleHeld;
  let example = exampleHeld !== null;
  const fromPortfolio = heldForGoal();
  if (fromPortfolio?.problem && exampleHeld === null) {
    ui.goalWrap.hidden = true;
    sayGoal(fromPortfolio.problem, fromPortfolio.calm ? '' : 'bad');
    return;
  }
  if (fromPortfolio && !fromPortfolio.problem) {
    held = fromPortfolio.held;
    example = false;
  }
  if (held === null) {
    ui.goalWrap.hidden = true;
    sayGoal(goalSaid());
    return;
  }
  const progress = goalProgress(savedGoal, held);
  ui.goalWrap.hidden = false;
  ui.goalTrack.setAttribute('aria-valuenow', String(Math.round(progress.percent)));
  ui.goalTrack.replaceChildren();
  const fill = document.createElement('div');
  fill.className = 'goal-fill';
  fill.style.width = `${progress.percent}%`;
  ui.goalTrack.append(fill);
  const current = formatGoalAmount(progress.current, savedGoal.unit);
  const target = formatGoalAmount(savedGoal.target, savedGoal.unit);
  ui.goalCaption.textContent = example
    ? `Example: ${current} of ${target}. Not a real wallet.`
    : `${savedGoal.name}: ${current} of ${target} (${progress.percent}%).`;
  ui.goalCheer.hidden = !progress.cheer;
  ui.goalCheer.textContent = progress.cheer;
  sayGoal(example ? 'Sample only. It did not read the chain.' : 'The bar uses the portfolio you just showed.', example ? '' : 'ok');
}

function fillGoalFields(goal) {
  ui.goalName.value = goal.name;
  ui.goalTarget.value = String(goal.target);
  ui.goalUnit.value = goal.unit;
}

ui.goalSave.addEventListener('click', () => {
  try {
    const goal = parseGoal({ name: ui.goalName.value, target: ui.goalTarget.value, unit: ui.goalUnit.value });
    exampleHeld = null;
    rememberGoal(goal);
    paintGoal();
    if (!lastPortfolio && exampleHeld === null && ui.goalWrap.hidden) {
      sayGoal(goalSaid());
    }
  } catch (error) {
    sayGoal(error.message, 'bad');
  }
});

ui.goalSample.addEventListener('click', () => {
  const goal = parseGoal({ name: 'Reach 500 KOIN', target: 500, unit: 'koin' });
  fillGoalFields(goal);
  exampleHeld = 120;
  lastPortfolio = null;
  rememberGoal(goal);
  paintGoal();
});

ui.goalClear.addEventListener('click', () => {
  forgetGoal();
  ui.goalName.value = '';
  ui.goalTarget.value = '';
  ui.goalUnit.value = 'koin';
  ui.goalWrap.hidden = true;
  ui.goalCheer.hidden = true;
  sayGoal('Goal cleared from this browser.');
});

try {
  const stored = localStorage.getItem(GOAL_STORAGE_KEY);
  if (stored) {
    savedGoal = parseGoal(JSON.parse(stored));
    fillGoalFields(savedGoal);
    paintGoal();
  }
} catch {
  savedGoal = null;
}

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

function nodeUrl(choice) {
  if (choice !== 'custom') return NODES[choice].url;
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}

ui.network.addEventListener('change', () => {
  ui.customRow.hidden = ui.network.value !== 'custom';
});
ui.show.addEventListener('click', () => show());

let busy = false;
async function show() {
  if (busy) return;
  let input;
  let url;
  const choice = ui.network.value;
  try {
    input = await checkInput(ui.owners.value, ui.tokens.value);
    url = nodeUrl(choice);
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  busy = true;
  ui.show.disabled = true;
  ui.results.hidden = true;
  try {
    say('Reading the lists…');
    const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
    say('Connecting to the node…');
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    const p = await readPortfolio({
      url, chainId, owners: input.owners, extraTokens: input.tokens, files, notes, notSpam: readNotSpam(localStorage.getItem(NOT_SPAM_KEY)),
      onProgress: (s) => say({
        history: 'Finding the tokens in each wallet\'s history…',
        balances: `Reading ${s.total ?? ''} token balances…`,
        prices: 'Reading prices from the A Few Pools and KoinDX pools…',
      }[s.step] ?? 'Working…'),
    });
    render(p, choice);
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not read the portfolio: '), 'bad');
  } finally {
    busy = false;
    ui.show.disabled = false;
  }
}

const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;

function drawRows(p, onMainnet) {
  ui.rows.replaceChildren();
  $('usd-head').hidden = Boolean(p.noDollars); // no column of dashes
  const cols = p.noDollars ? '3' : '4';
  // Spam token filter (item 141): junk airdrops are hidden unless "Show hidden" is ticked.
  const { shown, hidden } = splitSpam(p.rows, { reports: p.reports, notSpam: readNotSpam(localStorage.getItem(NOT_SPAM_KEY)) });
  ui.spamLine.hidden = !hidden.length;
  ui.spamCount.textContent = `🧹 ${hidden.length} junk token${hidden.length === 1 ? '' : 's'} hidden: likely spam sent to this wallet.`;
  for (const r of ui.showSpam.checked ? [...shown, ...hidden] : shown) {
    // An address that does not answer like a token is listed plainly, not as "?" (UX fix 17).
    const label = r.symbol ?? (r.error ? 'Not a token, ignored' : 'No symbol');
    const tokenCell = el('td', {}, el('strong', { text: label }), el('br'));
    if (onMainnet) tokenCell.append(el('a', { class: 'addr', href: EXPLORER(r.address), target: '_blank', rel: 'noopener noreferrer', text: short(r.address) }));
    else tokenCell.append(el('span', { class: 'addr', text: short(r.address) }));
    const amount = el('td', { text: r.error ? '–' : r.decimals === null ? `${r.total} units` : withCommas(formatAmount(r.total, r.decimals)) });
    if (p.owners.length > 1 && !r.error) {
      const d = el('details', {}, el('summary', { text: 'by wallet' }));
      for (const [owner, b] of Object.entries(r.balances)) if (b > 0n) d.append(el('div', { class: 'hint', text: `${short(owner)}: ${r.decimals === null ? b : formatAmount(b, r.decimals)}` }));
      amount.append(d);
    }
    if (r.spam.length && hidden.includes(r)) {
      const keep = el('button', { type: 'button', class: 'secondary small', text: 'Not junk' });
      keep.addEventListener('click', () => {
        const kept = readNotSpam(localStorage.getItem(NOT_SPAM_KEY));
        kept.add(r.address);
        localStorage.setItem(NOT_SPAM_KEY, writeNotSpam(kept));
        // Now it counts: the total, the goal bar and the table are worked out again from what was already read.
        render(revalue(p, kept), shownChoice);
      });
      tokenCell.append(el('br'), el('span', { class: 'pill pill-warning', text: 'Junk' }), ' ', keep);
    }
    const tr = el('tr', { class: r.spam.length && hidden.includes(r) ? 'is-spam' : '' }, tokenCell, amount, el('td', { text: r.counted ? formatKoin(r.koinValue) : '–' }), p.noDollars ? null : el('td', { text: r.counted ? formatUsd(r.usd) : '–' }));
    ui.rows.append(tr);
    for (const n of [...r.notes, ...(hidden.includes(r) ? r.spam.map((x) => ({ level: 'warning', text: `Hidden as junk: ${x.text}` })) : [])]) {
      ui.rows.append(el('tr', { class: `note level-${n.level}` }, el('td', { colspan: cols }, el('span', { class: `pill pill-${n.level}`, text: { danger: 'Warning', warning: 'Check this', info: 'Note' }[n.level] }), ' ', el('span', { text: `${label}: ${n.text}` }))));
    }
  }
  if (!shown.length && hidden.length && !ui.showSpam.checked) ui.rows.append(el('tr', {}, el('td', { colspan: cols, text: 'Only junk tokens here: tick Show hidden to see them.' })));
  if (!p.rows.length) ui.rows.append(el('tr', {}, el('td', { colspan: cols, text: 'No tokens found.' })));
  labelCells(ui.rows);
}

ui.showSpam.addEventListener('change', () => {
  if (lastPortfolio) drawRows(lastPortfolio, isMainnetChainId(lastPortfolio.chainId));
});

let shownChoice = 'mainnet';
function render(p, choice) {
  shownChoice = choice;
  lastPortfolio = p;
  exampleHeld = null;
  paintGoal();
  const onMainnet = isMainnetChainId(p.chainId);
  const wallets = p.owners.length === 1 ? 'This wallet holds' : `These ${p.owners.length} wallets hold`;
  const lines = [];
  if (onMainnet) {
    lines.push(el('p', {}, el('strong', { text: p.totals.usd === null
      ? `${wallets} about ${formatKoin(p.totals.koin)} at today's pool prices.${p.noDollars ? '' : ' The dollar value could not be read right now.'}`
      : `${wallets} about ${formatUsd(p.totals.usd)} (${formatKoin(p.totals.koin)}) at today's pool prices.` })));
    if (p.totals.sellKoin < p.totals.koin) {
      lines.push(el('p', { text: `Selling it all now, one token at a time in its deepest pool, would pay about ${formatKoin(p.totals.sellKoin)}${p.koinUsd ? ` (${formatUsd((Number(p.totals.sellKoin) / 1e8) * p.koinUsd.price)})` : ''}.` }));
    }
    if (p.koinUsd) lines.push(el('p', { class: 'hint', text: `1 KOIN ≈ ${formatUsdPrice(p.koinUsd.price)}, from the A Few Pools and KoinDX dollar pools${p.koinUsd.thin ? ' (little money in them: rough)' : ''}.` }));
  } else {
    const read = p.rows.filter((r) => !r.error).length;
    lines.push(el('p', {}, el('strong', { text: `${wallets} ${read} token${read === 1 ? '' : 's'}. No prices on this network.` })));
  }
  if (p.noDollars) lines.push(el('p', { class: 'hint', text: p.noDollars }));
  lines.push(el('p', { class: 'hint', text: 'Coins inside pools, staking or other contracts are not in this total.' }));
  if (p.totals.uncounted) lines.push(el('p', { class: 'hint', text: `${p.totals.uncounted} token${p.totals.uncounted === 1 ? ' is' : 's are'} not in the total (see the notes in the table).` }));
  ui.total.className = `answer ${p.rows.some((r) => r.notes.some((n) => n.level === 'danger')) ? 'danger' : 'good'}`;
  // Big numbers, what they mean, and what to do next (Carl, 2026-12-06).
  const tokens = p.rows.filter((r) => !r.error && r.total > 0n);
  const risky = p.rows.filter((r) => r.notes.some((n) => n.level === 'danger')).length;
  const top = onMainnet ? [...p.rows].filter((r) => r.counted).sort((a, b) => (b.koinValue > a.koinValue ? 1 : b.koinValue < a.koinValue ? -1 : 0))[0] : null;
  const share = top && p.totals.koin > 0n ? Number((top.koinValue * 1000n) / p.totals.koin) / 10 : null;
  const items = [];
  if (onMainnet) items.push({ value: p.totals.usd === null ? formatKoin(p.totals.koin) : formatUsdShort(p.totals.usd), label: p.totals.usd === null ? 'worth, in KOIN' : `worth (${formatKoin(p.totals.koin)})`, tone: 'good' });
  // Much less if it were all sold now: said beside the first number, not only further down.
  if (onMainnet && (p.noDollars || (p.koinUsd && p.totals.usd !== null)) && p.totals.koin > 0n && p.totals.sellKoin * 5n < p.totals.koin * 4n) {
    items.push({ value: p.noDollars ? formatKoin(p.totals.sellKoin) : formatUsdShort((Number(p.totals.sellKoin) / 1e8) * p.koinUsd.price), label: 'if you sold it all now', tone: 'warn' });
  }
  items.push({ value: tokens.length, label: `token${tokens.length === 1 ? '' : 's'} held`, tone: 'info' });
  if (risky) items.push({ value: risky, label: `token${risky === 1 ? ' looks' : 's look'} fake or risky`, tone: 'bad' });
  let says = tokens.length ? `These are the tokens this wallet holds now${onMainnet ? ', valued at today\'s pool prices' : ''}.` : 'This wallet holds no tokens right now.';
  if (top && share !== null && share >= 50) says = `${share}% of the value is in ${top.symbol ?? 'one token'}. If that price drops, the whole wallet drops with it.`;
  if (risky) says += ` ${risky} token${risky === 1 ? ' is' : 's are'} flagged in red below: do not buy more of ${risky === 1 ? 'it' : 'them'}, and never approve ${risky === 1 ? 'it' : 'them'}.`;
  const box = el('div');
  report(box, {
    items, says, mood: risky ? 'bad' : 'info',
    next: [
      { label: 'Swap on A Few Pools', href: afpSwap(top?.symbol && top.symbol !== 'KOIN' ? top.symbol : 'KOIN', top?.symbol === 'KOIN' || !top ? 'VHP' : 'KOIN'), primary: true },
      p.owners.length === 1 ? { label: '🛡️ Safety scan this wallet', href: `../wallet-scanner/?address=${encodeURIComponent(p.owners[0])}` } : null,
      p.owners.length === 1 ? { label: '🏊 See pool shares', href: `../liquidity-positions/?address=${encodeURIComponent(p.owners[0])}` } : null,
    ],
  });
  ui.total.replaceChildren(box, ...lines);

  drawRows(p, onMainnet);

  ui.notes.replaceChildren(...p.notes.map((n) => el('li', { text: n })));
  ui.notes.append(el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}. Up to ${LIMITS.tokens} tokens and ${LIMITS.owners} wallets.` }));

  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('address', p.owners.join(','));
  if (choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
  showRelated(document.getElementById('related'), p.owners.length === 1 ? p.owners[0] : '', 'portfolio', choice);
  ui.results.hidden = false;
}

// Wallets in the link (?address=1...,1...) are filled in; and read right away (public data only).
const params = new URLSearchParams(location.search);
const fromLink = (params.get('address') ?? '').split(',').filter((a) => /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)).slice(0, LIMITS.owners);
if (fromLink.length) ui.owners.value = fromLink.join('\n');
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
if (fromLink.length && ui.network.value === 'mainnet') show();
