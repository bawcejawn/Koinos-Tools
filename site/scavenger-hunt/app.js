// Chain scavenger hunt: the page. READ ONLY: it reads blocks through the starter kit's read-only client and this
// site's own token and contract lists, and never signs or sends anything. Found clues and badges are saved only in
// this browser (STORE_KEY). Everything from the chain, the lists or the person is shown as text (textContent).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import {
  CLUES, SCAN_TOP, STORE_KEY, answerOf, blockFacts, isRight, makeHunt, readProgress, shareLine, solve, weekOf, weekStart,
} from '../lib/tools/scavenger-hunt/src/scavenger-hunt.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}
const state = { week: null, clues: [], progress: null, reader: null, head: null, facts: new Map() };

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind ? `result ${kind}` : 'result';
}
function load(week) {
  try { return readProgress(localStorage.getItem(STORE_KEY), week); } catch { return readProgress(null, week); }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state.progress)); } catch { /* private mode: nothing kept */ }
}
async function list(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error('A list this page needs did not load. Reload to try again.');
  return res.json();
}

function drawProgress() {
  const found = state.progress.solved.length;
  $('bar').style.width = `${(found / CLUES) * 100}%`;
  const badges = state.progress.badges.length;
  $('badges').textContent = badges ? `Badges earned in this browser: ${'🏅'.repeat(Math.min(badges, 12))}${badges > 12 ? ` (${badges})` : ''}` : '';
  $('share').textContent = shareLine(state.progress);
  $('end').hidden = found === 0;
  $('final').textContent = found === CLUES ? 'All ten found! This week\'s badge is yours. 🏅' : `${found} of ${CLUES} found so far.`;
  say(found === CLUES ? '' : `${found} of ${CLUES} found. New clues every Monday (UTC).`);
}

function drawClue(clue) {
  const li = document.createElement('li');
  const found = state.progress.solved.includes(clue.n);
  li.className = `hunt-clue${found ? ' is-found' : ''}`;
  li.dataset.clue = String(clue.n);
  const h = document.createElement('h3');
  h.textContent = `${found ? '✅' : '🔎'} Clue ${clue.n}`;
  const text = document.createElement('p');
  text.className = 'hunt-text';
  text.textContent = clue.text;
  const where = document.createElement('p');
  where.className = 'hunt-where';
  where.append('Where to look: ');
  if (clue.link) {
    const a = document.createElement('a');
    a.href = clue.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = clue.where;
    where.append(a);
  } else where.append(clue.where);
  li.append(h, text, where);
  const out = document.createElement('p');
  out.className = 'hunt-say';
  out.setAttribute('role', 'status');
  if (found) {
    out.className = 'hunt-say good';
    out.textContent = 'Found!';
    li.append(out);
    return li;
  }
  const form = document.createElement('div');
  form.className = 'form';
  const label = document.createElement('label');
  label.htmlFor = `answer-${clue.n}`;
  label.textContent = 'Your answer';
  const input = document.createElement('input');
  input.id = `answer-${clue.n}`;
  input.type = 'text';
  input.maxLength = 64;
  input.autocomplete = 'off';
  input.spellcheck = false;
  const go = document.createElement('button');
  go.type = 'button';
  go.textContent = 'Check';
  const check = () => answer(clue, input, go, out);
  go.addEventListener('click', check);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
  form.append(label, input, go);
  li.append(form, out);
  return li;
}

function drawClues() {
  $('clues').replaceChildren(...state.clues.map(drawClue));
  drawProgress();
}

async function factsFor(clue) {
  if (clue.kind !== 'block') return null;
  if (!state.facts.has(clue.height)) state.facts.set(clue.height, await blockFacts(state.reader, state.head.id, clue.height));
  return state.facts.get(clue.height);
}

async function answer(clue, input, go, out) {
  if (!input.value.trim()) {
    out.className = 'hunt-say bad';
    out.textContent = 'Type an answer first.';
    return;
  }
  go.disabled = true;
  out.className = 'hunt-say';
  out.textContent = clue.kind === 'block' ? 'Reading the block…' : '';
  try {
    const facts = await factsFor(clue);
    answerOf(clue, facts);
    if (!isRight(clue, input.value, facts)) {
      out.className = 'hunt-say bad';
      out.textContent = 'Not quite. Look again and try once more.';
      return;
    }
    state.progress = solve(state.progress, clue.n);
    save();
    drawClues();
    document.querySelector(`[data-clue="${clue.n + 1}"] input`)?.focus();
  } catch (e) {
    out.className = 'hunt-say bad';
    out.textContent = `The block did not load: ${plainError(e, '')} Press Check to try again.`;
  } finally {
    go.disabled = false;
  }
}

async function start() {
  state.week = weekOf(Date.now());
  state.progress = load(state.week);
  state.facts = new Map();
  $('week').textContent = `This week: from Monday ${weekStart(state.week)} (UTC)`;
  $('clues').replaceChildren();
  $('end').hidden = true;
  say('Reading the clues…');
  try {
    state.reader = createReader({ network: network.value });
    const [tokenList, known, head] = await Promise.all([
      list('../token-list/mainnet.json'), list('../known-contracts/mainnet.json'), state.reader.headInfo(),
    ]);
    state.head = head;
    const maxHeight = network.value === 'mainnet' ? SCAN_TOP : head.lastIrreversible;
    state.clues = makeHunt({ week: state.week, tokenList, known, maxHeight });
    drawClues();
  } catch (e) {
    say(`The hunt did not load: ${plainError(e, '')} Reload to try again.`, 'bad');
  }
}

network.addEventListener('change', start);
start();
