// The picture book (site/book/): the story opens chapter by chapter, pages stay short, pictures and
// quizzes are well formed, and the toys' little rules are right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHAPTERS } from '../site/book/chapters.js';
import { sceneProblems, describeScene } from '../site/book/art.js';
import { chapterStatus, escrowStep, manaAfter, MANA_MAX, multisigReady, nextMove, raffleWinner, wordCount } from '../site/book/logic.js';
import { ACTIONS } from '../site/book/actions.js';
import { AIRDROPS, CHAPTER_BONUS } from '../site/book/ledger.js';

const root = new URL('../', import.meta.url);
const tools = JSON.parse(readFileSync(new URL('site/tools.json', root), 'utf8')).tools;
const pages = CHAPTERS.flatMap((c) => c.pages.map((p) => ({ ...p, chapter: c.id })));
const TOYS = ['notebook', 'mana', 'escrow', 'multisig', 'raffle'];
const RESERVED = ['start', 'coming-soon', 'the-end']; // pages book.js adds itself

// Carl, 2026-12-06: only beginner-friendly tools join the book, so not every live tool has a page. Those that
// do must be live (a page about a tool readers cannot open yet would be a dead end).
test('tools named in the book are live tools', () => {
  const live = new Set(tools.filter((t) => t.status === 'live').map((t) => t.id));
  for (const p of pages) for (const id of p.tools) assert.ok(live.has(id), `${p.id}: ${id} is not live`);
});

test('the story opens chapter by chapter; extra chapters come last, have no steps, and open at the end', () => {
  const firstExtra = CHAPTERS.findIndex((c) => c.extra);
  assert.ok(firstExtra > 0);
  assert.ok(CHAPTERS.slice(firstExtra).every((c) => c.extra), 'extra chapters go after the story');
  for (const c of CHAPTERS.filter((x) => x.extra)) assert.ok(c.pages.every((p) => !p.action), `${c.id}: extra chapters have no steps`);
  const none = chapterStatus(CHAPTERS, () => false);
  assert.equal(none[0].open, true, 'the first chapter is always open');
  const firstWithSteps = CHAPTERS.findIndex((c) => c.pages.some((p) => p.action));
  for (const [i, s] of none.entries()) assert.equal(s.open, i <= firstWithSteps && !CHAPTERS[i].extra, `${s.id} with nothing done`);
  const all = chapterStatus(CHAPTERS, () => true);
  assert.ok(all.every((s) => s.open && s.complete), 'everything opens when every step is done');
  // done up to the end of chapter 2: chapter 3 opens, chapter 4 does not
  const upTo = new Set(CHAPTERS.slice(0, 2).flatMap((c) => c.pages.map((p) => p.id)));
  const some = chapterStatus(CHAPTERS, (p) => upTo.has(p.id));
  assert.deepEqual(some.slice(0, 4).map((s) => s.open), [true, true, true, CHAPTERS[2].pages.every((p) => !p.action)]);
  assert.equal(some[1].complete, true);
  assert.equal(some[2].complete, CHAPTERS[2].pages.every((p) => !p.action));
  // a chapter with no steps (the night) completes as soon as it opens
  assert.ok(some.filter((s) => s.steps === 0 && s.open).every((s) => s.complete));
});

test('a chapter the reader already opened stays open when a new step is added before it', () => {
  // a reader finished chapters 1-3, then a new tool page with a step lands in chapter 2
  const withSteps = CHAPTERS.map((c, i) => ({ i, c })).filter(({ c }) => !c.extra && c.pages.some((p) => p.action));
  const [, second, third] = withSteps;
  const added = { id: 'new-tool-step', text: 'A new tool.', action: 'look-up' };
  const grown = CHAPTERS.map((c, i) => (i === second.i ? { ...c, pages: [...c.pages, added] } : c));
  const doneBefore = new Set(CHAPTERS.slice(0, third.i + 1).flatMap((c) => c.pages.map((p) => p.id)));
  const before = chapterStatus(CHAPTERS, (p) => doneBefore.has(p.id));
  const opened = new Set(before.filter((s) => s.open).map((s) => s.id));
  assert.ok(opened.has(CHAPTERS[third.i + 1].id), 'the chapter after the third is open before the change');
  // without memory the new step locks every later chapter again
  const forgetful = chapterStatus(grown, (p) => doneBefore.has(p.id));
  assert.equal(forgetful[third.i].open, false);
  // with memory nothing the reader opened closes, and the new step shows as not done
  const kept = chapterStatus(grown, (p) => doneBefore.has(p.id), opened);
  for (const id of opened) assert.equal(kept.find((s) => s.id === id).open, true, `${id} stays open`);
  assert.equal(kept[second.i].complete, false, 'the new step waits in its chapter');
  // chapters never opened still wait
  assert.equal(kept.at(-1).open, before.at(-1).open);
  // an extra chapter opened once stays open too
  const all = chapterStatus(CHAPTERS, () => true);
  const allOpened = new Set(all.map((s) => s.id));
  assert.ok(chapterStatus(grown, (p) => p.id !== added.id, allOpened).every((s) => s.open));
});

