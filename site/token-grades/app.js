// Every token, graded: the page. READ ONLY: it reads one list from this site (grades.json) and never reads
// the chain, signs or sends anything. Everything from the list is shown as text (textContent), never as HTML.

import { LETTERS, ago, gradeCounts, holdersUnread, pickTokens, validateGrades } from '../lib/tools/token-grades/src/token-grades.js';
import { keepInAddress } from '../assets/url-state.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const PAGE = 60; // tokens shown at once; "Show more" adds the next
const WORDS = {
  A: 'Few risks found', B: 'Mostly fine', C: 'Some risks', D: 'Risky', F: 'Stay away', waiting: 'Not graded yet',
};

const $ = (id) => document.getElementById(id);
const ui = {
  wall: $('wall'), spread: $('spread'), find: $('find'), pool: $('pool-only'), sort: $('sort'),
  status: $('status'), list: $('tokens'), more: $('more'),
};
const state = { tokens: [], letters: new Set(), shown: PAGE, now: Date.now() };

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((x) => x !== null && x !== undefined));
  return node;
}

const params = new URLSearchParams(location.search);
for (const l of (params.get('grade') ?? '').split(',')) {
  if (l === 'waiting') state.letters.add(l);
  else if (LETTERS.includes(l.toUpperCase())) state.letters.add(l.toUpperCase());
}
ui.find.value = (params.get('q') ?? '').slice(0, 60);
if (params.get('pool') === '1') ui.pool.checked = true;
if (['grade', 'name', 'new'].includes(params.get('sort'))) ui.sort.value = params.get('sort');

/** The grade wall: one big tile per grade with its count; a tap shows only that grade. */
function drawWall() {
  const counts = gradeCounts(state.tokens);
  const keys = [...LETTERS, 'waiting'];
  ui.wall.replaceChildren(...keys.filter((k) => k !== 'waiting' || counts.waiting > 0).map((k) => {
    const on = state.letters.has(k);
    const tile = el('button', {
      type: 'button', class: `grade-tile grade-${k}${on ? ' on' : ''}`, 'data-grade': k, 'aria-pressed': on ? 'true' : 'false',
    }, el('span', { class: 'tile-letter', text: k === 'waiting' ? '…' : k }), el('span', { class: 'tile-count', text: counts[k].toLocaleString('en-US') }), el('span', { class: 'tile-words', text: WORDS[k] }));
    tile.addEventListener('click', () => {
      if (state.letters.has(k)) state.letters.delete(k);
      else state.letters.add(k);
      state.shown = PAGE;
      draw();
    });
    return tile;
  }));
  // The spread: one bar split by grade, so the market's shape is clear at a glance.
  const total = state.tokens.length || 1;
  ui.spread.replaceChildren(...keys.filter((k) => counts[k] > 0).map((k) => {
    const part = el('span', { class: `grade-${k}`, title: `${WORDS[k]}: ${counts[k]}` });
    part.style.flexGrow = String(counts[k] / total);
    return part;
  }));
}

function reportLink(t) {
  return `../token-report-card/?token=${encodeURIComponent(t.address)}`;
}

// The same swap link as the token report card's: KOIN to this token on A Few Pools, tagged ref=tools.
function swapLink(t) {
  const u = new URL('https://afewpools.com/');
  u.searchParams.set('from', KOIN);
  u.searchParams.set('to', t.address);
  u.searchParams.set('ref', 'tools');
  u.hash = 'trade';
  return u.href;
}

