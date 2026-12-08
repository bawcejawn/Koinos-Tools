// The little rules behind the book's "try it" toys. Pure functions (no page, no network), so the
// tests can check each one. These are pretend versions that teach the idea; the real tools do the
// real thing.

export const MANA_MAX = 100;

// Spend (negative) or refill (positive) pretend Mana. Mana never goes below 0 or above the top.
// Returns the new amount, or null when there is not enough Mana for the action.
export function manaAfter(mana, change) {
  const next = mana + change;
  if (next < 0) return null;
  return Math.min(MANA_MAX, next);
}

// Escrow: both people put in, then the swap happens. If the deadline comes first, everyone gets
// back what they put in. Actions: 'a' (first person puts in), 'b' (second person puts in), 'timeout'.
export function escrowStep(state, action) {
  const s = { a: false, b: false, done: null, ...state };
  if (s.done) return s;
  if (action === 'a') s.a = true;
  else if (action === 'b') s.b = true;
  else if (action === 'timeout') s.done = 'refunded';
  if (s.a && s.b) s.done = 'swapped';
  return s;
}

// Multisig: the shared wallet sends only when at least 2 of its 3 keys agreed.
export const MULTISIG_OWNERS = ['Sam', 'Ana', 'Lee'];
export function multisigReady(approvals) {
  const valid = new Set([...approvals].filter((who) => MULTISIG_OWNERS.includes(who)));
  return valid.size >= 2;
}

// Raffle: a block nobody knew yet picks the winner. Take the last 4 characters of the block's id
// as a number, divide by how many people entered, and the remainder is the winner's place in the
// list (0 is the first). Anyone can do the same sum and get the same winner.
export function raffleWinner(blockId, entries) {
  if (!/^[0-9a-f]{4,}$/i.test(blockId)) throw new Error('block id must be hex');
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('nobody entered');
  const number = parseInt(blockId.slice(-4), 16);
  const index = number % entries.length;
  return { number, index, winner: entries[index] };
}

// How many words a line of the story has (the book keeps pages short).
export function wordCount(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

// Sam's next move: often the same one again (a little run of it), then something new, at random.
export function nextMove(moves, last, random = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n) {
  if (last && random(100) < 40) return last;
  const others = moves.filter((m) => m !== last);
  return others[random(others.length)];
}

// The story opens one chapter at a time (Carl, 2026-12-06). stepDone(page) says if a page's step is done or
// skipped. A chapter opens when every step in the story chapters before it is done; extra chapters (no steps)
// open when the whole story is done. A chapter is complete when it is open and all its steps are done.
export function chapterStatus(chapters, stepDone, opened = new Set()) {
  let storyDone = true;
  const list = chapters.map((c) => {
    const steps = c.pages.filter((p) => p.action);
    // a chapter the reader already opened stays open (new pages can be added to earlier chapters later)
    const open = c.extra ? null : storyDone || opened.has(c.id);
    // steps count only in open chapters (some read-only steps are "done" before the reader gets there)
    const done = open === false ? 0 : steps.filter((p) => stepDone(p)).length;
    if (!c.extra && done < steps.length) storyDone = false;
    return { id: c.id, extra: Boolean(c.extra), steps: steps.length, done, open };
  });
  for (const s of list) {
    if (s.extra) s.open = storyDone || opened.has(s.id);
    s.complete = s.open && s.done === s.steps;
  }
  return list;
}
