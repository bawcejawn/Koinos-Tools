// Chain scavenger hunt: ten clues a week that lead to real things on Koinos (blocks, tokens, contracts, words).
// Runs in Node.js 22+ and in the browser. READ ONLY: blocks are read through the starter kit's client
// (tools/kit/src/chain-read.js), which refuses anything that writes. Tokens and contracts come from this site's own
// checked lists (site/token-list/mainnet.json, site/known-contracts/mainnet.json), passed in by the caller.
// The same week gives everyone the same ten clues: they are picked by a seed made from the week number.

import { seeded } from '../../spot-the-fake/src/spot-the-fake.js';

export const STORE_KEY = 'koinos-tools.scavenger-hunt.v1';
export const DAY_MS = 86_400_000;
export const CLUES = 10;
/** Block clues on mainnet pick heights up to here (the chain memory scan), so the week's clues are the same for all. */
export const SCAN_TOP = 41_649_700;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const KEEP_BADGES = 104;

/** UTC week number (weeks start on Monday 00:00 UTC). */
export const weekOf = (ms) => Math.floor((Math.floor(Number(ms) / DAY_MS) + 3) / 7);
/** The Monday a week starts on, as YYYY-MM-DD. */
export const weekStart = (week) => new Date((week * 7 - 3) * DAY_MS).toISOString().slice(0, 10);
/** The week's seed: every week a different set of clues, the same for everyone. */
export const weekSeed = (week) => ((week * 2_654_435_761) ^ 0x5ca7e) >>> 0;

