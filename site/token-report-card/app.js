// Token report card page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read from
// the chain (names, symbols) is shown with textContent, never as HTML.

import { IMPROVE_PROMISE, MAINNET, afpHoldersLink, checkTokenAddress, loadSiteFiles, readEveryHolder, reportCard } from '../lib/tools/token-report-card/src/report.js';
import { plainError } from '../assets/errors.js';
import { backupFetch } from '../lib/tools/kit/src/node-backup.js';
import { KOINDX_LP_SYMBOL, knownLabels, parseUploads, whoMade } from '../lib/tools/chain-memory/src/summary.js';

const MEMORY = '../lib/chain-memory/mainnet/';

const nodeOptions = { fetchFn: backupFetch() }; // a second public node when the first is down or busy
const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const KIND_WORDS = { pool: 'A pool', lock: 'A token lock', staking: 'A staking or lock contract', self: 'The token itself', contract: 'A contract', wallet: 'A wallet' };
const LEVEL_WORDS = { good: 'Good', ok: 'Fine', info: 'Note', unknown: 'Not checked', warn: 'Careful', bad: 'Risk' };

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), venuesRow: $('venues-row'), afp: $('afp-contract'),
  token: $('token'), grade: $('grade'), status: $('status'), results: $('results'), head: $('head'), reasons: $('reasons'),
  maker: $('maker'), makerLine: $('maker-line'), makerWarn: $('maker-warn'), makerTrail: $('maker-trail'), makerMore: $('maker-more'),
  holders: $('holder-rows'), improve: $('improve'), improveList: $('improve-list'), improvePromise: $('improve-promise'), notes: $('notes'), share: $('share'), swap: $('swap'), swapRow: $('swap-row'), lowGrade: $('low-grade'), where: $('where'),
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

// On a test chain the mainnet pools don't exist: use the pasted test pool contract, if any.
async function venuesFor(choice) {
  if (choice === 'mainnet') return MAINNET;
  const afp = ui.afp.value.trim();
  const contract = afp ? await checkTokenAddress(afp).catch(() => { throw new Error('The pool contract under Advanced is not a valid address.'); }) : null;
  return { ...MAINNET, afp: { ...MAINNET.afp, contract: contract ?? MAINNET.afp.contract, bases: contract ? MAINNET.afp.bases : [] }, koindx: { pairs: [], bases: [] } };
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.venuesRow.hidden = ui.network.value === 'mainnet';
  ui.where.className = `where ${ui.network.value === 'mainnet' ? 'good' : 'unsure'}`;
  ui.where.replaceChildren(ui.network.value === 'mainnet'
    ? el('span', {}, 'Grades tokens on ', el('strong', { text: 'Koinos mainnet' }), ', from the public chain and this site\'s open lists.')
    : el('span', { text: 'Grades tokens on a test chain. The mainnet token list and pools are not used there.' }));
}
ui.network.addEventListener('change', showRows);
ui.grade.addEventListener('click', () => run());
ui.token.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

