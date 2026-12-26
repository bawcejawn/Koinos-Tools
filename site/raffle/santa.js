// Secret Santa draw on the raffle page (roadmap item 158). Read only: it reads block ids from a node, never
// asks for a wallet or a key, and sends nothing. Names, the secret code and the matches stay in this browser
// (localStorage) and in the links the organizer copies. Everything shown is set with textContent.

import { DECIDING_BLOCKS } from '../lib/tools/raffle/src/draw.js';
import { BLOCK_MS, NETWORKS, postedBefore, readDecidingBlocks, readHead } from '../lib/tools/raffle/src/chain.js';
import {
  checkLink, drawSanta, lockMessage, lockSanta, newSecret, personLink, readNames, readSantaHash, santaStart,
} from '../lib/tools/raffle/src/santa.js';
import { copyButton } from '../assets/copy.js';

const STORE = 'koinos-tools.secret-santa.v1';
const $ = (id) => document.getElementById(id);
const PAGE = `${window.location.origin}${window.location.pathname}`;

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

// The same node choice as the raffle above (section 1): mainnet unless the person picked another.
function node() {
  const choice = $('network')?.value ?? 'mainnet';
  if (choice === 'local') return NETWORKS.local.rpc;
  if (choice === 'custom') {
    const url = new URL($('custom-url').value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  }
  return NETWORKS.mainnet.rpc;
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    return s && Array.isArray(s.names) && typeof s.secret === 'string' ? s : null;
  } catch { return null; }
}
// True when this browser kept it. Private windows and full or blocked storage say no.
function save(s) {
  try { localStorage.setItem(STORE, JSON.stringify(s)); return true; } catch { return false; }
}

const plain = (e) => (/fetch|network|timed out|abort/i.test(String(e?.message)) ? 'The node did not answer. Wait a moment and press the button again.' : e.message);

async function blocksOrWait(start, status) {
  const r = await readDecidingBlocks(node(), start);
  if (!r.ready) {
    const min = Math.max(1, Math.ceil(r.msLeft / 60_000));
    say(status, `Not yet: the ${DECIDING_BLOCKS} blocks from block ${start} must be final first. About ${min} minute${min === 1 ? '' : 's'} to go: press the button again then.`);
    return null;
  }
  return r.blocks;
}

// ---------- organizer ----------

function showLock(s) {
  $('santa-message').textContent = lockMessage({ fingerprint: s.fingerprint, start: s.start, people: s.names.length });
  $('santa-lock-box').hidden = false;
  $('santa-draw').disabled = false;
}

$('santa-lock').addEventListener('click', async () => {
  const button = $('santa-lock');
  button.disabled = true;
  try {
    const names = readNames($('santa-names').value);
    say('santa-lock-status', 'Reading the newest block…');
    const head = await readHead(node());
    const secret = newSecret();
    const { fingerprint } = await lockSanta(names, secret);
    const s = { names, secret, fingerprint, start: santaStart(head.height), drawn: false };
    // Without the saved secret code nobody could ever make the links, so never hand out a message to post.
    if (!save(s)) throw new Error('Nothing was locked: this browser will not save anything for this page, so the draw could not be finished later. Open the page in a normal window (not a private one), or free some space, then press Lock again.');
    $('santa-links-box').hidden = true;
    $('santa-after').hidden = true;
    say('santa-lock-status', `Locked ${names.length} names. Post the message below in your group chat now, before block ${s.start} (about ${new Date(head.time + (s.start - head.height) * BLOCK_MS).toLocaleTimeString()}). Too late? Press Lock again and post the new message.`, 'ok');
    showLock(s);
  } catch (e) {
    say('santa-lock-status', plain(e), 'bad');
  } finally {
    button.disabled = false;
  }
});

