// The picture book you play: one page at a time, with Back and Next, a chapter list, quizzes that
// give stars, toys, and "Your turn" steps done right here in the book (actions.js) with a guest
// wallet (guest-wallet.js) on the practice chain (ledger.js). The story is in chapters.js.
import { CHAPTERS, SUBTITLE, TITLE } from './chapters.js';
import { describeScene, drawScene } from './art.js';
import { TOYS } from './toys.js';
import { chapterStatus, nextMove } from './logic.js';
import { ACTIONS, bonusBox, eggBox, outLink, setContext } from './actions.js';
import * as Ledger from './ledger.js';
import { loadGuest, saveGuest, warning } from './guest-wallet.js';
import { connectKoinos } from '../assets/wallet.js';
import { TOOLS_BASE } from './where.js';
import { coins as realCoins, realBalances } from './real.js';
import { shuffledOptions } from './quiz-order.js';

const STORE = 'koinos-tools.book.v1';
const PRACTICE = 'koinos-tools.book.practice.v1';
const PAGE_ID = /^[a-z0-9-]+$/;
const MOVES = ['hop', 'spin', 'wiggle', 'grow', 'flip', 'dance'];

const root = document.getElementById('book');
const contents = document.getElementById('contents-list');
let registry = new Map();
let pages = [];
let current = 0;
const progress = loadProgress();
let wallet = null;
let ledger = null;
let flashMessage = null;
let lockNote = null;
let lastMove = null;

function make(tag, className, textValue) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textValue !== undefined) node.textContent = textValue;
  return node;
}
const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function storage() {
  try { return window.localStorage; } catch { return null; }
}
function loadProgress() {
  try {
    const saved = JSON.parse(storage()?.getItem(STORE) ?? '{}');
    const list = (x) => new Set(Array.isArray(x) ? x.filter((s) => typeof s === 'string' && PAGE_ID.test(s)) : []);
    const last = typeof saved.last === 'string' && PAGE_ID.test(saved.last) ? saved.last : null;
    return { stars: list(saved.stars), skipped: list(saved.skipped), opened: list(saved.opened), last };
  } catch {
    return { stars: new Set(), skipped: new Set(), opened: new Set(), last: null };
  }
}
function saveProgress() {
  try { storage()?.setItem(STORE, JSON.stringify({ stars: [...progress.stars], skipped: [...progress.skipped], opened: [...progress.opened], last: progress.last })); } catch { /* private mode */ }
}
const quizCount = () => pages.filter((p) => p.quiz).length;
// Stars count only for quizzes in this edition of the book (an older edition had other quizzes).
const starCount = () => pages.filter((p) => p.quiz && progress.stars.has(p.id)).length;

// ---- wallet and practice chain ----
function loadWallet() {
  wallet = loadGuest(storage(), window.Signer);
  ledger = null;
  if (wallet) {
    ledger = Ledger.load(storage()?.getItem(PRACTICE) ?? '', wallet.address) ?? Ledger.newLedger(wallet.address);
    try { Ledger.portfolio(ledger); } catch { ledger = Ledger.newLedger(wallet.address); } // damaged: start the practice over
  }
}
function saveLedger() {
  if (!ledger) return;
  try { storage()?.setItem(PRACTICE, Ledger.save(ledger)); } catch { /* private mode */ }
}

const ctx = {
  wallet: () => wallet,
  L: () => ledger,
  short,
  get Signer() { return window.Signer; },
  setWallet(w) {
    const fresh = !wallet || wallet.address !== w.address;
    wallet = w;
    saveGuest(storage(), w);
    if (fresh) {
      ledger = Ledger.newLedger(w.address);
      saveLedger();
      realBal = null;
    }
    drawWalletBar();
    if (fresh) refreshReal();
  },
  commit(cheer = false) {
    syncChapters();
    saveLedger();
    drawWalletBar();
    updateNext();
    buildContents();
    if (cheer) celebrate();
  },
  flash(message) { flashMessage = message; },
  rerender() { render(false); },
  celebrate,
  goTo(id) {
    const i = pages.findIndex((p) => p.id === id);
    if (i !== -1) go(i);
  },
  connectKondor: connectKoinos,
  refreshReal: () => refreshReal(),
};

