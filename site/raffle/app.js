// Raffle page. Read only: reads block ids from a node, never asks for a wallet or key, and sends nothing.
// The entry list stays in this browser. Everything from a file, the person or the chain is shown with
// textContent, never as HTML.

import { MAX_WINNERS, announcementText, checkAnnouncement, draw, hashEntries, officialRulesText, parseEntries, resultText, startHeight } from '../lib/tools/raffle/src/draw.js';
import { BLOCK_MS, NETWORKS, readChainId, readDecidingBlocks, readHead } from '../lib/tools/raffle/src/chain.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { networkLine, nextNeeds } from '../assets/setup-help.js';
import { linkWithList, listFromHash, unpackList } from '../lib/tools/raffle/src/share.js';

const $ = (id) => document.getElementById(id);
const state = { busy: false, canonical: '', hash: '', timer: null };
const RETRY_MS = 15_000;
const MAX_FILE = 50 * 1024 * 1024;

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet, key: 'mainnet' };
  if (choice === 'local') return { ...NETWORKS.local, key: 'local' };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8080.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  const rpc = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  return { label: rpc, rpc, key: 'custom' };
}

function winners() {
  const text = $('winners').value.trim();
  const n = Number(text);
  if (!/^\d{1,3}$/.test(text) || n < 1 || n > MAX_WINNERS) throw new Error(`How many winners: a whole number from 1 to ${MAX_WINNERS}.`);
  return n;
}

const entries = () => parseEntries($('entries').value);

function stopWaiting() {
  clearTimeout(state.timer);
  state.timer = null;
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['lock', 'draw', 'network', 'custom-url', 'entries-file', 'prize', 'host-name', 'who', 'how', 'free-entry', 'sample-rules', 'sample-draw']) $(id).disabled = busy;
}

function rulesFields() {
  return {
    prize: $('prize').value,
    host: $('host-name').value,
    who: $('who').value,
    how: $('how').value,
    free: $('free-entry').checked,
  };
}

function rulesAreBlank() {
  const f = rulesFields();
  return !f.prize.trim() && !f.host.trim() && !f.who.trim() && !f.how.trim() && !f.free;
}

function previewRules() {
  if (rulesAreBlank()) {
    $('rules-box').hidden = true;
    $('rules').textContent = '';
    $('rules-status').textContent = 'Fill in the prize and tick Entry is free. A sample is one click.';
    return;
  }
  try {
    $('rules').textContent = officialRulesText(rulesFields());
    $('rules-box').hidden = false;
    $('rules-status').textContent = 'Rules ready. They are added to the post when you lock the list.';
  } catch (e) {
    $('rules-box').hidden = true;
    $('rules').textContent = '';
    $('rules-status').textContent = e.message;
  }
}

function nodeError(e) {
  const text = String(e?.message ?? e);
  if (/reach the node|did not answer|HTTP/.test(text)) return `${text} Check the network choice, or try again in a minute.`;
  return text;
}

// ---------- the entries ----------

function showCount() {
  try {
    const ids = entries();
    $('entries-status').textContent = `${ids.length.toLocaleString('en-US')} ${ids.length === 1 ? 'entry' : 'entries'}.`;
  } catch (e) {
    $('entries-status').textContent = $('entries').value.trim() ? e.message : '';
  }
}

function changed() {
  stopWaiting();
  $('announce-box').hidden = true;
  $('result-box').hidden = true;
  say('lock-status', '');
  say('draw-status', '');
}

$('entries').addEventListener('input', () => { changed(); showCount(); });
$('entries-file').addEventListener('change', async () => {
  const file = $('entries-file').files?.[0];
  if (!file) return;
  if (file.size > MAX_FILE) {
    $('entries-status').textContent = 'That file is too big (over 50 MB).';
    return;
  }
  $('entries').value = await file.text();
  changed();
  showCount();
});
for (const id of ['winners', 'hash', 'start', 'custom-url']) $(id).addEventListener('input', changed);
for (const id of ['prize', 'host-name', 'who', 'how']) $(id).addEventListener('input', () => { changed(); previewRules(); });
$('free-entry').addEventListener('change', () => { changed(); previewRules(); });
$('sample-rules').addEventListener('click', () => {
  $('prize').value = '3 stickers';
  $('host-name').value = 'Sam';
  $('who').value = 'Anyone. One entry each.';
  $('how').value = 'Reply with your @name. No purchase and no payment.';
  $('free-entry').checked = true;
  changed();
  previewRules();
});
previewRules();
$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  changed();
});

// ---------- lock ----------

