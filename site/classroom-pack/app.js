// Classroom pack: the page. It reads nothing from a node, keeps nothing and sends nothing: the lessons are fixed
// text from tools/classroom-pack/src/classroom-pack.js. Everything is shown with textContent, never as HTML.

import { BOOK_CHAPTERS, BOOK_URL, LESSONS, lessonText } from '../lib/tools/classroom-pack/src/classroom-pack.js';
import { wordById } from '../lib/tools/glossary/src/glossary.js';
import { copyButton } from '../assets/copy.js';
import { TOOLS } from '../assets/site-map.js';

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

const toolName = (id) => TOOLS.find((t) => t.id === id)?.name ?? null;
const wordName = (id) => wordById(id)?.word ?? id;

function link(href, text, external = false) {
  const a = el('a', { href, text });
  if (external) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

function lessonCard(lesson) {
  const card = el('article', { class: 'lesson', id: lesson.id, 'aria-labelledby': `${lesson.id}-title` });
  card.append(el('h2', { id: `${lesson.id}-title`, text: `Lesson ${lesson.number}: ${lesson.title}` }));
  card.append(el('p', { class: 'lesson-meta', text: `${lesson.minutes} minutes · for ages 9 and up, or adults` }));
  card.append(el('p', {}, el('strong', { text: 'Goal: ' }), lesson.goal));

  const book = el('p', {}, el('strong', { text: 'Picture book: ' }));
  lesson.book.forEach((b, i) => book.append(i ? ', ' : '', link(BOOK_URL, `"${BOOK_CHAPTERS[b]}"`, true)));
  card.append(book);

  const words = el('p', {}, el('strong', { text: 'Words of the day: ' }));
  lesson.words.forEach((w, i) => words.append(i ? ', ' : '', link(`../glossary/#${w}`, wordName(w))));
  card.append(words);

  const plan = el('ol', { class: 'lesson-steps' });
  for (const p of lesson.plan) {
    const li = el('li', {}, el('span', { class: 'lesson-min', text: `${p.minutes} min` }), ' ', el('strong', { text: p.title }), ': ', p.do);
    if (p.tool) li.append(' ', link(`../${p.tool}/${p.query ?? ''}`, `Open ${toolName(p.tool) ?? 'the tool'} →`));
    plan.append(li);
  }
  card.append(el('h3', { text: 'Plan' }), plan);

  const talk = el('ul');
  for (const q of lesson.talk) talk.append(el('li', { text: q }));
  card.append(el('h3', { text: 'Talk about it' }), talk);

  const sheet = el('ol', { class: 'lesson-sheet' });
  for (const s of lesson.sheet) sheet.append(el('li', {}, s.q, el('span', { class: 'lesson-line', 'aria-hidden': 'true' })));
  const answers = el('ol');
  for (const s of lesson.sheet) answers.append(el('li', { text: s.a }));
  card.append(el('h3', { text: 'Worksheet' }), sheet, el('details', { class: 'lesson-answers' }, el('summary', { text: 'Answers (for the teacher)' }), answers));

  const print = el('button', { type: 'button', class: 'secondary', text: `Print lesson ${lesson.number}` });
  print.addEventListener('click', () => printOnly(lesson.id));
  card.append(el('p', { class: 'actions no-print' }, print, ' ', copyButton(lessonText(lesson, { words: Object.fromEntries(lesson.words.map((w) => [w, wordName(w)])) }), 'Copy as text')));
  return card;
}

// Prints one lesson (or all): the others are hidden while the print dialog is open.
function printOnly(id) {
  for (const card of document.querySelectorAll('.lesson')) card.classList.toggle('print-skip', id !== null && card.id !== id);
  for (const d of document.querySelectorAll('.lesson-answers')) d.open = true;
  window.print();
}
window.addEventListener('afterprint', () => {
  for (const card of document.querySelectorAll('.lesson')) card.classList.remove('print-skip');
});

const box = $('lessons');
for (const lesson of LESSONS) box.append(lessonCard(lesson));
$('print-all').addEventListener('click', () => printOnly(null));

// Three tiles first; the lesson picked opens under them. Folded lessons are hidden on screen only, never on paper.
const ICONS = ['👛', '🕵️', '🎲'];
function open(id, { scroll = false } = {}) {
  for (const card of document.querySelectorAll('.lesson')) card.classList.toggle('folded', card.id !== id);
  for (const t of $('lesson-tiles').children) t.setAttribute('aria-pressed', String(t.dataset.lesson === id));
  if (scroll) document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
for (const [i, lesson] of LESSONS.entries()) {
  const tile = el('button', { type: 'button', class: 'path-tile', 'data-lesson': lesson.id, 'aria-pressed': 'false' },
    el('span', { class: 'path-icon', 'aria-hidden': 'true', text: ICONS[i] ?? '🍎' }), el('strong', { text: `${lesson.number}. ${lesson.title}` }), el('span', { text: lesson.goal }));
  tile.addEventListener('click', () => open(lesson.id, { scroll: true }));
  $('lesson-tiles').append(tile);
}
const linked = LESSONS.find((l) => l.id === location.hash.slice(1));
open(linked?.id ?? null, { scroll: Boolean(linked) });