// The wallet's REAL coins on Koinos (read from the node, never signed): shown next to the practice coins.
let realBal = null;
let realFor = null;
async function refreshReal() {
  if (!wallet || !globalThis.Contract) return;
  const account = wallet.address;
  try {
    const got = await realBalances({ koilib: globalThis, account });
    if (got && wallet?.address === account) {
      realBal = got;
      realFor = account;
      drawWalletBar();
    }
  } catch { /* the node is busy: keep the last numbers */ }
}

function drawWalletBar() {
  const bar = document.getElementById('wallet-strip');
  bar.replaceChildren();
  const warn = warning(wallet);
  if (!wallet) {
    bar.append(make('span', 'ws-badge', '🧪 Story steps are practice'), make('span', 'ws-none', '👛 No wallet yet: you make one in chapter 1.'));
    bar.dataset.state = 'none';
    return;
  }
  bar.dataset.state = wallet.kondor ? 'safe' : 'guest';
  const who = make('span', 'ws-who');
  who.append(make('strong', null, ledger?.name ?? 'Your wallet'), ' ', make('code', null, short(wallet.address)));
  who.title = wallet.address;
  const copy = make('button', 'ws-copy', '📋');
  copy.type = 'button';
  copy.title = 'Copy my address';
  copy.setAttribute('aria-label', 'Copy my address');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(wallet.address);
      copy.textContent = '✓ Copied';
    } catch {
      copy.textContent = 'Copy did not work';
    }
    setTimeout(() => { copy.textContent = '📋'; }, 1500);
  });
  who.append(' ', copy);
  const coins = make('span', 'ws-coins');
  for (const row of Ledger.portfolio(ledger)) {
    if (row.fake) continue;
    // Practice coins say so, so they are never mixed up with the real BUN and FLOUR on Koinos.
    const coin = make('span', 'ws-coin practice', `practice ${row.token} ${Ledger.fmt(row.amount)}`);
    coin.title = `Practice ${row.token}: pretend coins that live only in this browser`;
    coins.append(coin);
  }
  const lp = Ledger.balanceOf(ledger, ledger.me, 'LP:BUN/FLOUR');
  if (lp > 0n) coins.append(make('span', 'ws-coin lp', '🏊 BUN/FLOUR pool share'));
  if (ledger.own) {
    const locked = Ledger.lockedOf(ledger, ledger.own);
    if (locked > 0n) coins.append(make('span', 'ws-coin locked', `🔒 ${ledger.own} ${Ledger.fmt(locked)} locked`));
  }
  if (!coins.childElementCount) coins.append(make('span', 'ws-coin empty', 'no coins yet'));
  // Real BUN and FLOUR on Koinos (what "Get the real …" buttons claimed), read from the chain.
  const real = make('span', 'ws-coins ws-real');
  if (realBal && realFor === wallet.address) {
    real.append(make('span', 'ws-label', '⛓️ Real on Koinos (demo coins):'));
    for (const [symbol, amount] of Object.entries(realBal)) {
      const coin = make('span', 'ws-coin real', `${symbol} ${realCoins(amount)}`);
      coin.title = `Real ${symbol} in this wallet on Koinos mainnet: an educational demo coin with no promised value`;
      real.append(coin);
    }
  }
  bar.append(make('span', 'ws-badge', '🧪 Story steps are practice'), who, coins);
  if (real.childElementCount) bar.append(real);
  if (warn) {
    const w = make('p', 'ws-warn', `⚠️ ${warn}`);
    w.setAttribute('role', 'status');
    const fix = make('button', 'ws-fix', wallet.backedUp ? 'Connect Kondor' : 'Back up now');
    fix.type = 'button';
    fix.addEventListener('click', () => ctx.goTo(wallet.backedUp ? 'kondor' : 'backup'));
    w.append(' ', fix);
    bar.append(w);
  }
}

// ---- little celebrations and moves ----
function celebrate() {
  const art = root.querySelector('.art');
  if (!art) return;
  art.querySelectorAll('.confetti').forEach((c) => c.remove());
  const burst = make('div', 'confetti');
  burst.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 14; i++) burst.append(make('span', `bit b${i % 7}`, ['⭐', '🪙', '✨', '🎉'][i % 4]));
  art.append(burst);
  playMove('dance');
  setTimeout(() => burst.remove(), 1600);
}
function playMove(name) {
  const art = root.querySelector('.art');
  if (!art) return;
  for (const m of MOVES) art.classList.remove(`move-${m}`);
  void art.offsetWidth; // restart the move
  art.classList.add(`move-${name}`);
}

