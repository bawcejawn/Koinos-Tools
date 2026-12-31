// Bracket maker on the raffle page (roadmap item 165). Read only: it reads block ids from a node, never asks for a
// wallet or a key, and sends nothing. The players, the start block and the ticks stay in this browser
// (localStorage) and in the share link, after # (never sent to a server). Everything shown is set with textContent.

import { DECIDING_BLOCKS } from '../lib/tools/raffle/src/draw.js';
import { BLOCK_MS, NETWORKS, postedBefore, readDecidingBlocks, readHead } from '../lib/tools/raffle/src/chain.js';
import {
  BYE, bracketLink, bracketStart, buildRounds, lockBracket, lockMessage, readBracketHash, readPlayers, seedPlayers, setWinner,
} from '../lib/tools/raffle/src/bracket.js';

const STORE = 'koinos-tools.bracket.v1';
const $ = (id) => document.getElementById(id);
const PAGE = `${window.location.origin}${window.location.pathname}`;

function say(text, kind = '', id = 'bracket-status') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

// The same node choice as the raffle above: mainnet unless the person picked another.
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

const plain = (e) => (/fetch|network|timed out|abort/i.test(String(e?.message)) ? 'The node did not answer. Wait a moment and press the button again.' : e.message);

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (!s || !Array.isArray(s.players) || !Number.isSafeInteger(s.start)) return null;
    return { players: readPlayers(s.players.join('\n')), start: s.start, fingerprint: String(s.fingerprint ?? ''), winners: Array.isArray(s.winners) ? s.winners : [] };
  } catch { return null; }
}
// True when this browser kept it. Private windows and full or blocked storage say no.
function save(s) {
  try { localStorage.setItem(STORE, JSON.stringify(s)); return true; } catch { return false; }
}
const NOT_KEPT = 'This browser will not save it, so copy the share link before you close this page.';

// The bracket being shown: { players, start, fingerprint, seeds, winners, fromLink }.
let state = null;

function roundName(i, count) {
  if (i === count - 1) return 'Final';
  if (i === count - 2) return 'Semi-finals';
  if (i === count - 3) return 'Quarter-finals';
  return `Round ${i + 1}`;
}

function render() {
  const { rounds, champion } = buildRounds(state.seeds, state.winners);
  const box = $('bracket-rounds');
  box.replaceChildren();
  rounds.forEach((round, r) => {
    const col = document.createElement('div');
    col.className = 'bracket-round';
    const h = document.createElement('h3');
    h.textContent = roundName(r, rounds.length);
    col.append(h);
    round.forEach((m, i) => {
      const match = document.createElement('div');
      match.className = 'bracket-match';
      for (const who of [m.a, m.b]) {
        if (who === BYE || (m.a === null || m.b === null)) {
          const span = document.createElement('span');
          span.textContent = who ?? (m.bye ? 'bye' : 'waiting');
          if (who !== null) span.className = m.winner === who ? 'player won' : 'player';
          match.append(span);
          continue;
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = who;
        b.dataset.round = String(r);
        b.dataset.match = String(i);
        if (m.winner === who) {
          b.className = 'won';
          b.setAttribute('aria-pressed', 'true');
        } else b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', () => tick(r, i, m.winner === who ? null : who));
        match.append(b);
      }
      col.append(match);
    });
    box.append(col);
  });
  const champ = $('bracket-champion');
  champ.hidden = champion === null;
  champ.textContent = champion === null ? '' : `🏆 Champion: ${champion}`;
  $('bracket-link').textContent = bracketLink(PAGE, { players: state.players, start: state.start, winners: state.winners });
  $('bracket-view').hidden = false;
}

function tick(r, i, who) {
  try {
    state.winners = setWinner(state.seeds, state.winners, r, i, who);
    const kept = state.fromLink || save({ players: state.players, start: state.start, fingerprint: state.fingerprint, winners: state.winners });
    render();
    if (!kept) say(NOT_KEPT);
  } catch (e) {
    say(e.message, 'bad');
  }
}

async function makeBracket() {
  const button = $('bracket-make');
  button.disabled = true;
  try {
    say('Reading the deciding blocks…');
    const r = await readDecidingBlocks(node(), state.start);
    if (!r.ready) {
      const min = Math.max(1, Math.ceil(r.msLeft / 60_000));
      say(`Not yet: the ${DECIDING_BLOCKS} blocks from block ${state.start} must be final first. About ${min} minute${min === 1 ? '' : 's'} to go: press the button again then.`);
      return;
    }
    const { fingerprint, seeds } = await seedPlayers(state.players, r.blocks.map((b) => b.id));
    if (state.fingerprint && state.fingerprint !== fingerprint) throw new Error('These players do not match the fingerprint that was locked.');
    state.fingerprint = fingerprint;
    state.seeds = seeds;
    buildRounds(seeds, state.winners); // a damaged link's ticks are refused here
    render();
    say(`Seeded from blocks ${state.start} to ${state.start + DECIDING_BLOCKS - 1}. Fingerprint ${fingerprint}: it must match the one the organizer posted. ${postedBefore(state.start, r.blocks[0].time)}`, 'ok');
  } catch (e) {
    say(plain(e), 'bad');
  } finally {
    button.disabled = false;
  }
}

$('bracket-lock').addEventListener('click', async () => {
  const button = $('bracket-lock');
  button.disabled = true;
  try {
    const players = readPlayers($('bracket-players').value);
    say('Reading the newest block…', '', 'bracket-lock-status');
    const head = await readHead(node());
    const { fingerprint } = await lockBracket(players);
    state = { players, start: bracketStart(head.height), fingerprint, seeds: null, winners: [], fromLink: false };
    const kept = save({ players, start: state.start, fingerprint, winners: [] });
    $('bracket-view').hidden = true;
    $('bracket-message').textContent = lockMessage({ fingerprint, start: state.start, count: players.length });
    $('bracket-lock-box').hidden = false;
    $('bracket-make').disabled = false;
    say(`Locked ${players.length} players. Post the message below now, before block ${state.start} (about ${new Date(head.time + (state.start - head.height) * BLOCK_MS).toLocaleTimeString()}). Too late? Press Lock again and post the new message.${kept ? '' : ' This browser will not save it: keep this page open until the bracket is made.'}`, 'ok', 'bracket-lock-status');
    say('');
  } catch (e) {
    say(plain(e), 'bad', 'bracket-lock-status');
  } finally {
    button.disabled = false;
  }
});

$('bracket-make').addEventListener('click', makeBracket);
$('bracket-players').addEventListener('input', () => { if (!state?.fromLink) $('bracket-make').disabled = true; });

let link = null;
try {
  link = readBracketHash(window.location.hash);
} catch (e) {
  say(e.message, 'bad');
}
if (link) {
  state = { ...link, fingerprint: '', seeds: null, fromLink: true };
  $('bracket-organizer').hidden = true;
  $('bracket').scrollIntoView?.({ block: 'start' });
  makeBracket();
} else {
  const s = load();
  if (s) {
    state = { ...s, seeds: null, fromLink: false };
    $('bracket-players').value = s.players.join('\n');
    $('bracket-message').textContent = lockMessage({ fingerprint: s.fingerprint, start: s.start, count: s.players.length });
    $('bracket-lock-box').hidden = false;
    $('bracket-make').disabled = false;
    say(`Your last bracket: ${s.players.length} players, start block ${s.start}. Press "Make the bracket" to see it again.`, '', 'bracket-lock-status');
  }
}
