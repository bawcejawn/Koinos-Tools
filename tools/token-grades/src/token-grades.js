// Every token, graded (roadmap item 64). Browser-safe: no network, no Node modules.
//
// The token report card grades one token at a time, on demand. This file keeps one list of every token on
// Koinos mainnet (from chain memory) with its last grade, so people can see the whole market at a glance:
// site/token-grades/grades.json. The Pages build grades a few tokens on each run (src/cli.js), oldest
// grade first, so the whole list is re-checked every few hours without a burst of reads on public nodes.
// The page only reads that file from this site; it never reads the chain.

export const GRADES_STANDARD = 'koinos-token-grades/1';
export const LETTERS = Object.freeze(['A', 'B', 'C', 'D', 'F']);
const LP_SYMBOL = 'KOINDX-LP'; // one per KoinDX pair: pool shares, not tokens people pick
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const LEVELS = new Set(['good', 'ok', 'info', 'unknown', 'warn', 'bad']);
const VENUES = new Set(['afp', 'koindx']);
const MAX_TEXT = 120;

const text = (value, max = MAX_TEXT) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** Every token in chain memory's contract index (pool shares left out), newest upload first. */
export function tokensFromMemory(index) {
  if (!Array.isArray(index?.contracts)) throw new Error('Chain memory has no contract list.');
  return index.contracts
    .filter((c) => c.token && c.token.symbol !== LP_SYMBOL && ADDRESS.test(c.address))
    .map((c) => ({
      address: c.address,
      symbol: text(c.token.symbol, 24),
      name: text(c.token.name, 60),
      firstHeight: Number(c.firstUpload?.height ?? 0),
    }))
    .sort((a, b) => b.firstHeight - a.firstHeight || a.address.localeCompare(b.address));
}

/**
 * One list entry from a report card (tools/token-report-card reportCard()). Keeps only what the list shows:
 * the grade, the three worst reasons (titles only), whether a pool exists, and when it was checked.
 */
export function entryFromCard(card, checkedAt) {
  const rank = { bad: 0, warn: 1, unknown: 2, info: 3, ok: 4, good: 5 };
  const worst = [...(card.reasons ?? [])]
    .filter((r) => LEVELS.has(r.level) && r.level !== 'good' && r.level !== 'ok')
    .sort((a, b) => rank[a.level] - rank[b.level])
    .slice(0, 3)
    .map((r) => ({ level: r.level, title: text(r.title) }));
  const venue = (card.pools ?? []).find((p) => VENUES.has(p.venue))?.venue ?? null;
  return {
    letter: card.grade.letter,
    score: card.grade.score,
    worst,
    pool: venue,
    checkedAt,
  };
}

/** An entry for a token the report card could not read this time (kept apart from real grades). */
export function failedEntry(error, checkedAt, previous = null) {
  return { ...(previous?.letter ? previous : {}), failedAt: checkedAt, problem: text(error?.message ?? error) };
}

/**
 * The tokens to grade next: never graded first (newest first), then the oldest grades. `n` at most.
 * A token whose last try failed waits behind the others until its turn comes round again.
 */
export function pickBatch(file, n) {
  const when = (t) => Math.max(t.checkedAt ?? 0, t.failedAt ?? 0);
  const never = file.tokens.filter((t) => !t.letter && !t.failedAt);
  const rest = file.tokens.filter((t) => t.letter || t.failedAt).sort((a, b) => when(a) - when(b));
  return [...never, ...rest].slice(0, Math.max(0, n)).map((t) => t.address);
}

/**
 * The new list: every token in `tokens` (from tokensFromMemory), with its grade from `results` (this run, by
 * address) or else from `previous`. Tokens no longer in chain memory are dropped.
 */
export function mergeGrades(previous, tokens, results, { chainId, scannedTo, now }) {
  const before = new Map((previous?.tokens ?? []).map((t) => [t.address, t]));
  const list = tokens.map((t) => {
    const fresh = results.get(t.address);
    const old = before.get(t.address);
    const grade = fresh ?? pickGrade(old);
    return { ...t, ...grade };
  });
  return { standard: GRADES_STANDARD, chainId, scannedTo, generatedAt: now, tokens: list };
}

function pickGrade(old) {
  if (!old) return {};
  const keep = {};
  for (const key of ['letter', 'score', 'worst', 'pool', 'checkedAt', 'failedAt', 'problem']) if (old[key] !== undefined) keep[key] = old[key];
  return keep;
}