function row(t) {
  const letter = t.letter ?? '…';
  const unread = holdersUnread(t);
  const partly = t.worst?.some((w) => /^Holders: a long history/.test(w.title));
  const mark = el('span', { class: 'pill why-warn', text: partly ? 'Holders only partly checked' : 'Holders not checked' });
  mark.style.justifySelf = 'start';
  const head = el('div', { class: 'grade-head' },
    el('span', { class: `grade-badge grade-${t.letter ?? 'waiting'}`, text: letter, 'aria-label': t.letter ? `Grade ${t.letter}` : 'Not graded yet' }),
    el('div', { class: 'grade-name' },
      el('strong', { text: t.symbol || '(no symbol)' }),
      unread ? mark : null,
      el('span', { class: 'hint', text: t.name || '' }),
      el('code', { class: 'grade-address', text: t.address })));
  const reasons = (t.worst ?? []).filter((w) => !(unread && w.level === 'unknown' && /^Holders:/.test(w.title))); // the mark says it
  const why = reasons.length
    ? el('ul', { class: 'grade-why' }, ...reasons.map((w) => el('li', { class: `pill why-${w.level}`, text: w.title })))
    : el('p', { class: 'hint', text: t.letter ? (unread ? 'No other warning signs found.' : 'No warning signs found.') : 'Not graded yet' });
  const when = t.letter ? `Checked ${ago(t.checkedAt, state.now)}` : (t.failedAt ? `Could not be read ${ago(t.failedAt, state.now)}: tried again soon` : '');
  const buttons = el('div', { class: 'grade-actions' },
    el('a', { class: 'button secondary', href: reportLink(t), text: 'Full report card' }),
    t.pool && t.letter && t.letter !== 'F'
      ? el('a', { class: 'button', href: swapLink(t), target: '_blank', rel: 'noopener noreferrer', text: 'Swap on A Few Pools' })
      : null);
  return el('li', { class: 'grade-row', 'data-address': t.address }, head, why, when ? el('p', { class: 'hint grade-when', text: when }) : null, buttons);
}

function draw() {
  keepInAddress({ grade: [...state.letters].join(','), q: ui.find.value, pool: ui.pool.checked, sort: ui.sort.value === 'grade' ? '' : ui.sort.value });
  drawWall();
  const picked = pickTokens(state.tokens, { letters: state.letters, query: ui.find.value, pool: ui.pool.checked, sort: ui.sort.value });
  ui.list.replaceChildren(...picked.slice(0, state.shown).map(row));
  ui.list.hidden = picked.length === 0;
  ui.more.hidden = picked.length <= state.shown;
  const graded = state.tokens.filter((t) => t.letter).length;
  const filter = state.letters.size || ui.find.value.trim() || ui.pool.checked;
  const newest = Math.max(0, ...state.tokens.map((t) => (t.letter ? Number(t.checkedAt) || 0 : 0)));
  ui.status.textContent = picked.length === 0
    ? 'No token matches. Clear the search or tap a lit grade to see more.'
    : `${filter ? `${picked.length.toLocaleString('en-US')} of ` : ''}${state.tokens.length.toLocaleString('en-US')} tokens · ${graded === state.tokens.length ? 'all graded' : `${graded.toLocaleString('en-US')} graded so far`}${newest ? `, the newest ${ago(newest, state.now)}` : ''}.`;
  // A good grade without a look at the holders is a smaller promise: say how often that is, next to the wall.
  const top = state.tokens.filter((t) => t.letter === 'A');
  const unread = top.filter(holdersUnread).length;
  $('unread').hidden = !unread;
  const those = unread === 1 && top.length === 1 ? 'The one A token was' : unread === top.length ? `All ${unread} A tokens were` : `${unread} of the ${top.length} A tokens ${unread === 1 ? 'was' : 'were'}`;
  $('unread').textContent = `${those} graded without a full look at who holds them. Look for the yellow mark, and open the full report card before you buy.`;
  // Six empty grade tiles say nothing: until a token has a grade, the search box comes first.
  const none = !state.tokens.some((t) => t.letter);
  $('ungraded').hidden = !none;
  $('wall').hidden = $('spread').hidden = $('grade-hint').hidden = none;
  ui.status.className = 'result';
}

async function load() {
  try {
    const res = await fetch('grades.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = await res.json();
    const problems = validateGrades(file);
    if (problems.length) throw new Error('the list is damaged');
    state.tokens = file.tokens;
    state.now = Date.now();
    draw();
  } catch {
    ui.status.textContent = 'The list did not load. Reload the page to try again.';
    ui.status.className = 'result bad';
  }
}

let typing = null;
ui.find.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => { state.shown = PAGE; draw(); }, 120);
});
ui.pool.addEventListener('change', () => { state.shown = PAGE; draw(); });
ui.sort.addEventListener('change', draw);
ui.more.addEventListener('click', () => { state.shown += PAGE; draw(); });
load();
