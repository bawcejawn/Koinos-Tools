// Address book and address check page. READ ONLY on the chain: no wallet, no key; nothing is signed
// or sent. The book (public addresses and the person's own names for them) is kept in this
// browser's localStorage and in files the person saves; nothing is uploaded. Everything from the
// chain, the book or a loaded file is shown with textContent, never as HTML.

import {
  LIMITS, MAINNET_CHAIN_ID, STORAGE_KEY, bookFile, checkAddress, loadBook, makeKnowledge, mergeBooks, removeEntry, resolveInput, saveEntry, storeBook,
} from '../lib/tools/address-book/src/address-book.js';
import { describe, makeContext as historyContext, readHistoryPage, addTimes, tokenOf, amountWords } from '../lib/tools/wallet-history/src/history.js';
import { scanForPoisoning, splitForShow } from '../lib/tools/address-book/src/poisoning.js';
import { dealCard } from '../lib/tools/address-book/src/trust.js';
import { relatedTools } from '../lib/tools/address-book/src/related.js';
import { loadSiteFiles, reachableNode, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { copyButton } from '../assets/copy.js';
import { plainError, isNetworkError } from '../assets/errors.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { keepInAddress } from '../assets/url-state.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet', backup: 'https://api.koinosblocks.com' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const LEVEL_WORDS = { danger: 'Stop', warning: 'Look closer', info: 'Good to know', ok: 'Fine' };
const VERDICT_CLASS = { danger: 'danger', warning: 'unsure', ok: 'good' };

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), target: $('target'), check: $('check'),
  status: $('status'), result: $('result'), verdict: $('verdict'), findings: $('findings'), resultLinks: $('result-links'), dealList: $('deal-list'),
  entryAddress: $('entry-address'), entryLabel: $('entry-label'), entryNote: $('entry-note'), entryWatch: $('entry-watch'), save: $('save'),
  bookStatus: $('book-status'), refresh: $('refresh'), exportBook: $('export'), importButton: $('import-button'), importFile: $('import'),
  entries: $('entries'), bookHint: $('book-hint'), bookProblem: $('book-problem'), bookCount: $('book-count'), keep: $('keep'),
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

const say = (where, text, kind = '') => where.replaceChildren(el('span', { class: kind, text }));

// ---- three jobs, one at a time: check, scan, saved ----