test('every chapter bonus belongs to a story chapter; the story gives 230 FLOUR and three 10 BUN drops', () => {
  const ids = new Set(CHAPTERS.filter((c) => !c.extra).map((c) => c.id));
  for (const [id, b] of Object.entries(CHAPTER_BONUS)) {
    assert.ok(ids.has(id), `${id} is a story chapter`);
    assert.ok(['FLOUR', 'BUN'].includes(b.token));
    assert.ok(b.amount > 0n && b.amount <= 50n);
  }
  // Carl, 2026-12-07: all 7 FLOUR drops in the story; BUN only as three 10 BUN drops, each a different real drop.
  const story = Object.values(AIRDROPS).filter((a) => !a.egg);
  const sum = (t) => story.filter((a) => a.token === t).reduce((n, a) => n + a.amount, 0n);
  assert.equal(sum('FLOUR'), 230n);
  assert.equal(sum('BUN'), 30n);
  const bun = story.filter((a) => a.token === 'BUN');
  assert.deepEqual(bun.map((a) => a.amount), [10n, 10n, 10n]);
  assert.equal(new Set(bun.map((a) => a.drop)).size, 3);
  const flourDrops = story.filter((a) => a.token === 'FLOUR').map((a) => a.drop);
  assert.equal(new Set(flourDrops).size, 7);
});

test('pages only name tools that exist in tools.json', () => {
  const ids = new Set(tools.map((t) => t.id));
  for (const p of pages) for (const id of p.tools) assert.ok(ids.has(id), `${p.id}: unknown tool ${id}`);
});

test('chapter and page ids are unique, plain and not reserved', () => {
  const chapterIds = CHAPTERS.map((c) => c.id);
  assert.equal(new Set(chapterIds).size, chapterIds.length);
  const ids = pages.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'page ids must be unique');
  for (const id of ids) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(!RESERVED.includes(id), `${id} is used by the book itself`);
  }
  for (const c of CHAPTERS) {
    assert.ok(c.title && c.emoji, `${c.id}: needs a title and an emoji`);
    assert.ok(c.pages.length >= 1);
  }
});

test('every page has few, easy words', () => {
  for (const p of pages) {
    assert.equal(typeof p.text, 'string');
    assert.ok(wordCount(p.text) <= 32, `${p.id}: ${wordCount(p.text)} words (at most 32)`);
    assert.doesNotMatch(p.text, /[<>]/, `${p.id}: plain text only`);
    for (const sentence of p.text.split(/[.!?]+/)) assert.ok(wordCount(sentence) <= 18, `${p.id}: a sentence is too long: "${sentence.trim()}"`);
  }
});

test('the book never asks for or teaches sharing secret words or keys', () => {
  for (const p of pages) {
    const all = [p.text, p.quiz?.q, ...(p.quiz?.options ?? []), p.quiz?.why].filter(Boolean).join(' ');
    assert.doesNotMatch(all, /private key|seed phrase|mnemonic|type your secret|enter your secret/i, p.id);
  }
});

test('every picture uses known places, people, poses and things', () => {
  for (const p of pages) {
    assert.deepEqual(sceneProblems(p.scene), [], p.id);
    assert.match(describeScene(p.scene), /^[A-Z][a-z]+.*\.$/, p.id);
  }
});