// ---- the story opens one chapter at a time (logic.js chapterStatus) ----
// A chapter stays open once it has opened, so a page added later to an earlier chapter never locks the reader out.
function chapterState() {
  const list = chapterStatus(CHAPTERS, stepDone, progress.opened);
  const fresh = list.filter((s) => s.open && !progress.opened.has(s.id));
  if (fresh.length) {
    for (const s of fresh) progress.opened.add(s.id);
    saveProgress();
  }
  return list;
}
function pageOpen(index) {
  const page = pages[index];
  if (page?.kind !== 'story') return true;
  return chapterState().find((s) => s.id === page.chapter.id)?.open ?? false;
}
// Where to go when a page is still closed: the first step not done yet.
function firstOpenStep() {
  const i = pages.findIndex((p) => p.kind === 'story' && p.action && !stepDone(p));
  return i === -1 ? 1 : i;
}
// A finished chapter opens its bonus airdrop on the practice chain (once; claimed with bonusBox).
function syncChapters() {
  if (!ledger) return false;
  let changed = false;
  for (const s of chapterState()) {
    if (s.complete && Object.hasOwn(Ledger.CHAPTER_BONUS, s.id) && !ledger.chapters?.[s.id]) {
      Ledger.finishChapter(ledger, s.id);
      flashMessage ??= `🎉 Chapter done! A bonus is waiting: ${Ledger.CHAPTER_BONUS[s.id].title}.`;
      changed = true;
    }
  }
  return changed;
}
const bonusWaiting = (chapterId) => Boolean(ledger?.chapters?.[chapterId] && !ledger.claims[`bonus-${chapterId}`]);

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
  const a = make('a', 'real-tool');
  a.href = `${TOOLS_BASE}${tool.page}/`;
  a.target = '_blank';
  a.rel = 'noopener';
  a.append(make('span', 'try-icon', tool.icon ?? '🔧'), make('span', null, tool.name));
  return a;
}

function quizBox(page) {
  const box = make('div', 'quiz');
  box.append(make('p', 'quiz-q', `❓ ${page.quiz.q}`));
  const row = make('div', 'quiz-options');
  const said = make('p', 'quiz-say');
  said.setAttribute('aria-live', 'polite');
  for (const option of shuffledOptions(page.quiz.options, page.quiz.answer)) {
    const b = make('button', 'quiz-btn', option.text);
    b.type = 'button';
    b.addEventListener('click', () => {
      for (const other of row.querySelectorAll('button')) other.classList.remove('right', 'wrong');
      if (option.correct) {
        b.classList.add('right');
        const first = !progress.stars.has(page.id);
        progress.stars.add(page.id);
        saveProgress();
        showStars();
        said.className = 'quiz-say good';
        said.textContent = `${first ? '⭐ You got a star! ' : '✓ Right! '}${page.quiz.why}`;
        if (first) celebrate();
      } else {
        b.classList.add('wrong');
        said.className = 'quiz-say oops';
        said.textContent = `Not quite. Hint: ${page.quiz.why} Try again!`;
        playMove('wiggle');
      }
    });
    row.append(b);
  }
  box.append(row, said);
  return box;
}

function showStars() {
  document.getElementById('stars').textContent = `⭐ ${starCount()} of ${quizCount()}`;
}

// Is this page's "Your turn" step done (or skipped)? Next waits for it.
function stepDone(page) {
  if (!page?.action) return true;
  if (progress.skipped.has(page.id)) return true;
  try { return Boolean(ACTIONS[page.action].done(ctx)); } catch { return false; }
}

function actionBox(page) {
  const action = ACTIONS[page.action];
  const box = make('section', 'action');
  box.setAttribute('aria-label', 'Your turn');
  const title = make('p', 'action-title', `👉 Your turn: ${action.title} `);
  title.append(make('span', 'kind-tag practice', '🧪 PRACTICE'));
  box.append(title);
  if (flashMessage) {
    // A warning is never shown in green (Carl, 2026-12-08): light red for anything bad.
    const bad = /^(⚠️|❌|🚫)/u.test(flashMessage);
    box.append(make('p', `act-say ${bad ? 'oops' : 'good'} flash`, flashMessage));
    flashMessage = null;
  }
  const body = make('div', 'action-body');
  setContext(ctx);
  action.render(body, ctx);
  box.append(body);
  if (action.after && stepDone(page) && !progress.skipped.has(page.id)) box.append(make('p', 'act-next', `👉 What now? ${action.after}`));
  // Every step can be skipped (Carl, 2026-12-08: readers must never get stuck on something they aren't ready for).
  // A skipped step still counts as open in the Chapters list and the end page, and can be done later.
  if (!stepDone(page)) {
    const skip = make('button', 'act-skip', 'Skip for now');
    skip.type = 'button';
    skip.addEventListener('click', () => { progress.skipped.add(page.id); saveProgress(); render(false); });
    box.append(skip);
  }
  return box;
}