const PANES = ['check', 'poisoning', 'book'];
const jobs = [...$('jobs').querySelectorAll('button[data-pane]')];
function openPane(name) {
  if (!PANES.includes(name)) return;
  for (const p of PANES) $(`pane-${p}`).hidden = p !== name;
  for (const b of jobs) b.setAttribute('aria-pressed', String(b.dataset.pane === name));
}
for (const b of jobs) b.addEventListener('click', () => { openPane(b.dataset.pane); keepInAddress({ job: b.dataset.pane === 'check' ? '' : b.dataset.pane }); });
openPane(new URLSearchParams(location.search).get('job') ?? '');
// A link to a part of the page (#poisoning, #entry-address) opens the job that holds it.
function openLinked() {
  const at = location.hash.length > 1 ? $(location.hash.slice(1)) : null;
  const pane = at?.closest('section[id^="pane-"]');
  if (!pane) return;
  openPane(pane.id.slice('pane-'.length));
  at.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', openLinked);

// Something is wrong with the saved book: said above all three jobs, because a check without the book can miss a look-alike.
function bookTrouble(text, ...more) {
  ui.bookProblem.replaceChildren(el('span', { class: 'bad', text }), ...more);
  ui.bookProblem.hidden = false;
}

function nodeChoice() {
  const choice = ui.network.value;
  if (choice !== 'custom') return { choice, url: NODES[choice].url };
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return { choice, url: url.href };
}

// ---- the book ----

let storage = null;
try {
  storage = window.localStorage;
} catch {
  storage = null;
}
let book = { standard: 'koinos-address-book/1', entries: [] };
const activity = new Map(); // address -> { text, time } from the last refresh

function keep(next) {
  book = next;
  try {
    if (storage) storeBook(storage, book);
  } catch {
    bookTrouble('This browser would not keep the book (it may be full or in private mode). Save it to a file.');
  }
  renderBook();
}

const pageLink = (folder, address, choice, param = 'address') => {
  const u = new URL(`../${folder}/`, location.href);
  u.searchParams.set(param, address);
  if (choice === 'local') u.searchParams.set('network', 'local');
  return u.href;
};

function renderBook() {
  ui.entries.replaceChildren();
  const choice = ui.network.value;
  for (const e of book.entries) {
    const name = el('td', {}, el('strong', { text: e.label }));
    if (e.watch) name.append(' ', el('span', { class: 'pill', text: 'Watch' }));
    if (e.note) name.append(el('br'), el('span', { class: 'hint', text: e.note }));
    const addr = el('td', { 'data-label': 'Address' }, el('span', { class: 'addr', text: e.address }), ' ', copyButton(e.address));
    const seen = activity.get(e.address);
    const act = el('td', { class: 'hint', 'data-label': 'Latest activity', text: e.watch ? (seen ? seen.text : 'Click Refresh watch list') : '–' });
    const actions = el('div', { class: 'entry-actions' },
      el('a', { href: pageLink('wallet-history', e.address, choice), text: 'History' }),
      el('a', { href: pageLink('portfolio', e.address, choice), text: 'Portfolio' }),
      el('a', { href: pageLink('wallet-scanner', e.address, choice), text: 'Safety scan' }));
    const checkIt = el('button', { type: 'button', class: 'secondary', text: 'Check' });
    checkIt.addEventListener('click', () => {
      ui.target.value = e.address;
      openPane('check');
      check();
    });
    const edit = el('button', { type: 'button', class: 'secondary', text: 'Edit' });
    edit.addEventListener('click', () => {
      ui.entryAddress.value = e.address;
      ui.entryLabel.value = e.label;
      ui.entryNote.value = e.note ?? '';
      ui.entryWatch.checked = Boolean(e.watch);
      ui.entryLabel.focus();
    });
    const remove = el('button', { type: 'button', class: 'secondary', text: 'Remove' });
    remove.addEventListener('click', () => {
      keep(removeEntry(book, e.address));
      say(ui.bookStatus, `Removed "${e.label}".`, 'ok');
      const undo = el('button', { type: 'button', class: 'secondary small', text: 'Undo' });
      undo.addEventListener('click', async () => {
        try {
          if (!book.entries.some((x) => x.address === e.address)) keep(await saveEntry(book, e));
          say(ui.bookStatus, `"${e.label}" is back.`, 'ok');
        } catch (error) {
          say(ui.bookStatus, error.message, 'bad');
        }
      });
      ui.bookStatus.append(' ', undo);
    });
    actions.append(checkIt, edit, remove);
    ui.entries.append(el('tr', {}, name, addr, act, el('td', {}, actions)));
  }
  if (!book.entries.length) ui.entries.append(el('tr', {}, el('td', { colspan: '4', text: 'No addresses saved yet.' })));
  const watched = book.entries.filter((e) => e.watch).length;
  ui.bookHint.textContent = `${book.entries.length} of ${LIMITS.entries} addresses, ${watched} of ${LIMITS.watch} watched. Kept only in this browser.`;
  ui.bookCount.textContent = book.entries.length ? `${book.entries.length} saved` : 'Give people names';
  ui.refresh.disabled = watched === 0;
}

ui.save.addEventListener('click', async () => {
  try {
    const next = await saveEntry(book, { address: ui.entryAddress.value, label: ui.entryLabel.value, note: ui.entryNote.value, watch: ui.entryWatch.checked });
    const saved = next.entries.find((x) => x.address === ui.entryAddress.value.trim());
    keep(next);
    say(ui.bookStatus, `Saved "${saved.label}".`, 'ok');
    ui.entryAddress.value = '';
    ui.entryLabel.value = '';
    ui.entryNote.value = '';
    ui.entryWatch.checked = false;
  } catch (error) {
    say(ui.bookStatus, error.message, 'bad');
  }
});

ui.exportBook.addEventListener('click', () => {
  const blob = new Blob([bookFile(book)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `koinos-address-book-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

ui.importButton.addEventListener('click', () => ui.importFile.click());
ui.importFile.addEventListener('change', async () => {
  const file = ui.importFile.files?.[0];
  ui.importFile.value = '';
  if (!file) return;
  if (file.size > LIMITS.fileBytes) {
    say(ui.bookStatus, 'That file is too big to be an address book.', 'bad');
    return;
  }
  const r = await mergeBooks(book, await file.text());
  if (r.problem) {
    say(ui.bookStatus, r.problem, 'bad');
    return;
  }
  keep(r.book);
  say(ui.bookStatus, `Added ${r.added} address${r.added === 1 ? '' : 'es'}${r.skipped ? `, skipped ${r.skipped} (already in the book, or not valid)` : ''}.`, 'ok');
});

// ---- watch list: the latest thing that happened to each watched address ----

let lists = null;
async function siteFiles() {
  lists ??= await loadSiteFiles(new URL('../', location.href).href);
  return lists;
}

async function connect() {
  const picked = nodeChoice();
  const { choice } = picked;
  const backup = NODES[choice]?.backup;
  const { url, chainId } = backup ? await reachableNode([picked.url, backup]) : { url: picked.url, chainId: await readChainId(picked.url) };
  if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
  if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
  return { choice, url, chainId };
}

let networkRound = 0; // goes up when the network changes, so a running refresh drops its answers

ui.refresh.addEventListener('click', async () => {
  ui.refresh.disabled = true;
  const round = networkRound;
  try {
    say(ui.bookStatus, 'Reading the latest activity of each watched address…');
    const node = await connect();
    const { files, notes } = await siteFiles();
    const ctx = historyContext({ chainId: node.chainId, files, notes, book: book.entries, chain: { url: node.url } });
    for (const e of book.entries.filter((x) => x.watch)) {
      if (round !== networkRound) break;
      try {
        const page = await readHistoryPage(node.url, e.address, { limit: 1 });
        await addTimes(node.url, page.items);
        const item = page.items[0];
        if (!item) {
          activity.set(e.address, { text: 'No activity yet' });
          continue;
        }
        const w = await describe(item, e.address, ctx);
        activity.set(e.address, { text: `${item.time ? `${new Date(item.time).toLocaleString()}: ` : ''}${w.title}` });
      } catch (error) {
        if (round === networkRound) activity.set(e.address, { text: isNetworkError(error) ? 'Could not reach a node' : `Could not read (${String(error?.message ?? error).slice(0, 80)})` });
      }
    }
    if (round !== networkRound) {
      activity.clear();
      renderBook();
      say(ui.bookStatus, 'The network changed, so the watch list was not read. Click Refresh again.');
      return;
    }
    renderBook();
    say(ui.bookStatus, `Watch list read: ${new Date().toLocaleString()}.`, 'ok');
  } catch (error) {
    say(ui.bookStatus, plainError(error, 'Could not read the watch list: '), 'bad');
  } finally {
    ui.refresh.disabled = !book.entries.some((e) => e.watch);
  }
});

// ---- the check ----

ui.network.addEventListener('change', () => {
  ui.customRow.hidden = ui.network.value !== 'custom';
  networkRound += 1;
  activity.clear();
  renderBook();
});
ui.check.addEventListener('click', () => check());
ui.keep.addEventListener('click', () => {
  openPane('book');
  ui.entryLabel.focus();
});
ui.target.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') check();
});

let busy = false;
async function check() {
  if (busy) return;
  busy = true;
  ui.check.disabled = true;
  ui.result.hidden = true;
  try {
    say(ui.status, 'Connecting to the node…');
    const node = await connect();
    const { files, notes } = await siteFiles();
    const target = await resolveInput(ui.target.value, { url: node.url, chainId: node.chainId });
    say(ui.status, 'Checking…');
    const knowledge = makeKnowledge({ chainId: node.chainId, files, notes });
    const r = await checkAddress(target.address, { url: node.url, chainId: node.chainId, book, knowledge, name: target.name ?? null, nameWarnings: target.nameWarnings ?? [] });
    render(r, node.choice);
    say(ui.status, `Checked: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(ui.status, plainError(error), 'bad');
  } finally {
    busy = false;
    ui.check.disabled = false;
  }
}

function render(r, choice) {
  ui.verdict.className = `answer ${VERDICT_CLASS[r.verdict.level]}`;
  ui.verdict.replaceChildren(
    el('p', {}, el('strong', { text: r.verdict.text })),
    el('p', {}, el('span', { class: 'addr', text: r.address }), ' ', copyButton(r.address)),
  );
  // Before a deal (item 73): wallet age, last active, scam reports, @name.
  ui.dealList.replaceChildren(...dealCard(r.facts).flatMap((row) => [el('dt', { text: row.label }), el('dd', { text: row.value })]));
  ui.findings.replaceChildren(...r.findings.map((f) => el('li', { class: `finding level-${f.level}` },
    el('span', { class: `pill pill-${f.level}`, text: LEVEL_WORDS[f.level] }), ' ', el('span', { text: f.text }))));
  // More about this address: the tools that fit what it is (a wallet, a contract, a token).
  ui.resultLinks.replaceChildren(el('strong', { text: 'More about this address: ' }),
    ...relatedTools(r.facts).map((t) => el('a', { href: pageLink(t.page, r.address, choice, t.param), text: t.text })));
  // No offer to save what the check says to stop for: saving it would make a fake look familiar.
  ui.keep.hidden = Boolean(r.label) || r.verdict.level === 'danger';
  if (!r.label) {
    ui.entryAddress.value = r.address;
    ui.entryLabel.value = '';
  }
  ui.result.hidden = false;
}

// ---- address poisoning alarm (item 69) ----

const poison = { owner: $('poison-owner'), scan: $('poison-scan'), status: $('poison-status'), found: $('poison-found') };

// An address with its matching start and end in bold and the middle that differs marked.
function shownAddress(address, other) {
  const p = splitForShow(address, other);
  return el('span', { class: 'addr poison-addr' }, el('strong', { text: p.start }), el('mark', { text: p.middle }), el('strong', { text: p.end }));
}

poison.scan.addEventListener('click', async () => {
  const owner = poison.owner.value.trim();
  poison.found.hidden = true;
  if (!/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(owner)) return say(poison.status, 'Paste your own Koinos address (it starts with 1), or press Connect wallet.', 'bad');
  poison.scan.disabled = true;
  try {
    say(poison.status, 'Reading your recent history…');
    const node = await connect();
    const { files, notes } = await siteFiles();
    const r = await scanForPoisoning(node.url, owner, { book });
    const ctx = historyContext({ chainId: node.chainId, files, notes, book: book.entries, chain: { url: node.url } });
    const rows = [];
    for (const x of r.found) {
      const token = await tokenOf(ctx, x.token);
      const realName = x.realName ? `"${x.realName}" in your address book` : 'someone you sent coins to';
      rows.push(el('li', { class: `poison-row${x.sentToFake ? ' sent' : ''}` },
        el('p', {}, el('span', { class: `pill ${x.sentToFake ? 'pill-danger' : 'pill-warning'}`, text: x.sentToFake ? 'You sent to it' : 'Fake look-alike' }), ' ',
          el('span', { text: x.received ? `${x.received} transfer${x.received === 1 ? '' : 's'} came from it${x.smallest !== null ? `, the smallest ${amountWords(x.smallest, token)}` : ''}.` : 'It is in your history.' })),
        el('p', { class: 'poison-pair' }, el('span', { class: 'hint', text: 'Fake: ' }), shownAddress(x.fake, x.real)),
        el('p', { class: 'poison-pair' }, el('span', { class: 'hint', text: `Real (${realName}): ` }), shownAddress(x.real, x.fake)),
        el('p', { class: 'hint', text: x.sentToFake ? 'You already sent coins to the look-alike. If that was a mistake, the coins cannot be pulled back: tell the person you meant to pay, and stop copying addresses from your history.' : 'Never copy this address from your history. Save the real one in your address book and pick it from there.' })));
    }
    poison.found.replaceChildren(...rows);
    poison.found.hidden = rows.length === 0;
    const scope = `${r.scanned} entr${r.scanned === 1 ? 'y' : 'ies'}${r.complete ? ' (your whole history)' : ' (your most recent)'}`;
    say(poison.status, rows.length ? `Found ${rows.length} look-alike address${rows.length === 1 ? '' : 'es'} in ${scope}.` : `No look-alikes found in ${scope}. Nothing was signed or sent.`, rows.length ? 'bad' : 'ok');
  } catch (error) {
    say(poison.status, plainError(error, 'Could not scan: '), 'bad');
  } finally {
    poison.scan.disabled = false;
  }
});

// ---- start ----

// Another tab (or Pay me links) changed the book: show that one, so saving here never writes over it.
window.addEventListener('storage', async (e) => {
  if (e.key !== STORAGE_KEY) return;
  book = (await loadBook(storage)).book;
  renderBook();
});

(async () => {
  const loaded = await loadBook(storage);
  book = loaded.book;
  if (loaded.problem) {
    const copy = loaded.backup ? el('a', { href: URL.createObjectURL(new Blob([loaded.backup], { type: 'application/json' })), download: 'koinos-address-book-damaged-copy.json', text: 'Download the copy' }) : null;
    bookTrouble(loaded.problem, ...(copy ? [' ', copy] : []));
  } else if (!storage) bookTrouble('This browser does not let the page keep data. Save the book to a file before you leave.');
  renderBook();
  openLinked();
  // ?address=1... (from another page or the site search) fills in the check box and checks it: only reads.
  const params = new URLSearchParams(location.search);
  const fromLink = params.get('address');
  if (fromLink && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.target.value = fromLink;
  if (params.get('network') === 'local') {
    ui.network.value = 'local';
    ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
  }
  if (ui.target.value) check();
})();
