// Mana math: how much Mana an account has, how fast it comes back, and what it covers.
// One ES module, no dependencies, runs in Node and in the browser. All amounts are BigInt "rc"
// (100,000,000 rc = 1 Mana, the same scale as KOIN's 8 decimals).
//
// The Koinos rules this follows (docs.koinos.io, "Mana"):
//  - an account's most Mana equals its KOIN balance (1 KOIN gives up to 1 Mana);
//  - used Mana comes back at a steady rate: an empty account is full again after 5 days;
//  - the node's chain.get_account_rc already counts what came back up to the newest block.

export const DECIMALS = 8;
export const RC_PER_MANA = 100_000_000n;
// 5 days in milliseconds: the time an empty account takes to be full again.
export const REGEN_MS = 432_000_000n;
const DAY_MS = 86_400_000n;
const HOUR_MS = 3_600_000n;
// The mempool holds a pending transaction's Mana limit until 60 blocks later: about 3 minutes.
export const HELD_MS = 180_000;

function toRc(name, value) {
  let n;
  try {
    n = typeof value === 'bigint' ? value : BigInt(value);
  } catch {
    throw new TypeError(`${name} must be a whole number of rc, got ${JSON.stringify(String(value)).slice(0, 40)}`);
  }
  if (n < 0n) throw new TypeError(`${name} must not be negative`);
  return n;
}

// "1.5" -> 150000000n. Plain decimal numbers only (commas as thousands separators are allowed).
// Throws a plain-words Error for anything else.
// A comma only groups thousands, and only before a dot (1,000.5). "0,5", "12,50" or "1.000,5" (the comma as the
// decimal mark, as on many phone keyboards) would read as a very different number, and "1,500" could mean 1500 or
// 1.5: all are refused, never guessed (audit AB-037).
export function parseAmount(text) {
  const typed = String(text ?? '').trim();
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(typed)) throw new Error('Use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500).');
  const clean = typed.replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{0,8})?$/.test(clean) && !/^\.\d{1,8}$/.test(clean)) {
    throw new Error('Type a number, like 25 or 0.5 (at most 8 digits after the point).');
  }
  const [whole = '', frac = ''] = clean.split('.');
  return BigInt(whole || '0') * RC_PER_MANA + BigInt(frac.padEnd(DECIMALS, '0'));
}

// 123456789n -> "1.23456789"; with { digits: 2 } -> "1.23" (rounded down, never shows more than there is).
export function formatAmount(rc, { digits = DECIMALS } = {}) {
  const n = toRc('amount', rc);
  const whole = n / RC_PER_MANA;
  let frac = (n % RC_PER_MANA).toString().padStart(DECIMALS, '0').slice(0, digits).replace(/0+$/, '');
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!frac && whole === 0n && n > 0n) {
    // Too small for the digits asked: show it exactly instead of "0".
    frac = (n % RC_PER_MANA).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  }
  return frac ? `${wholeText}.${frac}` : wholeText;
}

/**
 * The state of an account's Mana.
 * koin: KOIN balance (rc), mana: Mana now (chain.get_account_rc), reserved: Mana the mempool holds
 * for the account's pending transactions (mempool.get_reserved_account_rc, 0 if unknown).
 * Returns BigInt amounts plus msToFull (a Number of milliseconds, 0 when full).
 */
export function gauge({ koin, mana, reserved = 0n }) {
  const max = toRc('KOIN balance', koin);
  let now = toRc('Mana', mana);
  // A node can answer a moment after a transfer out: never show more Mana than the most possible.
  if (now > max) now = max;
  const held = toRc('reserved Mana', reserved);
  const available = now > held ? now - held : 0n;
  const missing = max - now;
  const perHour = (max * HOUR_MS) / REGEN_MS;
  const perDay = (max * DAY_MS) / REGEN_MS;
  const msToFull = max === 0n || missing === 0n ? 0 : Number((missing * REGEN_MS + max - 1n) / max);
  const percent = max === 0n ? 0 : Number((now * 1000n) / max) / 10;
  return { max, now, reserved: held, available, missing, perHour, perDay, msToFull, percent };
}

// Mana an account will have after waiting `ms` milliseconds (capped at its most).
export function manaAfter(g, ms) {
  const wait = BigInt(Math.max(0, Math.floor(ms)));
  const next = g.now + (g.max * wait) / REGEN_MS;
  return next > g.max ? g.max : next;
}

// How long until `need` rc is free to use. 0 if it is free now; null if it never will be
// (the action costs more than the account's most Mana: it needs more KOIN).
export function waitFor(g, need) {
  const n = toRc('cost', need);
  if (n <= g.available) return 0;
  if (n > g.max) return null;
  // Mana held for a pending transaction is free again at most 60 blocks (about 3 minutes) later.
  const short = n - g.now;
  const regen = short <= 0n ? 0 : Number((short * REGEN_MS + g.max - 1n) / g.max);
  return g.reserved > 0n ? Math.max(regen, HELD_MS) : regen;
}

// How many times an action costing `cost` rc fits in `available` rc now (0 for a cost of 0 is avoided:
// a cost must be more than 0).
export function timesNow(available, cost) {
  const c = toRc('cost', cost);
  if (c === 0n) throw new TypeError('cost must be more than 0');
  return toRc('available', available) / c;
}

// How many times a day an action can be done for ever with `koin` rc of KOIN (Mana comes back by
// itself, so this is the steady rate, not counting what is in the tank now).
export function timesPerDay(koin, cost) {
  const c = toRc('cost', cost);
  if (c === 0n) throw new TypeError('cost must be more than 0');
  return (toRc('KOIN', koin) * DAY_MS) / REGEN_MS / c;
}

// KOIN (rc) needed to do an action `count` times every day, for ever: the Mana a day, times 5 days.
export function koinFor(cost, count) {
  const perDay = toRc('cost', cost) * BigInt(Math.max(0, Math.floor(count)));
  return (perDay * REGEN_MS) / DAY_MS;
}

// 93_784_000 -> "1 day 2 h"; 125_000 -> "2 min"; 0 -> "now". Plain words, two units at most.
export function formatWait(ms) {
  if (ms === null || ms === undefined) return 'never (needs more KOIN)';
  if (!Number.isFinite(ms) || ms <= 0) return 'now';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const restMin = minutes % 60;
  if (hours < 24) return restMin ? `${hours} h ${restMin} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const restH = hours % 24;
  const d = `${days} day${days === 1 ? '' : 's'}`;
  return restH ? `${d} ${restH} h` : d;
}