/** Answers are compared without case, spaces or quotes. */
export const tidy = (text) => String(text ?? '').trim().toLowerCase().replace(/[\s"'`.,]+/g, '');

// Knowledge clues: each answer is a word the glossary or a tool on this site explains (link = where to look).
export const KNOWLEDGE = Object.freeze([
  { id: 'mana', text: 'Every account spends this instead of paying a fee, and it refills by itself. What is it called?', answer: 'mana', link: '../mana-calculator/', where: 'Mana calculator' },
  { id: 'vhp', text: 'Burn KOIN and you get this, which lets you make blocks. Its short name has three letters.', answer: 'vhp', link: '../burn-rewards/', where: 'Burn and block rewards' },
  { id: 'at', text: 'Which sign starts a Koinos nickname, like ___koinos?', answer: '@', link: '../names/', where: 'Names' },
  { id: 'kondor', text: 'Name the Koinos wallet that lives in your browser as an extension.', answer: 'kondor', link: '../glossary/?q=kondor', where: 'Glossary' },
  { id: 'irreversible', text: 'A block that can never change any more is called ... (one word)', answer: 'irreversible', link: '../glossary/?q=irreversible', where: 'Glossary' },
  { id: 'koin', text: 'What is the symbol of the coin Koinos itself runs on?', answer: 'koin', link: '../token-list/', where: 'Token list' },
  { id: 'allowance', text: 'A permission you give an app to move some of your tokens is called an ...', answer: 'allowance', link: '../allowances/', where: 'Allowance checker' },
]);

const BLOCK_ASKS = ['txs', 'day', 'signer', 'id-end'];
const TOKEN_ASKS = ['symbol', 'decimals', 'address-end'];
const PLAN = ['block', 'token', 'knowledge', 'block', 'contract', 'token', 'block', 'knowledge', 'token', 'block'];

const shuffle = (list, random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Tokens a clue can name without doubt: a real address and a symbol no other listed token shares. */
export function clueTokens(tokenList) {
  const tokens = (tokenList?.tokens ?? []).filter((t) => ADDRESS.test(t?.address ?? '') && typeof t.symbol === 'string'
    && /^[A-Za-z0-9.]{1,12}$/.test(t.symbol) && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18);
  const count = new Map();
  for (const t of tokens) count.set(t.symbol.toLowerCase(), (count.get(t.symbol.toLowerCase()) ?? 0) + 1);
  return tokens.filter((t) => count.get(t.symbol.toLowerCase()) === 1 && !/^(koindx-lp|test)$/i.test(t.symbol));
}

/** Contracts a clue can ask about: known, with a project name, and from a project that is still around. */
export function clueContracts(known) {
  return (known?.contracts ?? []).filter((c) => ADDRESS.test(c?.address ?? '') && typeof c.project === 'string'
    && c.project.trim() && !/koincity/i.test(c.project));
}

function blockClue(ask, height) {
  const h = height.toLocaleString('en-US');
  const text = {
    txs: `How many transactions are in block ${h}?`,
    day: `On what day (UTC) was block ${h} made? Answer like 2024-05-31.`,
    signer: `Who made block ${h}? Type the first 6 characters of its producer's address.`,
    'id-end': `What are the last 4 characters of block ${h}'s id?`,
  }[ask];
  return { kind: 'block', ask, height, text, where: 'Press Show the block, or use any Koinos block explorer' };
}

function tokenClue(ask, t) {
  if (ask === 'symbol') {
    return { kind: 'token', ask, text: `Which token lives at ${t.address}? Type its symbol.`, answer: t.symbol, link: `../contract-finder/?q=${encodeURIComponent(t.address)}`, where: 'Contract finder' };
  }
  if (ask === 'decimals') {
    return { kind: 'token', ask, text: `How many decimal places does ${t.symbol} (${t.name}) use?`, answer: String(t.decimals), link: '../token-list/', where: 'Token list' };
  }
  return { kind: 'token', ask, text: `What are the last 4 characters of the ${t.symbol} token's address?`, answer: t.address.slice(-4), link: '../token-list/', where: 'Token list' };
}

/**
 * The week's ten clues. tokenList / known: this site's lists. maxHeight: the highest block a clue may name (on mainnet
 * use SCAN_TOP, so everyone gets the same clues; on a test chain its last irreversible block).
 * Returns [{ n, kind, text, link?, where, answer? | height+ask }]; block clues are answered from the chain.
 */
export function makeHunt({ week, tokenList, known, maxHeight = SCAN_TOP }) {
  if (!Number.isSafeInteger(week)) throw new Error('Pick a week.');
  const tokens = clueTokens(tokenList);
  const contracts = clueContracts(known);
  if (tokens.length < 3 || !contracts.length) throw new Error('The token or contract list did not load, so the hunt cannot start. Try again in a minute.');
  if (!Number.isSafeInteger(maxHeight) || maxHeight < 4) throw new Error('The chain does not have enough blocks for a hunt yet.');
  const random = seeded(weekSeed(week));
  const blockAsks = shuffle(BLOCK_ASKS, random);
  const tokenAsks = shuffle(TOKEN_ASKS, random);
  const pickTokens = shuffle(tokens, random).slice(0, 3);
  const facts = shuffle(KNOWLEDGE, random).slice(0, 2);
  const contract = contracts[Math.floor(random() * contracts.length)];
  const heights = new Set();
  const clues = PLAN.map((kind) => {
    if (kind === 'block') {
      let h;
      do h = 1 + Math.floor(random() * maxHeight); while (heights.has(h));
      heights.add(h);
      return blockClue(blockAsks.shift(), h);
    }
    if (kind === 'token') return tokenClue(tokenAsks.shift(), pickTokens.shift());
    if (kind === 'contract') {
      return { kind, text: `Which project runs the contract at ${contract.address}?`, answer: contract.project, link: '../known-contracts/', where: 'Known contracts' };
    }
    const f = facts.shift();
    return { kind, text: f.text, answer: f.answer, link: f.link, where: f.where };
  });
  return clues.map((c, i) => ({ n: i + 1, ...c }));
}

/**
 * The facts a block clue asks about, read from the chain: { height, id, txs, day, signer }.
 * reader: createReader(...) from the kit. headId: an id of a block at or above `height` (from reader.headInfo()).
 */
export async function blockFacts(reader, headId, height) {
  const r = await reader.call('block_store.get_blocks_by_height', {
    head_block_id: headId, ancestor_start_height: height, num_blocks: 1, return_block: true, return_receipt: false,
  });
  const item = r?.block_items?.[0];
  const header = item?.block?.header;
  const id = item?.block_id ?? item?.block?.id;
  const time = Number(header?.timestamp);
  if (Number(item?.block_height ?? header?.height) !== height || typeof id !== 'string' || !Number.isFinite(time)
    || typeof header?.signer !== 'string') {
    throw new Error('The node sent back a block this page cannot read.');
  }
  return {
    height, id, txs: (item.block.transactions ?? []).length, day: new Date(time).toISOString().slice(0, 10), signer: header.signer,
  };
}

/** The right answer to a clue; block clues need blockFacts(...) for their block. */
export function answerOf(clue, facts) {
  if (clue.kind !== 'block') return clue.answer;
  if (!facts || facts.height !== clue.height) throw new Error('Read the block first.');
  return { txs: String(facts.txs), day: facts.day, signer: facts.signer.slice(0, 6), 'id-end': facts.id.slice(-4) }[clue.ask];
}

/** Is this answer right? An empty answer is never right. */
export function isRight(clue, input, facts) {
  const given = tidy(input);
  return given !== '' && given === tidy(answerOf(clue, facts));
}

/** A nudge after a few misses: the length, then the first character too. Empty before the second miss. */
export function hintFor(clue, facts, misses) {
  if (misses < 2) return '';
  const a = String(answerOf(clue, facts));
  const long = `${a.length} character${a.length === 1 ? '' : 's'} long`;
  return misses === 2 || a.length < 2 ? `Hint: the answer is ${long}.` : `Hint: it is ${long} and starts with "${a[0]}".`;
}

// ---------- progress, saved only in this browser ----------

/** Progress for `week` from saved text: { week, solved: [clue numbers], badges: [weeks] }. Bad or old data is reset. */
export function readProgress(text, week) {
  let saved = null;
  try { saved = JSON.parse(text ?? 'null'); } catch { saved = null; }
  const badges = Array.isArray(saved?.badges) ? [...new Set(saved.badges.filter(Number.isSafeInteger))].sort((a, b) => a - b).slice(-KEEP_BADGES) : [];
  const solved = saved?.week === week && Array.isArray(saved.solved)
    ? [...new Set(saved.solved.filter((n) => Number.isInteger(n) && n >= 1 && n <= CLUES))].sort((a, b) => a - b) : [];
  return { week, solved, badges };
}

/** Marks clue n solved; the tenth one earns the week's badge. */
export function solve(progress, n) {
  const solved = [...new Set([...progress.solved, n])].sort((a, b) => a - b);
  const done = solved.length === CLUES;
  const badges = done && !progress.badges.includes(progress.week) ? [...progress.badges, progress.week].slice(-KEEP_BADGES) : progress.badges;
  return { week: progress.week, solved, badges };
}

/** A line to share: which clues were found, never the answers. */
export function shareLine(progress) {
  const marks = Array.from({ length: CLUES }, (_, i) => (progress.solved.includes(i + 1) ? '🟩' : '⬜')).join('');
  const done = progress.solved.length === CLUES ? ' 🏅' : '';
  return `Chain scavenger hunt, week of ${weekStart(progress.week)}: ${progress.solved.length}/${CLUES}${done}\n${marks}\nhttps://koinos-tools.pages.dev/scavenger-hunt/`;
}
