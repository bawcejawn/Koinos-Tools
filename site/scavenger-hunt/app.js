// Chain scavenger hunt: the page. READ ONLY: it reads blocks through the starter kit's read-only client and this
// site's own token and contract lists, and never signs or sends anything. Found clues and badges are saved only in
// this browser (STORE_KEY). Everything from the chain, the lists or the person is shown as text (textContent).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import {
  CLUES, SCAN_TOP, STORE_KEY, answerOf, blockFacts, hintFor, isRight, makeHunt, readProgress, shareLine, solve, weekOf, weekStart,
} from '../lib/tools/scavenger-hunt/src/scavenger-hunt.js';
import { plainError } from '../assets/errors.js';
import { confetti, dayKey, loadResults, nextDaily, pop, shareButton, sound, soundButton } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}
const state = { open: null, week: null, clues: [], progress: null, reader: null, head: null, facts: new Map(), misses: new Map() };
const KIND = { block: '🧱 Block', token: '🪙 Token', contract: '📦 Contract', knowledge: '💡 Koinos word' };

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
  const share = shareButton(() => $('share').textContent);
  const daily = nextDaily(loadResults(), dayKey(Date.now()), null);
  const more = document.createElement('a');
  more.className = 'button secondary';
  if (daily) { more.href = `../${daily.id}/`; more.textContent = `A quick daily game: ${daily.icon} ${daily.name} →`; }
  $('after').replaceChildren(...[share, daily ? more : null].filter(Boolean));
  $('end').hidden = found === 0;
  $('final').textContent = found === CLUES ? 'All ten found! This week\'s badge is yours. 🏅' : `${found} of ${CLUES} found so far.`;
  say(found === CLUES ? '' : `${found} of ${CLUES} found. New clues every Monday (UTC).`);
}

function drawClue(clue) {
  const li = document.createElement('li');
  const found = state.progress.solved.includes(clue.n);
  li.className = `hunt-clue${found ? ' is-found' : ''}`;
  li.dataset.clue = String(clue.n);
  li.classList.toggle('is-shut', state.open !== clue.n);
  const h = document.createElement('h3');
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.className = 'hunt-open';
  opener.setAttribute('aria-expanded', String(state.open === clue.n));
  opener.textContent = `${found ? '✅' : '🔎'} Clue ${clue.n}`;
  opener.addEventListener('click', () => openClue(state.open === clue.n ? null : clue.n));
  const kind = document.createElement('small');
  kind.className = 'hunt-kind';
  kind.textContent = KIND[clue.kind] ?? '';
  opener.append(' ', kind);
  h.append(opener);
  const text = document.createElement('p');
  text.className = 'hunt-text';
  text.textContent = clue.text;
  const where = document.createElement('p');
  where.className = 'hunt-where';
  if (clue.link) {
    const a = document.createElement('a');
    a.className = 'button secondary';
    a.href = clue.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = `👀 Look here: ${clue.where} ↗`;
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
  go.className = 'hunt-check';
  go.textContent = 'Check';
  const check = () => answer(clue, input, go, out);
  go.addEventListener('click', check);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
  form.append(label, input, go);
  if (clue.kind === 'block') li.append(blockLook(clue));
  li.append(form, out);
  return li;
}

// One clue open at a time: ten open forms look like homework.
function openClue(n) {
  state.open = n;
  for (const li of $('clues').children) {
    const on = li.dataset.clue === String(n);
    li.classList.toggle('is-shut', !on);
    li.querySelector('.hunt-open').setAttribute('aria-expanded', String(on));
  }
}

// "Show the block": the block's own card, read from the chain, so the answer is one careful look away.
function blockLook(clue) {
  const box = document.createElement('div');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'secondary hunt-look';
  b.textContent = `Show block ${clue.height.toLocaleString('en-US')}`;
  b.addEventListener('click', async () => {
    b.disabled = true;
    b.textContent = 'Reading the block…';
    try {
      const f = await factsFor(clue);
      const dl = document.createElement('dl');
      dl.className = 'hunt-block';
      for (const [k, v] of [['Block', f.height.toLocaleString('en-US')], ['Made on (UTC)', f.day], ['Made by', f.signer], ['Transactions', f.txs], ['Block id', f.id]]) {
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = String(v);
        dl.append(dt, dd);
      }
      box.replaceChildren(dl);
      box.parentElement?.querySelector('input')?.focus({ preventScroll: true });
    } catch (e) {
      b.disabled = false;
      b.textContent = 'Show the block again';
      const p = document.createElement('p');
      p.className = 'hunt-say bad';
      p.textContent = `The block did not load: ${plainError(e, '')}`;
      box.replaceChildren(b, p);
    }
  });
  box.append(b);
  return box;
}

// The next clue not found yet, after clue `from` and going round. Null when all ten are found.
function nextOpen(from = 0) {
  const left = state.clues.map((c) => c.n).filter((n) => !state.progress.solved.includes(n));
  return left.find((n) => n > from) ?? left[0] ?? null;
}

function drawClues() {
  $('clues').replaceChildren(...state.clues.map(drawClue));
  drawProgress();
}

async function factsFor(clue) {
  if (clue.kind !== 'block') return null;
  state.head ??= await state.reader.headInfo();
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
      const misses = (state.misses.get(clue.n) ?? 0) + 1;
      state.misses.set(clue.n, misses);
      out.textContent = `Not quite. ${hintFor(clue, facts, misses) || 'Look again and try once more.'}`;
      pop(input, 'is-shake');
      sound('wrong');
      return;
    }
    state.progress = solve(state.progress, clue.n);
    save();
    state.open = nextOpen(clue.n);
    drawClues();
    pop(document.querySelector(`[data-clue="${clue.n}"]`), 'is-pop');
    if (state.progress.solved.length === CLUES) { confetti(120); sound('win'); $('end').scrollIntoView({ block: 'center' }); } else sound('right');
    // on to the next clue still open
    document.querySelector(`[data-clue="${state.open}"] input`)?.focus();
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
  state.misses = new Map();
  $('week').textContent = `This week: from Monday ${weekStart(state.week)} (UTC)`;
  $('clues').replaceChildren();
  $('end').hidden = true;
  $('retry').hidden = true;
  say('Reading the clues…');
  try {
    state.reader = createReader({ network: network.value });
    // On mainnet the clues need no node, so the hunt opens at once; the first block clue reads the chain's head.
    state.head = network.value === 'mainnet' ? null : await state.reader.headInfo();
    const [tokenList, known] = await Promise.all([list('../token-list/mainnet.json'), list('../known-contracts/mainnet.json')]);
    const maxHeight = network.value === 'mainnet' ? SCAN_TOP : state.head.lastIrreversible;
    state.clues = makeHunt({ week: state.week, tokenList, known, maxHeight });
    state.open = nextOpen();
    drawClues();
  } catch (e) {
    say(`The hunt did not load: ${plainError(e, '')}`, 'bad');
    $('retry').hidden = false;
  }
}

$('hunt').prepend(soundButton());
$('retry').addEventListener('click', start);
network.addEventListener('change', start);
start();