$('santa-draw').addEventListener('click', async () => {
  const s = load();
  if (!s) { say('santa-draw-status', 'Lock the names first.', 'bad'); return; }
  const button = $('santa-draw');
  button.disabled = true;
  try {
    say('santa-draw-status', 'Reading the deciding blocks…');
    const blocks = await blocksOrWait(s.start, 'santa-draw-status');
    if (!blocks) return;
    const blockIds = blocks.map((b) => b.id);
    const { pairs } = await drawSanta({ names: s.names, secret: s.secret, fingerprint: s.fingerprint, blockIds });
    save({ ...s, drawn: true }); // only a reminder: the links below work either way
    const list = $('santa-links');
    list.replaceChildren();
    for (const p of pairs) {
      const li = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = p.from;
      li.append(name, ' ', copyButton(personLink(PAGE, { from: p.from, to: p.to, fingerprint: s.fingerprint, start: s.start }), 'Copy their link'));
      list.append(li);
    }
    $('santa-links-box').hidden = false;
    $('santa-links-box').open = true;
    $('santa-check-link').textContent = checkLink(PAGE, { names: s.names, secret: s.secret, start: s.start });
    $('santa-after').hidden = false;
    say('santa-draw-status', `Done. Send each person their own link (privately). Each link shows only that person's match.`, 'ok');
  } catch (e) {
    say('santa-draw-status', plain(e), 'bad');
  } finally {
    button.disabled = false;
  }
});

$('santa-names').addEventListener('input', () => { $('santa-draw').disabled = true; });

// ---------- a person's link, or the check link ----------

async function openCheck(c) {
  $('santa-check').hidden = false;
  say('santa-check-status', 'Reading the deciding blocks…');
  try {
    const blocks = await blocksOrWait(c.start, 'santa-check-status');
    if (!blocks) return;
    const blockIds = blocks.map((b) => b.id);
    const { fingerprint, pairs } = await drawSanta({ names: c.names, secret: c.secret, blockIds });
    const body = $('santa-pairs');
    body.replaceChildren();
    for (const p of pairs) {
      const tr = document.createElement('tr');
      for (const text of [p.from, '→', p.to]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      body.append(tr);
    }
    say('santa-check-status', `Every match, worked out again from blocks ${c.start} to ${c.start + DECIDING_BLOCKS - 1}. The fingerprint is ${fingerprint}: it must be the one the organizer posted. ${postedBefore(c.start, blocks[0].time)}`, 'ok');
  } catch (e) {
    say('santa-check-status', plain(e), 'bad');
  }
}

// The person's page says by itself when the start block was made: nobody knows that from a block number.
async function showWhenMade({ start }, text) {
  const add = (more, kind = '') => say('santa-person-status', `${text} ${more}`, kind);
  add('Looking up when that block was made…');
  try {
    const r = await readDecidingBlocks(node(), start);
    if (r.ready) add(postedBefore(start, r.blocks[0].time));
    else add(`This node does not show the blocks from ${start} as final yet, and a finished draw needs them. The node may be behind: reload this page in a few minutes. Still the same? Ask the organizer.`, 'bad');
  } catch {
    add(`We could not look up when block ${start} was made: reload this page to try again.`);
  }
}

let link = null;
try {
  link = readSantaHash(window.location.hash);
} catch (e) {
  $('santa-person').hidden = false;
  say('santa-person-status', e.message, 'bad');
}
if (link?.kind === 'person') {
  $('santa-person').hidden = false;
  $('santa-you').textContent = link.from;
  $('santa-to').textContent = link.to;
  showWhenMade(link, `This draw comes from Koinos blocks ${link.start} to ${link.start + DECIDING_BLOCKS - 1}. It is fair when the organizer posted fingerprint ${link.fingerprint} and start block ${link.start} before that block was made.`);
  $('santa-organizer').hidden = true;
  $('santa').scrollIntoView?.({ block: 'start' });
} else if (link?.kind === 'check') {
  $('santa-organizer').hidden = true;
  $('santa').scrollIntoView?.({ block: 'start' });
  openCheck(link);
} else {
  const s = load();
  if (s) {
    $('santa-names').value = s.names.join('\n');
    showLock(s);
    say('santa-lock-status', `Your last Secret Santa: ${s.names.length} names, start block ${s.start}.${s.drawn ? ' Press "Make everyone\'s links" to see the links again.' : ' Not posted yet? Press Lock again, so you post it before its block is made.'}`);
  }
}
