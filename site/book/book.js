// The picture book: one page at a time, with Back and Next, a chapter list, quizzes that give
// stars, toys to play with and "Try it" buttons to the real tools. The story is in chapters.js.
import { CHAPTERS, SUBTITLE, TITLE } from './chapters.js';
import { describeScene, drawScene } from './art.js';
import { TOYS } from './toys.js';

const STORE = 'koinos-tools.book.v1';
const PAGE_ID = /^[a-z0-9-]+$/;

const root = document.getElementById('book');
const contents = document.getElementById('contents-list');
let registry = new Map();
let pages = [];
let current = 0;
let stars = loadStars();

function make(tag, className, textValue) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textValue !== undefined) node.textContent = textValue;
  return node;
}

function loadStars() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return new Set(Array.isArray(saved.stars) ? saved.stars.filter((s) => typeof s === 'string') : []);
  } catch {
    return new Set();
  }
}
function saveStars() {
  try { localStorage.setItem(STORE, JSON.stringify({ stars: [...stars] })); } catch { /* private mode: stars last until the page closes */ }
}
const quizCount = () => pages.filter((p) => p.quiz).length;

// Every page of the book, in order: the cover, the story, what is coming, the end.
function buildPages() {
  const list = [{ id: 'start', kind: 'cover', chapter: null }];
  CHAPTERS.forEach((chapter, c) => {
    for (const page of chapter.pages) list.push({ ...page, kind: 'story', chapter, chapterNumber: c + 1 });
  });
  list.push({ id: 'coming-soon', kind: 'soon', chapter: null });
  list.push({ id: 'the-end', kind: 'end', chapter: null });
  return list;
}

function toolLink(id) {
  const tool = registry.get(id);
  if (!tool || tool.status !== 'live' || typeof tool.page !== 'string' || !PAGE_ID.test(tool.page)) return null;
  const a = make('a', 'try');
  a.href = `../${tool.page}/`;
  a.append(make('span', 'try-icon', tool.icon ?? '🔧'), make('span', 'try-name', tool.name), make('span', 'try-go', 'Try it →'));
  return a;
}

function quizBox(page) {
  const box = make('div', 'quiz');
  box.append(make('p', 'quiz-q', `❓ ${page.quiz.q}`));
  const row = make('div', 'quiz-options');
  const said = make('p', 'quiz-say');
  said.setAttribute('aria-live', 'polite');
  page.quiz.options.forEach((option, i) => {
    const b = make('button', 'quiz-btn', option);
    b.type = 'button';
    b.addEventListener('click', () => {
      for (const other of row.querySelectorAll('button')) other.classList.remove('right', 'wrong');
      if (i === page.quiz.answer) {
        b.classList.add('right');
        const first = !stars.has(page.id);
        stars.add(page.id);
        saveStars();
        showStars();
        said.className = 'quiz-say good';
        said.textContent = `${first ? '⭐ You got a star! ' : '✓ Right! '}${page.quiz.why}`;
      } else {
        b.classList.add('wrong');
        said.className = 'quiz-say oops';
        said.textContent = 'Not quite. Try again!';
      }
    });
    row.append(b);
  });
  box.append(row, said);
  return box;
}

function showStars() {
  document.getElementById('stars').textContent = `⭐ ${stars.size} of ${quizCount()}`;
}

function speakable(page) {
  if (page.kind === 'story') return [page.text, page.quiz?.q].filter(Boolean).join(' ');
  return root.querySelector('.words')?.innerText ?? '';
}

function coverWords(words) {
  words.append(make('h2', 'page-title', TITLE), make('p', 'story', SUBTITLE),
    make('p', 'story small', 'Tap Next, swipe the picture, or use the arrow keys. Answer the questions to earn stars!'));
  const start = make('button', 'big-btn', 'Start reading ▶');
  start.type = 'button';
  start.addEventListener('click', () => go(1));
  words.append(start);
}

function soonWords(words) {
  words.append(make('h2', 'page-title', '🔮 Coming soon'));
  const next = [...registry.values()].filter((t) => t.status !== 'live');
  words.append(make('p', 'story', 'Sam\'s story is not finished! New tools are being built, and each one gets its own page in this book.'));
  if (next.length > 0) {
    const ul = make('ul', 'soon-list');
    for (const t of next) {
      const li = make('li');
      li.append(make('span', 'try-icon', t.icon ?? '🔧'), make('strong', null, t.name), make('span', 'soon-tag', t.tagline ?? ''));
      ul.append(li);
    }
    words.append(ul);
  }
  const more = make('a', 'try');
  more.href = '../roadmap/';
  more.append(make('span', 'try-icon', '🗺️'), make('span', 'try-name', 'What comes next'), make('span', 'try-go', 'Roadmap →'));
  words.append(more);
}

function endWords(words) {
  words.append(make('h2', 'page-title', '🌟 The end, for now!'));
  const total = quizCount();
  words.append(make('p', 'story', stars.size === total
    ? `You got all ${total} stars! You know how to use a blockchain every day, just like Sam.`
    : `You got ${stars.size} of ${total} stars. Go back and try the questions to get them all!`));
  const row = make('div', 'end-row');
  const again = make('button', 'big-btn', '↺ Read again');
  again.type = 'button';
  again.addEventListener('click', () => go(0));
  const all = make('a', 'big-btn secondary', 'See all tools');
  all.href = '../';
  row.append(again, all);
  words.append(row);
}