function shareLink(net, hash, start, n) {
  const u = new URL(window.location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('hash', hash);
  u.searchParams.set('start', String(start));
  u.searchParams.set('winners', String(n));
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  return u.toString();
}

$('lock').addEventListener('click', async () => {
  if (state.busy) return;
  changed();
  let net;
  let rules;
  let ids;
  let n;
  try {
    net = pickNetwork();
    ids = entries();
    n = winners();
  } catch (e) {
    say('lock-status', `${nodeError(e)} (Fix it in step 1, The entries.)`, 'bad');
    return;
  }
  try {
    rules = officialRulesText(rulesFields());
  } catch (e) {
    say('lock-status', nodeError(e), 'bad');
    return;
  }
  setBusy(true);
  say('lock-status', 'Reading the newest block…');
  try {
    const { canonical, hashHex } = await hashEntries(ids);
    const head = await readHead(net.rpc);
    const start = startHeight(head.height);
    const startTime = head.time + (start - head.height) * BLOCK_MS;
    state.canonical = canonical;
    state.hash = hashHex;
    // Item 157: the list rides in the check link (after "#"), so checkers need no file, when it fits a chat message.
    const plain = shareLink(net, hashHex, start, n);
    const withList = await linkWithList(plain, canonical);
    $('announce').textContent = announcementText({ hash: hashHex, start, winners: n, entries: ids.length, networkLabel: net.label, link: withList ?? plain, startTime, rules });
    $('announce-box').hidden = false;
    $('link-note').textContent = withList
      ? 'The link has the list inside: anyone who opens it can press Draw and see the same winners. The list file is a backup.'
      : 'The list is too long to fit in a link: post the list file with the text, so people can check.';
    $('hash').value = hashHex;
    $('start').value = String(start);
    say('lock-status', `Locked: ${ids.length} entries. Post the text below now, before block ${start} (about ${new Date(startTime).toLocaleTimeString()}). Don't change the list after this: its fingerprint would change.`, 'ok');
  } catch (e) {
    say('lock-status', nodeError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

$('download').addEventListener('click', () => {
  if (!state.canonical) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([state.canonical], { type: 'text/plain' }));
  a.download = `raffle-entries-${state.hash.slice(0, 12)}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

// ---------- draw ----------

function fillPicks(body, r) {
  body.replaceChildren();
  const row = (label, id) => {
    const tr = document.createElement('tr');
    for (const text of [label, id]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    body.append(tr);
  };
  r.winners.forEach((w, i) => row(r.winners.length === 1 ? 'Winner' : `Winner ${i + 1}`, w));
  r.alternates.forEach((a, i) => row(`Alternate ${i + 1}`, a));
}

function showResult(r, blocks, net, start) {
  fillPicks($('picks'), r);
  const made = new Date(blocks[0].time).toUTCString();
  $('result').textContent = `${resultText(r, { start, heights: blocks.map((b) => b.height), networkLabel: net.label })}\nBlock ${start} was made ${made}: the fingerprint must have been posted before that.`;
  $('result-box').hidden = false;
}

async function tryDraw() {
  stopWaiting();
  const net = pickNetwork();
  const ids = entries();
  const a = checkAnnouncement({ hash: $('hash').value.trim().toLowerCase(), start: $('start').value.trim(), winners: winners() });
  // The list is checked first, so a wrong list is caught without waiting for the blocks.
  const { hashHex } = await hashEntries(ids);
  if (hashHex !== a.hash) throw new Error('This entry list does not match the fingerprint: it is not the list that was locked. Check you have the right list file.');
  // AB-045: a raffle host's own node could send made-up blocks. Another node is for test chains only.
  if (net.key === 'custom' && isMainnetChainId(await readChainId(net.rpc))) { // bytes, so every spelling of mainnet's id counts (AB-009)
    throw new Error('This node says it is Koinos mainnet, but it is not the official node, so it could send made-up blocks. Pick Koinos mainnet to check a mainnet raffle.');
  }
  const blocks = await readDecidingBlocks(net.rpc, a.start);
  if (!blocks.ready) {
    const minutes = Math.max(1, Math.ceil(blocks.msLeft / 60_000));
    say('draw-status', `Waiting for the deciding blocks (${a.start} to ${blocks.last}) to be final: about ${blocks.blocksLeft} more blocks, ${minutes} min. This page checks again by itself; leave it open.`);
    state.timer = setTimeout(() => run(), RETRY_MS);
    return;
  }
  const r = await draw({ ids, blockIds: blocks.blocks.map((b) => b.id), publishedHash: a.hash, winners: a.winners });
  showResult(r, blocks.blocks, net, a.start);
  say('draw-status', `Done: picked from ${r.entries} entries with blocks ${a.start} to ${blocks.last}. Anyone with the same list gets the same result.`, 'ok');
}

async function run() {
  if (state.busy) return;
  setBusy(true);
  try {
    await tryDraw();
  } catch (e) {
    stopWaiting();
    $('result-box').hidden = true;
    say('draw-status', nodeError(e), 'bad');
  } finally {
    setBusy(false);
  }
}

$('draw').addEventListener('click', () => {
  $('result-box').hidden = true;
  say('draw-status', 'Reading the deciding blocks…');
  run();
});

// ---------- a sample draw ----------

// Shows how a draw looks, with made-up names and blocks that are already final. It has a box of its own, with nothing
// to copy: it never touches the list, the fingerprint or the result of a real raffle.
const SAMPLE = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay', 'Gus', 'Hana'];
const SAMPLE_BACK = 10; // blocks before the newest final one, so all the deciding blocks are final

$('sample-draw').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  $('sample-box').hidden = true;
  say('sample-status', 'Drawing…');
  try {
    const net = pickNetwork();
    const head = await readHead(net.rpc);
    const start = head.irreversible - SAMPLE_BACK;
    if (start < 1) throw new Error('This chain is too new for a sample draw. Try again in a few minutes.');
    const blocks = await readDecidingBlocks(net.rpc, start);
    if (!blocks.ready) throw new Error('The blocks for the sample are not final yet. Try again in a minute.');
    const { hashHex } = await hashEntries(SAMPLE);
    const r = await draw({ ids: SAMPLE, blockIds: blocks.blocks.map((b) => b.id), publishedHash: hashHex, winners: 2 });
    fillPicks($('sample-picks'), r);
    $('sample-box').hidden = false;
    say('sample-status', '');
  } catch (e) {
    say('sample-status', nodeError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- a shared link ----------

const params = new URLSearchParams(window.location.search);
if (/^[0-9a-fA-F]{64}$/.test(params.get('hash') ?? '')) $('hash').value = params.get('hash').toLowerCase();
if (/^\d{1,20}$/.test(params.get('start') ?? '')) $('start').value = params.get('start');
if (/^\d{1,3}$/.test(params.get('winners') ?? '')) $('winners').value = params.get('winners');
if (params.get('network') === 'local') $('network').value = 'local';
// AB-045: a node named in a link is never picked by itself. The check stays on the official mainnet node; the
// link's node is only filled in, with a warning, for someone checking a test chain raffle on purpose.
const rpcParam = params.get('rpc');
const linkNode = Boolean(rpcParam && /^https?:\/\/[^\s@]{1,190}$/.test(rpcParam));
if (linkNode) $('custom-url').value = rpcParam;
// The network choice is under Advanced: open it when the link is about another network.
if (linkNode || params.get('network') === 'local') {
  const network = $('network');
  network.closest('details')?.setAttribute('open', '');
}
networkLine($('network'), $('where'), {
  local: '🧪 Practice: a raffle with blocks of a test chain, not Koinos mainnet.',
  custom: '🧪 Your own node, for a test chain raffle. These are not the official Koinos mainnet blocks.',
});
const packed = listFromHash(window.location.hash);
if (params.get('hash')) {
  const load = packed
    ? 'This link has the entry list inside. Press Draw to see the winners. Check the fingerprint matches the one the host posted before the start block.'
    : 'Load the entry list from the post (paste it, or open the file in step 1), then come back here and press Draw.';
  say('draw-status', linkNode
    ? `⚠️ This link names its own node (${rpcParam.slice(0, 80)}). A host's own node could send made-up blocks and "prove" a rigged draw, so this page checks with the official Koinos mainnet node. Pick "Another node" (step 1, Advanced) only for a test chain raffle. ${load}`
    : load, linkNode ? 'bad' : '');
}

// Item 157: a check link with the list inside fills the entries (shown as text in the box, like a pasted list).
if (packed) {
  unpackList(packed).then((text) => {
    $('entries').value = text;
    showCount();
  }).catch((e) => say('draw-status', e.message, 'bad'));
}

nextNeeds('entries', () => {
  try {
    entries();
    winners();
    return '';
  } catch (e) {
    return $('entries').value.trim() ? e.message : 'Paste your entries first, one per line.';
  }
});
nextNeeds('lock', () => (/^[0-9a-f]{64}$/i.test($('hash').value.trim()) ? '' : 'Press Lock the list first. Checking someone else\'s draw? Pick step 3 at the top.'));
