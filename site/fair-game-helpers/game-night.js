// Game night helpers (item 162) on the Fair game helpers page: a coin flip, dice, teams or whose turn from a block
// about a minute ahead, with a link everyone at the table opens to see the same answer. READ ONLY: one public block
// is read through the kit's read-only client; nothing is signed, sent or stored. Text only (textContent).
import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { pickHeight, readBlockId } from '../lib/tools/fair-game-helpers/src/fair-game-helpers.js';
import { KINDS, readPlayers, flipCoin, nightDice, makeTeams, turnOrder, nightLink } from '../lib/tools/fair-game-helpers/src/game-night.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const WAIT_MS = 10_000;
let timer = null;
let ticket = 0;

function say(text, kind = '') {
  $('night-status').textContent = text;
  $('night-status').className = kind ? `result ${kind}` : 'result';
}

function showFields() {
  const kind = $('night-kind').value;
  $('night-names-row').hidden = !(kind === 'teams' || kind === 'turns');
  $('night-teams-row').hidden = kind !== 'teams';
  $('night-dice-row').hidden = kind !== 'dice';
}

function choice() {
  const kind = $('night-kind').value;
  if (!KINDS.includes(kind)) throw new Error('Pick what to do.');
  const game = $('night-game').value.trim().slice(0, 60) || 'game night';
  const c = { kind, game, network: $('network').value };
  if (kind === 'teams' || kind === 'turns') c.names = readPlayers($('night-names').value);
  if (kind === 'teams') c.teams = Number($('night-teams').value);
  if (kind === 'dice') { c.sides = Number($('night-sides').value); c.count = Number($('night-count').value); }
  return c;
}

function line(text, strong = '') {
  const p = document.createElement('p');
  if (strong) {
    const b = document.createElement('strong');
    b.textContent = strong;
    p.append(b, ' ');
  }
  p.append(text);
  return p;
}

async function answer(c, id) {
  if (c.kind === 'coin') return [line(await flipCoin(id, c.game), '🪙')];
  if (c.kind === 'dice') return [line((await nightDice(id, c)).join(' · '), '🎲')];
  if (c.kind === 'turns') return (await turnOrder(id, c.names, c.game)).map((n, i) => line(n, `${i + 1}.`));
  return (await makeTeams(id, c.names, c.teams, c.game)).map((t, i) => line(t.join(', '), `Team ${i + 1}:`));
}

async function check(c, my) {
  timer = null;
  try {
    const b = await readBlockId(createReader({ network: c.network }), c.block);
    if (my !== ticket) return;
    if (!b.ready) {
      say(`Waiting for block ${c.block.toLocaleString('en-US')} to be final: ${b.blocksLeft} blocks to go (about ${Math.max(1, Math.ceil(b.blocksLeft * 3 / 60))} min). This checks again by itself.`, 'info');
      timer = setTimeout(() => check(c, my), WAIT_MS);
      return;
    }
    const parts = await answer(c, b.id);
    if (my !== ticket) return;
    $('night-answer').replaceChildren(...parts);
    $('night-proof').textContent = `From block ${c.block.toLocaleString('en-US')} (id ${b.id}) and the game name "${c.game}". Anyone with this link gets the same answer.`;
    $('night-result').hidden = false;
    say('');
  } catch (e) {
    if (my !== ticket) return;
    say(e.kind ? plainError(e, 'Could not read the block: ') : e.message, 'bad');
  }
}

function run(c) {
  clearTimeout(timer);
  const my = ++ticket;
  $('night-result').hidden = true;
  $('night-link').textContent = nightLink(location.href, c);
  $('night-share').hidden = false;
  check(c, my);
}

$('night-kind').addEventListener('change', showFields);
$('night-start').addEventListener('click', async () => {
  let c;
  try {
    c = choice();
  } catch (e) {
    return say(e.message, 'bad');
  }
  $('night-start').disabled = true;
  say('Picking a block about a minute ahead…');
  try {
    const head = await createReader({ network: c.network }).headInfo();
    c.block = pickHeight(head.height);
    run(c);
  } catch (e) {
    say(e.kind ? plainError(e, 'Could not read the newest block: ') : e.message, 'bad');
  } finally {
    $('night-start').disabled = false;
  }
});

// A shared game night link: fill everything in and show the same answer (or wait for the block).
const p = new URLSearchParams(location.search);
if (KINDS.includes(p.get('night')) && /^\d{1,12}$/.test(p.get('block') ?? '')) {
  $('night-kind').value = p.get('night');
  if (p.get('game')) $('night-game').value = p.get('game').slice(0, 60);
  if (p.get('names')) $('night-names').value = p.get('names').slice(0, 5000);
  for (const k of ['teams', 'sides', 'count']) if (/^\d{1,7}$/.test(p.get(k) ?? '')) $(`night-${k}`).value = p.get(k);
  showFields();
  try {
    const c = choice();
    c.block = Number(p.get('block'));
    run(c);
  } catch (e) {
    say(e.message, 'bad');
  }
} else {
  showFields();
}