function speakable(page) {
  if (page.kind === 'story') return [page.text, page.quiz?.q].filter(Boolean).join(' ');
  return root.querySelector('.words')?.innerText ?? '';
}

function coverWords(words) {
  words.append(make('h2', 'page-title', TITLE), make('p', 'story', SUBTITLE),
    make('p', 'story small', 'Tap Next, swipe the picture, or use the arrow keys. Tap Sam to see a new move! Answer questions to collect stars.'));
  const start = make('button', 'big-btn', 'Start reading ▶');
  start.type = 'button';
  start.addEventListener('click', () => go(1));
  words.append(start);
  const last = pages.findIndex((p) => p.id === progress.last);
  if (wallet && last > 1) {
    const resume = make('button', 'big-btn secondary', `Continue on page ${last + 1} ▶`);
    resume.type = 'button';
    resume.addEventListener('click', () => go(last));
    words.append(resume);
  }
}

const SOON_PER_GROUP = 3;
const SOON_GROUP = Object.freeze({
  wallet: '👛 Wallet', trading: '📈 Trade', create: '🛠️ Make your own', network: '🌐 Network', developer: '💻 Developers', play: '🎮 Games',
});

function soonWords(words) {
  words.append(make('h2', 'page-title', '🔮 Coming soon'));
  const next = [...registry.values()].filter((t) => t.status === 'planned' || t.status === 'building');
  words.append(make('p', 'story', 'Sam\'s story is not finished! New tools are being built. The ones for everyday use will join the story.'));
  if (next.length > 0) {
    // A few short cards, one per group, instead of a long wall of every planned tool.
    const groups = new Map();
    for (const t of next) {
      const key = t.category ?? 'more';
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    const ul = make('ul', 'soon-list soon-cards');
    for (const [key, tools] of groups) {
      const li = make('li');
      const shown = tools.slice(0, SOON_PER_GROUP).map((t) => `${t.icon ?? '🔧'} ${t.name}`).join(' · ');
      const rest = tools.length - SOON_PER_GROUP;
      li.append(make('strong', null, `${SOON_GROUP[key] ?? 'More tools'} (${tools.length})`),
        make('span', 'soon-tag', rest > 0 ? `${shown}, and ${rest} more` : shown));
      ul.append(li);
    }
    words.append(ul);
  }
  const more = make('a', 'real-tool');
  more.href = `${TOOLS_BASE}roadmap/`;
  more.target = '_blank';
  more.rel = 'noopener';
  more.append(make('span', 'try-icon', '🗺️'), make('span', null, 'What comes next: the roadmap'));
  words.append(more);
}

function endWords(words) {
  words.append(make('h2', 'page-title', '🌟 The end, for now!'));
  const total = quizCount();
  const steps = pages.filter((p) => p.action);
  const doneSteps = steps.filter((p) => stepDone(p) && !progress.skipped.has(p.id)).length;
  words.append(make('p', 'story', `You did ${doneSteps} of ${steps.length} steps and got ${starCount()} of ${total} stars.`));
  words.append(make('p', 'story small', 'Everything here was practice. When the book\'s coins go live on Koinos, the same steps will be real, and the book will pay your Mana.'));
  const row = make('div', 'end-row');
  const again = make('button', 'big-btn', '↺ Read again');
  again.type = 'button';
  again.addEventListener('click', () => go(0));
  const all = make('a', 'big-btn secondary', 'See all tools');
  all.href = TOOLS_BASE;
  all.target = '_blank';
  all.rel = 'noopener';
  row.append(again, all);
  words.append(row);
}

function render(scrollTop = true) {
  if (syncChapters()) saveLedger();
  const page = pages[current];
  window.speechSynthesis?.cancel();
  const spread = make('article', `spread kind-${page.kind}`);
  const art = make('div', 'art');
  art.setAttribute('role', 'button');
  art.setAttribute('tabindex', '0');
  const scene = page.scene ?? {
    cover: { bg: 'bakery', cast: ['sam:wave:happy', 'jo:cheer', 'mia:wave'], props: ['buns', 'coins'] },
    soon: { bg: 'chain', cast: ['jo:point:wow'], props: ['rocket', 'blocks'] },
    end: { bg: 'night', cast: ['sam:cheer:happy'], props: ['check'], say: 'Good night!' },
  }[page.kind];
  const icon = page.tools?.length ? registry.get(page.tools[0])?.icon : page.chapter?.emoji;
  art.setAttribute('aria-label', `Picture: ${describeScene(scene)} Press to make them move.`);
  art.append(drawScene(scene, icon ?? '📖'));
  const move = () => { lastMove = nextMove(MOVES, lastMove); playMove(lastMove); };
  art.addEventListener('click', move);
  art.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); move(); } });

  const words = make('div', 'words');
  if (page.kind === 'story') {
    if (lockNote) {
      words.append(make('p', 'act-say oops lock-note', lockNote));
      lockNote = null;
    }
    words.append(make('p', 'chapter-label', `${page.chapter.emoji} ${page.chapter.extra ? 'Extra chapter' : `Chapter ${page.chapterNumber}`} · ${page.chapter.title}`));
    words.append(make('p', 'story', page.text));
    if (page.action) words.append(actionBox(page));
    if (page.toy && TOYS[page.toy]) {
      const toy = make('div', 'toy');
      TOYS[page.toy](toy);
      words.append(toy);
    }
    if (page.quiz) words.append(quizBox(page));
    const lastOfChapter = page.chapter.pages.at(-1).id === page.id;
    if (lastOfChapter && Object.hasOwn(Ledger.CHAPTER_BONUS, page.chapter.id) && ledger?.chapters?.[page.chapter.id]) {
      setContext(ctx);
      words.append(bonusBox(page.chapter.id, ctx));
    }
    const links = (page.tools ?? []).map(toolLink).filter(Boolean);
    if (links.length) {
      const box = make('p', 'real-tools');
      box.append(make('span', 'real-label', 'The real tool: '), ...links);
      words.append(box);
    }
    if (page.also?.length) {
      const box = make('p', 'real-tools also');
      box.append(make('span', 'real-label', 'Also try: '));
      for (const link of page.also) box.append(outLink(link.href, link.label));
      words.append(box);
    }
  } else if (page.kind === 'cover') coverWords(words);
  else if (page.kind === 'soon') soonWords(words);
  else endWords(words);
  // A hidden airdrop link from the Koinos Tools site (?egg=<code>): its box sits on top of the page it opens.
  if (egg && current === egg.page) {
    setContext(ctx);
    const box = eggBox(egg.code, ctx);
    if (box) words.prepend(box);
  }

  spread.append(art, words);
  root.replaceChildren(spread);

  document.getElementById('page-count').textContent = `Page ${current + 1} of ${pages.length}`;
  const bar = document.getElementById('page-bar');
  bar.max = pages.length - 1;
  bar.value = current;
  document.getElementById('prev').disabled = current === 0;
  updateNext();
  buildContents();
  if (page.kind === 'story' && progress.last !== page.id) {
    progress.last = page.id;
    saveProgress();
  }
  const hash = `#${page.id}`;
  if (location.hash !== hash) history.replaceState(null, '', current === 0 ? location.pathname + location.search : hash);
  if (scrollTop) {
    const top = document.getElementById('book-top');
    if (top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
  }
}