let busy = false;
let lists = null;
async function run() {
  if (busy) return;
  const choice = ui.network.value;
  let token;
  let url;
  let venues;
  try {
    token = await checkTokenAddress(ui.token.value);
    url = nodeUrl(choice);
    venues = await venuesFor(choice);
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  reading?.abort(); // a new token: stop reading the last one's holders
  busy = true;
  ui.grade.disabled = true;
  ui.results.hidden = true;
  try {
    say('Reading this site\'s token list and records…');
    lists ??= await loadSiteFiles(new URL('../', location.href).href);
    const card = await reportCard({
      url, token, venues, network: choice === 'mainnet' ? 'mainnet' : 'test', files: lists.files, notes: lists.notes, ...nodeOptions,
      onProgress: (text) => say(text),
    });
    render(card, choice);
    await showMaker(card.token, choice).catch(() => { ui.maker.hidden = true; });
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not grade this token: '), 'bad');
  } finally {
    busy = false;
    ui.grade.disabled = false;
  }
}

// A long history (UP has about 100,000 entries): read the rest right here, a few minutes, with Stop; or open
// A Few Pools' holders page, which keeps every pool-token's holders up to date (Carl, 2026-12-10).
let reading = null;
function holdersActions(card, choice) {
  const box = el('p', { class: 'actions' });
  const left = card.historyLeft ? ` (${card.historyLeft.toLocaleString('en-US')} entries left, a few minutes)` : '';
  const go = el('button', { type: 'button', id: 'read-all', text: `Read every holder here${left}` });
  const stop = el('button', { type: 'button', id: 'read-stop', class: 'secondary', text: 'Stop', hidden: '' });
  go.addEventListener('click', async () => {
    if (busy || reading) return;
    reading = new AbortController();
    go.disabled = true;
    stop.hidden = false;
    try {
      await readEveryHolder(card, {
        signal: reading.signal,
        onProgress: (read, total) => say(`Reading every holder: ${read.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} history entries…`),
      });
      render(card, choice);
      say(reading.signal.aborted ? 'Stopped. The grade uses what was read so far.' : `Every holder read: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
    } catch (error) {
      say(plainError(error, 'Could not read every holder: '), 'bad');
      go.disabled = false;
    } finally {
      stop.hidden = true;
      reading = null;
    }
  });
  stop.addEventListener('click', () => reading?.abort());
  box.append(go, stop, ' ');
  if (choice === 'mainnet') box.append(el('a', { href: afpHoldersLink(card.token), target: '_blank', rel: 'noopener noreferrer', text: 'or see every holder on A Few Pools' }), el('span', { text: ' · ' }));
  box.append(el('a', { href: `../token-holders/?token=${encodeURIComponent(card.token)}`, text: 'Token holders page' }));
  return box;
}

const OUR_SITE = 'https://koinos-tools.pages.dev/';
const isOurs = (href) => href.startsWith(OUR_SITE);
const localHref = (href) => (isOurs(href) ? `../${href.slice(OUR_SITE.length)}` : href);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const pct = (x) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;

function render(card, choice) {
  const onMainnet = choice === 'mainnet';
  const g = card.grade;
  const name = card.info ? `${card.info.name || 'Unnamed token'} (${card.info.symbol || '?'})` : 'Not a token';
  ui.head.className = `report-head answer ${g.letter <= 'B' ? 'good' : g.letter === 'C' ? 'unsure' : 'danger'}`;
  ui.head.replaceChildren(
    el('div', { class: `grade-letter grade-${g.letter}`, 'aria-label': `Grade ${g.letter}`, text: g.letter }),
    el('div', { class: 'who' },
      el('p', {}, el('strong', { text: name })),
      el('p', { text: g.words }),
      el('p', { class: 'hint', text: card.reasons.some((r) => r.id === 'code' && r.fail) ? card.token : `Score ${g.score} of 100 · ${card.token}` })),
  );

  // What can go wrong comes first, worst on top; what is fine is one press away.
  const order = { bad: 0, warn: 1, info: 2 };
  const goods = card.reasons.filter((r) => r.level === 'good');
  const rest = card.reasons.filter((r) => r.level !== 'good').sort((a, b) => (order[a.level] ?? 1) - (order[b.level] ?? 1));
  const line = (r) => {
    const li = el('li', { class: `finding level-${r.level}` },
      el('strong', { text: `${LEVEL_WORDS[r.level] ?? ''}: ${r.title}` }),
      r.detail ? el('p', { text: r.detail }) : null);
    if (r.action === 'token-holders') li.append(holdersActions(card, choice));
    return li;
  };
  ui.reasons.replaceChildren(...rest.map(line));
  if (!rest.length) ui.reasons.append(el('li', { class: 'finding level-good' }, el('strong', { text: 'No risk found in anything we checked.' })));
  $('good-reasons').replaceChildren(...goods.map(line));
  $('good-count').textContent = `${goods.length} thing${goods.length === 1 ? ' looks' : 's look'} good`;
  $('good-fold').hidden = !goods.length;

  // Fair ways up (Carl, 2026-12-09): real changes anyone can check, never a paid boost. Links to this site stay on it.
  const tips = card.improve ?? [];
  ui.improve.hidden = !tips.length;
  ui.improvePromise.textContent = IMPROVE_PROMISE;
  ui.improveList.replaceChildren(...tips.map((x) => el('li', {},
    el('strong', { text: `${x.title}: ` }), el('span', { text: `${x.text} ` }),
    el('a', { href: localHref(x.href), ...(isOurs(x.href) ? {} : { target: '_blank', rel: 'noopener noreferrer' }), text: `${x.label} →` }))));

  ui.holders.replaceChildren(...(card.holders ?? []).map((h) => el('tr', {},
    el('td', {}, onMainnet ? el('a', { href: EXPLORER(h.address), target: '_blank', rel: 'noopener noreferrer', text: short(h.address) }) : el('span', { text: short(h.address) })),
    el('td', { text: KIND_WORDS[h.kind] ?? 'A wallet' }),
    el('td', { text: pct(h.share) }))));

  ui.notes.replaceChildren(...card.notes.map((t) => el('li', { text: t })));
  ui.notes.append(el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.` }));

  ui.swapRow.hidden = !card.swap; // no buy button for a D, an F or a test chain
  if (card.swap) ui.swap.href = card.swap;
  ui.lowGrade.textContent = card.warning ?? '';
  ui.lowGrade.hidden = !card.warning;

  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('token', card.token);
  if (choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
  const q = encodeURIComponent(card.token);
  $('more-holders').href = `../token-holders/?token=${q}`;
  ui.results.hidden = false;
}

// "Who made this token?": from the chain memory (every upload on mainnet, and who paid for it). Mainnet only.
let memory = null;
async function loadMemory() {
  const text = async (url) => {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };
  const [index, uploads] = await Promise.all([
    text(`${MEMORY}contract-index.json`).then((r) => r.json()),
    text(`${MEMORY}uploads.jsonl`).then((r) => r.text()),
  ]);
  if (index?.standard !== 'koinos-contract-index/1' || !Array.isArray(index.contracts)) throw new Error('damaged chain memory');
  return { index, uploads: parseUploads(uploads), labels: knownLabels({ known: lists?.files?.knownContracts, tokenList: lists?.files?.tokenList }) };
}

const n = (x) => Number(x).toLocaleString('en-US');
// Mainnet system tokens, by address (the real KOIN and VHP).
const SYSTEM_TOKENS = Object.freeze({ '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK': 'KOIN', '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq': 'VHP' });

async function showMaker(token, choice) {
  ui.maker.hidden = true;
  if (choice !== 'mainnet') return;
  if (SYSTEM_TOKENS[token]) {
    // The real KOIN and VHP were put on chain with Koinos itself: no maker to look into (UX fix 14).
    ui.makerLine.replaceChildren(el('span', { text: `${SYSTEM_TOKENS[token]} is a Koinos system token: it was set up with the chain itself, so there is no single maker to look into.` }));
    ui.makerWarn.hidden = true;
    ui.makerTrail.replaceChildren();
    ui.makerMore.replaceChildren();
    ui.maker.hidden = false;
    return;
  }
  memory ??= await loadMemory();
  const who = whoMade(memory.index, memory.uploads, token, memory.labels, 12);
  if (!who) {
    ui.makerLine.replaceChildren(el('span', { text: `This address is not in the chain memory yet (it reaches block ${n(memory.index.scannedTo)}). A brand-new token shows up within about half an hour.` }));
    ui.makerWarn.hidden = true;
    ui.makerTrail.replaceChildren();
    ui.makerMore.replaceChildren();
    ui.maker.hidden = false;
    return;
  }
  const wallet = (a) => el('a', { href: `../wallet-history/?address=${encodeURIComponent(a)}`, text: short(a), title: a });
  const line = [el('span', { text: `Put on chain at block ${n(who.first.height)}. ` })];
  if (!who.payerKnown) line.push(el('span', { text: 'Who paid for it is still being read from the chain (a little more every half hour). ' }));
  else if (who.selfPaid) line.push(el('span', { text: 'Its own key paid for the upload, so the maker is the wallet at the token\'s own address. ' }));
  else line.push(el('span', { text: 'Paid for by wallet ' }), wallet(who.payer), el('span', { text: '. ' }));
  line.push(who.total
    ? el('strong', { text: `The same wallet made ${who.total} other contract${who.total === 1 ? '' : 's'}.` })
    : el('span', { text: who.payerKnown ? 'We found nothing else this wallet made.' : '' }));
  ui.makerLine.replaceChildren(...line);

  const tokens = who.others.filter((o) => o.token && o.token.symbol !== KOINDX_LP_SYMBOL);
  const unlisted = tokens.filter((o) => !memory.labels.has(o.address));
  const warn = unlisted.length >= 3
    ? `This wallet made ${who.total > who.others.length ? 'at least ' : ''}${unlisted.length} tokens that are not on our verified list. A project can have several tokens, but many quick tokens from one wallet is how copy-paste scams look. Grade each one below.`
    : '';
  ui.makerWarn.hidden = !warn;
  ui.makerWarn.className = 'notice warn';
  ui.makerWarn.textContent = warn;

  ui.makerTrail.replaceChildren(...who.others.map((o) => {
    const isToken = o.token && o.token.symbol !== KOINDX_LP_SYMBOL;
    const href = isToken ? `?token=${encodeURIComponent(o.address)}` : `../chain-memory/?address=${encodeURIComponent(o.address)}`;
    return el('li', { class: memory.labels.has(o.address) ? 'is-known' : isToken ? 'is-token' : '' },
      el('span', { class: 'maker-block', text: `Block ${n(o.firstHeight)}` }),
      el('a', { href, text: isToken ? `${o.token.symbol} · grade it` : short(o.address) }),
      el('span', { class: 'hint', text: ` ${o.what}` }));
  }));
  ui.makerMore.replaceChildren(
    who.total > who.others.length ? el('span', { text: `Showing the first ${who.others.length} of ${who.total}. ` }) : '',
    el('a', { href: `../chain-memory/?address=${encodeURIComponent(token)}`, text: 'Everything the chain memory knows about this token' }),
    el('span', { text: ` · up to block ${n(memory.index.scannedTo)}` }));
  ui.maker.hidden = false;
}

// A link with ?token=1... fills it in and grades it (read only, so it is safe to start at once).
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
// Pick from the verified token list as you type (name or symbol); the box keeps the address.
async function fillKnownTokens() {
  try {
    lists ??= await loadSiteFiles(new URL('../', location.href).href);
    const tokens = Array.isArray(lists?.files?.tokenList?.tokens) ? lists.files.tokenList.tokens : [];
    const box = document.getElementById('known-tokens');
    box.replaceChildren(...tokens
      .filter((t) => /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(t?.address ?? '')))
      .slice(0, 200)
      .map((t) => Object.assign(document.createElement('option'), { value: t.address, label: `${String(t.symbol ?? '').slice(0, 16)} · ${String(t.name ?? '').slice(0, 40)}` })));
  } catch { /* the box still takes an address */ }
}
showRows();
fillKnownTokens();
const fromLink = params.get('token') ?? '';
if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) {
  ui.token.value = fromLink;
  run();
}