test('quizzes have 2 to 4 answers, one right answer and a reason', () => {
  const quizzes = pages.filter((p) => p.quiz);
  assert.ok(quizzes.length >= 6);
  for (const { id, quiz } of quizzes) {
    assert.ok(quiz.q.endsWith('?'), `${id}: a question ends with ?`);
    assert.ok(quiz.options.length >= 2 && quiz.options.length <= 4, id);
    assert.equal(new Set(quiz.options).size, quiz.options.length, `${id}: answers differ`);
    assert.ok(Number.isInteger(quiz.answer) && quiz.answer >= 0 && quiz.answer < quiz.options.length, id);
    assert.ok(wordCount(quiz.why) <= 25, `${id}: short reason`);
  }
});

test('toys are known, and each toy is used', () => {
  const used = pages.filter((p) => p.toy).map((p) => p.toy);
  for (const t of used) assert.ok(TOYS.includes(t), `unknown toy ${t}`);
  assert.deepEqual([...new Set(used)].sort(), [...TOYS].sort());
  const toysJs = readFileSync(new URL('site/book/toys.js', root), 'utf8');
  for (const t of TOYS) assert.match(toysJs, new RegExp(`\\n  ${t}\\(root\\)`), `toys.js has ${t}`);
});

test('book code builds the page with textContent, never innerHTML', () => {
  for (const f of ['book.js', 'toys.js', 'art.js', 'actions.js', 'guest-wallet.js', 'ledger.js', 'quiz-order.js']) {
    const code = readFileSync(new URL(`site/book/${f}`, root), 'utf8');
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
  }
});

test('"Your turn" steps: each one exists, each one is used, and the story is a real journey', () => {
  const used = pages.filter((p) => p.action).map((p) => p.action);
  for (const a of used) assert.ok(ACTIONS[a], `unknown action ${a}`);
  assert.deepEqual([...new Set(used)].sort(), Object.keys(ACTIONS).sort(), 'every action is used once or more');
  const order = pages.map((p) => p.action).filter(Boolean);
  const at = (a) => order.indexOf(a);
  // Carl's order: wallet first; two coins before liquidity; liquidity in, then out; own coin, then
  // its airdrop, locks and staking.
  for (const [before, after] of [['make-wallet', 'claim-welcome'], ['claim-welcome', 'claim-flour'], ['claim-flour', 'add-liquidity'],
    ['add-liquidity', 'remove-liquidity'], ['kondor', 'claim-holders'], ['create-token', 'airdrop-send'], ['airdrop-send', 'lock'],
    ['lock', 'stake'], ['dao', 'vote']]) {
    assert.ok(at(before) !== -1 && at(before) < at(after), `${before} comes before ${after}`);
  }
  assert.equal(order[0], 'make-wallet', 'making a wallet is the first step');
});

