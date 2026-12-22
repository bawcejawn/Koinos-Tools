// Game night helpers (item 162) on the Fair game helpers page: a coin flip, dice, teams or whose turn from a block
// about a minute ahead (final about 4 minutes from the start), with a link everyone at the table opens to see the same answer. READ ONLY: one public block
// is read through the kit's read-only client; nothing is signed, sent or stored. Text only (textContent).
import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { pickHeight, readBlockId } from '../lib/tools/fair-game-helpers/src/fair-game-helpers.js';
import { KINDS, readPlayers, flipCoin, nightDice, makeTeams, turnOrder, nightLink } from '../lib/tools/fair-game-helpers/src/game-night.js';
import { plainError } from '../assets/errors.js';
import { confetti, pop, sound } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const WAIT_MS = 10_000;
let timer = null;
let ticket = 0;
let most = 0; // the longest wait seen for this pick, for the bar
const ICON = { coin: '🪙', dice: '🎲', teams: '👥', turns: '🔢' };
const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function say(text, kind = '') {
  $('night-status').textContent = text;
  $('night-status').className = kind ? `result ${kind}` : 'result';
}

function showFields() {
  const kind = $('night-kind').value;
  for (const b of $('night-picks').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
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

// The answer as a picture: the coin's side, or the dice faces (up to ten six-sided dice).
async function bigPicture(c, id) {
  if (c.kind === 'coin') return await flipCoin(id, c.game) === 'Heads' ? '👑' : '🦅';
  if (c.kind === 'dice' && c.sides <= 6 && c.count <= 10) return (await nightDice(id, c)).map((n) => FACES[n - 1]).join(' ');
  return ICON[c.kind];
}

async function check(c, my) {
  timer = null;
  try {
    const b = await readBlockId(createReader({ network: c.network }), c.block);
    if (my !== ticket) return;
    if (!b.ready) {
      say(`Waiting for block ${c.block.toLocaleString('en-US')} to be final: ${b.blocksLeft} blocks to go (about ${Math.max(1, Math.ceil(b.blocksLeft * 3 / 60))} min). This checks again by itself.`, 'info');
      most = Math.max(most, b.blocksLeft);
      $('night-spin').textContent = ICON[c.kind];
      $('night-bar').style.width = `${Math.max(4, (1 - b.blocksLeft / most) * 100)}%`;
      $('night-wait').hidden = false;
      timer = setTimeout(() => check(c, my), WAIT_MS);
      return;
    }
    const parts = await answer(c, b.id);
    if (my !== ticket) return;
    $('night-wait').hidden = true;
    $('night-answer').replaceChildren(...parts);
    $('night-big').textContent = await bigPicture(c, b.id);
    $('night-proof').textContent = `From block ${c.block.toLocaleString('en-US')} (id ${b.id}) and the game name "${c.game}". Anyone with this link gets the same answer.`;
    $('night-result').hidden = false;
    pop($('night-big'), 'is-pop');
    if (most) { confetti(50); sound('win'); } // only when the table waited for it, not on an old link
    say('');
  } catch (e) {
    if (my !== ticket) return;
    say(e.kind ? plainError(e, 'Could not read the block: ') : e.message, 'bad');
  }
}

function run(c) {
  clearTimeout(timer);
  const my = ++ticket;
  most = 0;
  $('night-wait').hidden = true;
  $('night-result').hidden = true;
  $('night-link').textContent = nightLink(location.href, c);
  $('night-share').hidden = false;
  check(c, my);
}

$('night-kind').addEventListener('change', showFields);
$('night-picks').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('night-kind').value = b.dataset.kind;
  showFields();
});
$('night-start').addEventListener('click', async () => {
  let c;
  try {
    c = choice();
  } catch (e) {
    return say(e.message, 'bad');
  }
  $('night-start').disabled = true;
  say('Picking a block just ahead…');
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