// Next waits for this page's step; a step done without a redraw opens it too.
function updateNext() {
  const waiting = !stepDone(pages[current]);
  document.getElementById('next').disabled = current === pages.length - 1 || waiting;
  document.getElementById('next-hint').textContent = waiting ? 'Do the step above to go on.' : '';
}

function go(index) {
  let target = Math.max(0, Math.min(pages.length - 1, index));
  if (!pageOpen(target)) {
    const chapter = pages[target].chapter;
    lockNote = chapter.extra
      ? `🔒 "${chapter.title}" opens when you finish the story. Keep going!`
      : `🔒 "${chapter.title}" opens when you finish the chapters before it. Here is your next step.`;
    target = firstOpenStep();
  }
  current = target;
  render();
}
function goNext() {
  if (!stepDone(pages[current])) return;
  go(current + 1);
}

// The table of contents: every chapter with its steps done, open or locked, and any bonus waiting.
function buildContents() {
  contents.replaceChildren();
  const state = chapterState();
  const story = state.filter((x) => !x.extra);
  const stepsAll = story.reduce((n, x) => n + x.steps, 0);
  const stepsDone = story.reduce((n, x) => n + x.done, 0);
  const head = make('li', 'toc-progress');
  const bar = make('progress');
  bar.max = stepsAll;
  bar.value = stepsDone;
  bar.setAttribute('aria-label', 'Steps done in the story');
  head.append(make('span', null, `Your story: ${stepsDone} of ${stepsAll} steps done`), bar);
  contents.append(head);
  let index = 1;
  let shownExtraHeading = false;
  CHAPTERS.forEach((chapter, c) => {
    const s = state[c];
    if (chapter.extra && !shownExtraHeading) {
      shownExtraHeading = true;
      contents.append(make('li', 'toc-heading', s.open ? '🔭 Extra chapters for the curious' : '🔭 Extra chapters (open when you finish the story)'));
    }
    const first = index;
    const last = index + chapter.pages.length - 1;
    index += chapter.pages.length;
    const li = make('li', `toc-row ${s.complete ? 'is-done' : s.open ? 'is-open' : 'is-locked'}`);
    const mark = s.complete ? '✅' : s.open ? '🔓' : '🔒';
    const label = `${mark} ${chapter.emoji} ${chapter.extra ? '' : `${c + 1}. `}${chapter.title}`;
    const b = make('button', 'chip', label);
    b.type = 'button';
    b.dataset.page = String(first);
    b.dataset.last = String(last);
    b.dataset.chapter = chapter.id;
    b.toggleAttribute('aria-current', first <= current && last >= current);
    if (!s.open) {
      b.disabled = true;
      b.title = 'Finish the chapters before this one to open it';
    }
    b.addEventListener('click', () => { go(first); document.getElementById('contents').open = false; });
    li.append(b);
    if (s.steps > 0) li.append(make('span', 'toc-steps', `${s.done}/${s.steps} steps`));
    if (bonusWaiting(chapter.id)) {
      const gift = make('button', 'chip toc-bonus', '🎁 Bonus waiting');
      gift.type = 'button';
      gift.addEventListener('click', () => { go(last); document.getElementById('contents').open = false; });
      li.append(gift);
    }
    contents.append(li);
  });
  // Start the practice over (keeps the wallet), in two presses so it is never by accident.
  const li = make('li');
  const reset = make('button', 'chip reset', '↺ Start the practice over');
  reset.type = 'button';
  let armed = false;
  reset.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      reset.textContent = 'Press again: practice coins and steps start over';
      return;
    }
    armed = false;
    if (wallet) ledger = Ledger.newLedger(wallet.address);
    saveLedger();
    progress.skipped.clear();
    progress.opened.clear();
    saveProgress();
    drawWalletBar();
    go(0);
  });
  li.append(reset);
  contents.append(li);
}