test('A Few Pools is where liquidity and swaps happen', () => {
  for (const id of ['swap', 'add-liquidity']) assert.match(pages.find((p) => p.id === id).text, /A Few Pools/, id);
  const code = readFileSync(new URL('site/book/actions.js', root), 'utf8');
  assert.match(code, /A Few Pools practice BUN\/FLOUR pool/);
  // Practice coins always say so, so they are never mixed up with the real BUN and FLOUR (Carl's helper, PR 160).
  assert.match(code, /You claimed \$\{a.amount\} practice \$\{a.token\}/);
  assert.doesNotMatch(code.replace(/^\s*\/\/.*$/gm, ''), /[`'"]\s*(?:\$\{[^}]+\} )?(?:FLOUR|BUN)\b(?!['/])/, "a practice line names a coin without \"practice\"");
  assert.doesNotMatch(code, /KoinDX|Koindx/, 'the book points to A Few Pools');
  // BUN and FLOUR are not on A Few Pools' official list, so its swap box can't take them (A Few Pools, 2026-12-08):
  // every pool page links the real BUN/FLOUR pool on its liquidity page, with add or remove picked.
  const link = (id) => new URL(pages.find((p) => p.id === id).also[0].href);
  for (const [id, action] of [['swap', null], ['add-liquidity', 'add'], ['remove-liquidity', 'remove']]) {
    const u = link(id);
    assert.equal(u.origin + u.pathname, 'https://afewpools.com/liquidity.html', id);
    assert.equal(u.searchParams.get('pool'), 'BUN/FLOUR', id);
    assert.equal(u.searchParams.get('action'), action, id);
    assert.equal(u.searchParams.get('ref'), 'book', id);
  }
  assert.doesNotMatch(code, /fee 0\.3%/, 'the real pool keeps 3%');
  assert.match(code, /3% swap fee/);
  assert.match(code, /2% tax/);
});

test('"also" links go only to Carl\'s sites, over https', () => {
  const allowed = new Set(['afewpools.com', 'knodegames.com']);
  let n = 0;
  for (const p of pages) {
    for (const link of p.also ?? []) {
      const u = new URL(link.href);
      assert.equal(u.protocol, 'https:', p.id);
      assert.ok(allowed.has(u.hostname), `${p.id}: ${u.hostname}`);
      assert.ok(typeof link.label === 'string' && link.label.length > 3 && link.label.length < 40, p.id);
      n += 1;
    }
  }
  for (const id of ['mana', 'names', 'scan', 'nodes']) assert.match(JSON.stringify(pages.find((p) => p.id === id).also), /knodegames\.com/, id);
  assert.ok(n >= 6);
});

test('Sam\'s moves: sometimes the same again, then something new; never stuck', () => {
  const moves = ['hop', 'spin', 'wiggle'];
  assert.equal(nextMove(moves, 'spin', (n) => (n === 100 ? 10 : 0)), 'spin', 'a low roll repeats');
  assert.equal(nextMove(moves, 'spin', (n) => (n === 100 ? 90 : 1)), 'wiggle', 'a high roll picks another');
  assert.ok(moves.includes(nextMove(moves, null)));
  const seen = new Set();
  let last = null;
  let repeats = 0;
  for (let i = 0; i < 300; i++) { const m = nextMove(moves, last); if (m === last) repeats += 1; seen.add(m); last = m; }
  assert.equal(seen.size, 3);
  assert.ok(repeats > 50 && repeats < 200, `repeats ${repeats}`);
});

test('the hub links to the book', () => {
  assert.match(readFileSync(new URL('site/index.html', root), 'utf8'), /href="\.\/book\/"/);
});

// ---- The toys' rules ----
test('Mana: spending stops at 0, refilling stops at the top', () => {
  assert.equal(manaAfter(60, -20), 40);
  assert.equal(manaAfter(10, -20), null);
  assert.equal(manaAfter(20, -20), 0);
  assert.equal(manaAfter(90, 25), MANA_MAX);
});

test('escrow: swaps only when both are in; a timeout gives back; nothing changes after the end', () => {
  let s = escrowStep({}, 'a');
  assert.equal(s.done, null);
  s = escrowStep(s, 'b');
  assert.equal(s.done, 'swapped');
  assert.equal(escrowStep(s, 'timeout').done, 'swapped');
  const r = escrowStep(escrowStep({}, 'a'), 'timeout');
  assert.equal(r.done, 'refunded');
  assert.equal(escrowStep(r, 'b').done, 'refunded');
});

test('multisig: 2 of the 3 owners must agree; strangers do not count', () => {
  assert.equal(multisigReady(['Sam']), false);
  assert.equal(multisigReady(['Sam', 'Sam']), false);
  assert.equal(multisigReady(['Sam', 'Copycat']), false);
  assert.equal(multisigReady(['Sam', 'Lee']), true);
  assert.equal(multisigReady(new Set(['Ana', 'Lee', 'Sam'])), true);
});

test('raffle: the same block always picks the same winner, and anyone can do the sum', () => {
  const entries = ['Ana', 'Lee', 'Mia', 'Jo', 'Kim'];
  assert.deepEqual(raffleWinner('00ff0007', entries), { number: 7, index: 2, winner: 'Mia' });
  assert.deepEqual(raffleWinner('abcd0005', entries), raffleWinner('abcd0005', entries));
  assert.equal(raffleWinner('ffff', entries).index, 0xffff % 5);
  assert.throws(() => raffleWinner('xyz!', entries));
  assert.throws(() => raffleWinner('abcd', []));
});

test('pools: the book says "a share of swap fees", never that pools earn (A Few Pools wording)', () => {
  const text = ['actions.js', 'chapters.js'].map((f) => readFileSync(new URL(`site/book/${f}`, root), 'utf8')).join('\n');
  for (const line of text.split('\n').filter((l) => /pool|swap fee|staking|stake/i.test(l))) assert.doesNotMatch(line, /\bearn/i, line.trim());
  assert.match(text, /share of (the )?swap fees/);
  for (const p of pages) for (const l of p.also ?? []) if (l.href.includes('afewpools.com')) assert.match(l.href, /ref=book/, p.id);
});

// Carl, 2026-12-06: a children's book must never say anything that reads badly ("rub one out" did), and
// the coins are free rewards, never talked about like an investment.
const BANNED = [
  /\brub(s|bing)? (it |one |a line |anything )?out\b/i, /\brub one\b/i, /\bdump(ing|ed|s)?\b/i, /\bblow(s|ing|n)?\b/i, /\bscrew/i,
  /\bhump/i, /\bjerk/i, /\bsuck/i, /\bballs?\b/i, /\bnuts\b/i, /\bsexy\b/i, /\bhot\b/i, /\bkill/i, /\bstupid\b/i, /\bdumb\b/i,
  /\bhate\b/i, /\bcrap\b/i, /\bdamn\b/i, /\bhell\b/i, /\bbang/i, /\bpump/i, /\bshoot/i, /\bdrugs?\b/i, /\bbeer\b/i, /\bwine\b/i,
  /\bgambl/i, /\bcasino\b/i, /\bjackpot\b/i, /\bget rich\b/i, /\bmoon\b/i, /\blambo\b/i, /\bprofit/i, /\binvest/i, /\bguarantee/i,
  /\bearn/i,
];
test('the book never uses a phrase that could read badly, or investment talk', () => {
  for (const f of ['chapters.js', 'actions.js', 'toys.js', 'book.js', 'art.js', 'index.html']) {
    const text = readFileSync(new URL(`site/book/${f}`, root), 'utf8');
    for (const re of BANNED) {
      const m = text.match(re);
      assert.equal(m, null, `site/book/${f}: "${m?.[0]}" (${re})`);
    }
  }
});

test('book review fixes: practice coins say "practice", Coming soon is a few cards, phone tap targets are 44 px', () => {
  const code = readFileSync(new URL('site/book/book.js', root), 'utf8');
  const css = readFileSync(new URL('site/book/book.css', root), 'utf8');
  assert.match(code, /'ws-coin practice', `practice \$\{row\.token\}/, 'wallet strip names practice coins');
  assert.match(code, /SOON_PER_GROUP = 3/, 'Coming soon shows a few names per group');
  assert.doesNotMatch(code, /for \(const t of next\) \{\n\s+const li = make\('li'\);/, 'no long list of every planned tool');
  assert.match(css, /\.ws-coin\.practice \{[^}]*dashed/);
  assert.match(css, /\.ws-copy, \.ws-fix, \.read-btn, \.contents > summary, \.book-top button, \.book-nav button \{ min-height: 44px; \}/);
});

// Carl, 2026-12-08: anything bad shows light red, never green. A warning (⚠️, ❌, 🚫) must not use the "good" class.
test('warnings in the book never show in green', () => {
  const src = readFileSync(new URL('site/book/actions.js', root), 'utf8');
  for (const [i, line] of src.split('\n').entries()) {
    if (/act-say good/.test(line) && !/act-say oops/.test(line)) assert.doesNotMatch(line, /⚠️|❌|🚫/u, `actions.js line ${i + 1}`);
  }
  const book = readFileSync(new URL('site/book/book.js', root), 'utf8');
  assert.match(book, /\(⚠️\|❌\|🚫\)/u, 'flash messages that start with a warning use the oops (light red) style');
  const css = readFileSync(new URL('site/book/book.css', root), 'utf8');
  assert.match(css, /\.act-say\.oops[^{]*\{[^}]*#fde8e6/, 'oops is light red');
});

test('the story links to the real Knode Games', () => {
  const p = pages.find((x) => x.id === 'game-time');
  assert.ok(p, 'game-time page');
  assert.equal(new URL(p.also[0].href).host, 'knodegames.com');
});

// Carl, 2026-12-22: new readers meet the story first. The old-address warning is folded, but never shortened or removed.
test('the old-address warning is folded into one line, with its full safety text inside', () => {
  const html = readFileSync(new URL('site/book/index.html', root), 'utf8');
  const box = html.match(/<details class="moved" id="moved">([\s\S]*?)<\/details>/);
  assert.ok(box, 'the notice is a <details>, closed when the page opens');
  assert.match(box[1], /<summary>⚠️ Used this book before December 10\? Never open its old address again<\/summary>/);
  for (const words of ['sams-koinos-book.github.io', 'A guest wallet made there does not show up here', 'no longer ours, so never open it again', 'move its coins to a new wallet now']) {
    assert.ok(box[1].includes(words), words);
  }
});