function render() {
  const page = pages[current];
  window.speechSynthesis?.cancel();
  const spread = make('article', `spread kind-${page.kind}`);
  const art = make('div', 'art');
  art.setAttribute('role', 'img');
  const scene = page.scene ?? {
    cover: { bg: 'bakery', cast: ['sam:wave:happy', 'jo:cheer', 'mia:wave'], props: ['buns', 'coins'] },
    soon: { bg: 'chain', cast: ['jo:point:wow'], props: ['rocket', 'blocks'] },
    end: { bg: 'night', cast: ['sam:cheer:happy'], props: ['check'], say: 'Good night!' },
  }[page.kind];
  const icon = page.tools?.length ? registry.get(page.tools[0])?.icon : page.chapter?.emoji;
  art.setAttribute('aria-label', `Picture: ${describeScene(scene)}`);
  art.append(drawScene(scene, icon ?? '📖'));
  art.addEventListener('click', () => {
    art.classList.remove('hop');
    void art.offsetWidth; // restart the hop
    art.classList.add('hop');
  });

  const words = make('div', 'words');
  if (page.kind === 'story') {
    words.append(make('p', 'chapter-label', `${page.chapter.emoji} Chapter ${page.chapterNumber} · ${page.chapter.title}`));
    words.append(make('p', 'story', page.text));
    if (page.toy && TOYS[page.toy]) {
      const toy = make('div', 'toy');
      TOYS[page.toy](toy);
      words.append(toy);
    }
    if (page.quiz) words.append(quizBox(page));
    const links = (page.tools ?? []).map(toolLink).filter(Boolean);
    if (links.length) {
      const box = make('div', 'try-box');
      box.append(...links);
      words.append(box);
    }
  } else if (page.kind === 'cover') coverWords(words);
  else if (page.kind === 'soon') soonWords(words);
  else endWords(words);

  spread.append(art, words);
  root.replaceChildren(spread);

  document.getElementById('page-count').textContent = `Page ${current + 1} of ${pages.length}`;
  const bar = document.getElementById('page-bar');
  bar.max = pages.length - 1;
  bar.value = current;
  document.getElementById('prev').disabled = current === 0;
  document.getElementById('next').disabled = current === pages.length - 1;
  for (const b of contents.querySelectorAll('button')) b.toggleAttribute('aria-current', Number(b.dataset.page) <= current && Number(b.dataset.last) >= current);
  const hash = `#${page.id}`;
  if (location.hash !== hash) history.replaceState(null, '', current === 0 ? location.pathname + location.search : hash);
}

function go(index) {
  current = Math.max(0, Math.min(pages.length - 1, index));
  render();
  const top = document.getElementById('book-top');
  if (top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
}

function buildContents() {
  let index = 1;
  CHAPTERS.forEach((chapter, c) => {
    const li = make('li');
    const b = make('button', 'chip', `${chapter.emoji} ${c + 1}. ${chapter.title}`);
    b.type = 'button';
    b.dataset.page = String(index);
    b.dataset.last = String(index + chapter.pages.length - 1);
    const target = index;
    b.addEventListener('click', () => { go(target); document.getElementById('contents').open = false; });
    li.append(b);
    contents.append(li);
    index += chapter.pages.length;
  });
}

function fromHash() {
  let id = '';
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* a broken link starts at the cover */ }
  const found = pages.findIndex((p) => p.id === id);
  return found === -1 ? 0 : found;
}

async function start() {
  pages = buildPages();
  try {
    const response = await fetch('../tools.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    registry = new Map((data.tools ?? []).map((t) => [t.id, t]));
  } catch {
    registry = new Map(); // the story still works; only the Try it buttons are missing
  }
  buildContents();
  document.getElementById('prev').addEventListener('click', () => go(current - 1));
  document.getElementById('next').addEventListener('click', () => go(current + 1));
  document.addEventListener('keydown', (event) => {
    if (event.target.closest?.('input, textarea, select') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') go(current + 1);
    if (event.key === 'ArrowLeft') go(current - 1);
  });
  let downX = null;
  root.addEventListener('pointerdown', (event) => { if (event.target.closest('.art')) downX = event.clientX; });
  root.addEventListener('pointerup', (event) => {
    if (downX === null) return;
    const dx = event.clientX - downX;
    downX = null;
    if (Math.abs(dx) > 60) go(current + (dx < 0 ? 1 : -1));
  });
  window.addEventListener('hashchange', () => { const i = fromHash(); if (i !== current) go(i); });

  const read = document.getElementById('read-aloud');
  if ('speechSynthesis' in window) {
    read.hidden = false;
    read.addEventListener('click', () => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(speakable(pages[current]));
      u.rate = 0.9;
      speechSynthesis.speak(u);
    });
  }
  showStars();
  go(fromHash());
}

start();