let egg = null; // { code, page }: a hidden airdrop link, shown on the page it opened

function fromHash() {
  let id = '';
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* a broken link starts at the cover */ }
  const found = pages.findIndex((p) => p.id === id);
  return found === -1 ? 0 : found;
}

async function start() {
  pages = buildPages();
  loadWallet();
  drawWalletBar();
  refreshReal();
  try {
    const response = await fetch('../tools.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    registry = new Map((data.tools ?? []).map((t) => [t.id, t]));
  } catch {
    registry = new Map(); // the story still works; only the real-tool links are missing
  }
  buildContents();
  document.getElementById('prev').addEventListener('click', () => go(current - 1));
  document.getElementById('next').addEventListener('click', goNext);
  document.addEventListener('keydown', (event) => {
    if (event.target.closest?.('input, textarea, select') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') goNext();
    if (event.key === 'ArrowLeft') go(current - 1);
  });
  let downX = null;
  root.addEventListener('pointerdown', (event) => { if (event.target.closest('.art')) downX = event.clientX; });
  root.addEventListener('pointerup', (event) => {
    if (downX === null) return;
    const dx = event.clientX - downX;
    downX = null;
    if (Math.abs(dx) > 60) (dx < 0 ? goNext() : go(current - 1));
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
  // Back with your wallet and no page in the link: pick up where you left off.
  const last = pages.findIndex((p) => p.id === progress.last);
  const first = !location.hash && wallet && last > 0 ? last : fromHash();
  const code = new URLSearchParams(location.search).get('egg');
  if (code && Object.hasOwn(Ledger.EGGS, code)) egg = { code, page: first };
  go(first);
}

start();