/** An empty list (no grades yet) for the tokens in chain memory. */
export function emptyGrades(tokens, { chainId, scannedTo, now }) {
  return mergeGrades(null, tokens, new Map(), { chainId, scannedTo, now });
}

/** Problems with a grades file (empty = fine). The page and the build use only a file that passes. */
export function validateGrades(file) {
  if (file?.standard !== GRADES_STANDARD) return [`not a ${GRADES_STANDARD} file`];
  if (!Array.isArray(file.tokens)) return ['no tokens list'];
  const errors = [];
  const seen = new Set();
  for (const [i, t] of file.tokens.entries()) {
    const at = `tokens[${i}]`;
    if (!ADDRESS.test(String(t.address))) errors.push(`${at}: bad address`);
    if (seen.has(t.address)) errors.push(`${at}: listed twice`);
    seen.add(t.address);
    if (typeof t.symbol !== 'string' || t.symbol.length > 24) errors.push(`${at}: bad symbol`);
    if (typeof t.name !== 'string' || t.name.length > 60) errors.push(`${at}: bad name`);
    if (t.letter !== undefined) {
      if (!LETTERS.includes(t.letter)) errors.push(`${at}: bad grade`);
      if (!Number.isInteger(t.score) || t.score < 0 || t.score > 100) errors.push(`${at}: bad score`);
      if (!Number.isFinite(t.checkedAt)) errors.push(`${at}: no check time`);
      if (!Array.isArray(t.worst) || t.worst.length > 3 || t.worst.some((w) => !LEVELS.has(w.level) || typeof w.title !== 'string' || w.title.length > MAX_TEXT)) errors.push(`${at}: bad reasons`);
      if (t.pool !== null && !VENUES.has(t.pool)) errors.push(`${at}: bad pool`);
    }
    if (t.failedAt !== undefined && !Number.isFinite(t.failedAt)) errors.push(`${at}: bad failure time`);
    if (errors.length > 20) break;
  }
  return errors;
}

// ---- what the page does with the list (pure) ----

/** True when a graded token's holders were not (fully) read: its grade says nothing about who could sell. */
export const holdersUnread = (t) => Boolean(t.letter) && (t.worst ?? []).some((w) => w.level === 'unknown' && /^Holders:/.test(w.title));

/** How many tokens have each grade, plus how many wait for their first grade. */
export function gradeCounts(tokens) {
  const counts = Object.fromEntries([...LETTERS, 'waiting'].map((k) => [k, 0]));
  for (const t of tokens) counts[t.letter ?? 'waiting'] += 1;
  return counts;
}

/**
 * The tokens to show. letters: a Set of grades ('waiting' for not graded yet), empty = all;
 * query: words to find in the symbol, name or address; pool: only tokens with a pool; sort: 'grade' | 'name' | 'new'.
 */
export function pickTokens(tokens, { letters = new Set(), query = '', pool = false, sort = 'grade' } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const shown = tokens.filter((t) => {
    if (letters.size && !letters.has(t.letter ?? 'waiting')) return false;
    if (pool && !t.pool) return false;
    const hay = `${t.symbol} ${t.name} ${t.address}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const order = (t) => (t.letter ? LETTERS.indexOf(t.letter) : LETTERS.length);
  // Tokens with a real-looking symbol first: the list never opens with "```" or a nameless test.
  const odd = (t) => (/^[$]?[A-Za-z0-9][A-Za-z0-9 .$-]{0,15}$/.test(String(t.symbol ?? '')) ? 0 : 1);
  const sorters = {
    grade: (a, b) => order(a) - order(b) || (b.score ?? -1) - (a.score ?? -1) || odd(a) - odd(b) || Number(Boolean(b.pool)) - Number(Boolean(a.pool)) || a.symbol.localeCompare(b.symbol),
    name: (a, b) => odd(a) - odd(b) || a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' }) || a.address.localeCompare(b.address),
    new: (a, b) => b.firstHeight - a.firstHeight,
  };
  return shown.sort(sorters[sort] ?? sorters.grade);
}

/** "3 hours ago" for a check time, from `now` (ms). */
export function ago(time, now) {
  if (!Number.isFinite(time)) return 'not yet';
  const min = Math.max(0, Math.round((now - time) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}
