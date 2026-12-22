// The airdrop plan: who gets how much, split into transactions. Pure functions, no node calls,
// except checking each address's checksum (Web Crypto) and, optionally, whether it is a contract.
//
// Amounts are exact: whole token units as BigInt "satoshi" (the token's smallest unit), never floats.

import { addressBytes } from '../../upgrade-transparency/src/upgrades.js';
import { validateFile as validateHoldersFile } from '../../token-holders/src/holders.js';

export const UINT64_MAX = 2n ** 64n - 1n;

export const LIMITS = Object.freeze({
  recipients: 2000, // per airdrop (keeps wallet popups and Mana reasonable)
  listBytes: 1_000_000, // a pasted or uploaded list
  // Transfers per transaction. One transaction may use at most the chain's compute limit per block:
  // on the local test chain a KCS-4 transfer is about 1.3M compute, so 76 fit. 40 leaves room for
  // tokens whose transfer costs more. The sender halves it when the dry run says it is too big.
  batch: 40,
  minBatch: 5,
});

// "1.5" with 8 decimals -> 150000000n. Refuses anything that is not a plain positive number with at
// most `decimals` digits after the point (no 1e5, no commas, no minus).
export function parseAmount(text, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) throw new Error('the token has an unusual number of decimals');
  const s = String(text ?? '').trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`"${s.slice(0, 40)}" is not an amount (use digits and one dot, like 12.5)`);
  const [, whole, frac = ''] = m;
  if (frac.length > decimals) throw new Error(`"${s}" has more than ${decimals} digits after the dot`);
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (value <= 0n) throw new Error('the amount must be more than 0');
  if (value > UINT64_MAX) throw new Error(`"${s}" is too large`);
  return value;
}

// 150000000n with 8 decimals -> "1.5".
export function formatAmount(value, decimals) {
  const v = BigInt(value);
  const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 30 ? decimals : 0;
  if (d === 0) return v.toString();
  const s = v.toString().padStart(d + 1, '0');
  const frac = s.slice(-d).replace(/0+$/, '');
  return frac ? `${s.slice(0, -d)}.${frac}` : s.slice(0, -d);
}

/**
 * A pasted or uploaded list -> recipients. One recipient per line: "address, amount".
 * Commas, semicolons, tabs or spaces separate the two. Lines starting with # are notes. A first line
 * that names the columns ("address,amount") is skipped. A line with only an address gets
 * `sameAmount` (when given). Every address's checksum is checked, so a typo is caught here.
 * Returns { rows: [{ line, address, amount }], errors: [{ line, text, why }] }.
 * The same address twice is an error (it is easy to pay someone twice by accident).
 */
export async function parseRecipients(text, { decimals, sameAmount = null, exclude = [] } = {}) {
  const raw = String(text ?? '');
  if (raw.length > LIMITS.listBytes) throw new Error(`The list is too long (more than ${LIMITS.listBytes / 1_000_000} MB).`);
  const fixed = sameAmount === null || sameAmount === undefined || String(sameAmount).trim() === '' ? null : parseAmount(sameAmount, decimals);
  const skip = new Set(exclude);
  const rows = [];
  const errors = [];
  const seen = new Map();
  const lines = raw.replace(/^﻿/, '').split(/\r?\n/);
  for (const [i, original] of lines.entries()) {
    const line = i + 1;
    const t = original.trim();
    if (!t || t.startsWith('#')) continue;
    const parts = t.split(/[\s,;]+/).filter(Boolean);
    if (rows.length === 0 && errors.length === 0 && /^"?address"?$/i.test(parts[0])) continue; // header
    const bad = (why) => errors.push({ line, text: t.slice(0, 80), why });
    const address = parts[0].replace(/^"|"$/g, '');
    if (parts.length > 2) {
      bad('more than an address and an amount on one line');
      continue;
    }
    try {
      await addressBytes(address);
    } catch (error) {
      bad(String(error.message));
      continue;
    }
    if (skip.has(address)) {
      bad('this address cannot get the airdrop (it is the sender or the token itself)');
      continue;
    }
    let amount;
    try {
      if (parts.length === 2) amount = parseAmount(parts[1].replace(/^"|"$/g, ''), decimals);
      else if (fixed !== null) amount = fixed;
      else throw new Error('no amount (add ", amount" or fill in "Same amount for everyone")');
    } catch (error) {
      bad(String(error.message));
      continue;
    }
    if (seen.has(address)) {
      bad(`the same address is already on line ${seen.get(address)}`);
      continue;
    }
    seen.set(address, line);
    rows.push({ line, address, amount });
  }
  if (rows.length > LIMITS.recipients) {
    errors.push({ line: rows[LIMITS.recipients].line, text: '', why: `more than ${LIMITS.recipients} recipients: split the airdrop into several` });
  }
  return { rows: rows.slice(0, LIMITS.recipients), errors };
}

/**
 * Holders of a token (from the token holders tool) -> recipients.
 *   holders: [{ address, balance }] (balance as a string or BigInt, in the HELD token's units)
 *   mode 'same':  everyone gets `amount` (already in the airdrop token's smallest units)
 *   mode 'share': `total` is split by how much each holds; shares round down, so the sum is at most total
 *   exclude: addresses to leave out (the sender, the token, contracts...)
 *   minBalance: holders with less than this (held token's units) are left out
 * Returns { rows, left: { excluded, small, zero, overLimit } }.
 */
export function fromHolders(holders, { mode, amount, total, exclude = [], minBalance = 0n, limit = LIMITS.recipients } = {}) {
  const skip = new Set(exclude);
  const left = { excluded: 0, small: 0, zero: 0, overLimit: 0 };
  const kept = [];
  const once = new Set();
  for (const h of holders ?? []) {
    const balance = BigInt(h.balance);
    if (once.has(h.address)) continue; // a holder listed twice is paid once (AB-146)
    once.add(h.address);
    if (skip.has(h.address)) left.excluded += 1;
    else if (balance <= 0n) left.zero += 1;
    else if (balance < BigInt(minBalance)) left.small += 1;
    else kept.push({ address: h.address, balance });
  }
  kept.sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.address < b.address ? -1 : 1));
  if (kept.length > limit) {
    left.overLimit = kept.length - limit;
    kept.length = limit;
  }
  let rows;
  if (mode === 'same') {
    const a = BigInt(amount);
    if (a <= 0n || a > UINT64_MAX) throw new Error('the amount must be more than 0');
    rows = kept.map((h) => ({ address: h.address, amount: a }));
  } else if (mode === 'share') {
    const t = BigInt(total);
    if (t <= 0n || t > UINT64_MAX) throw new Error('the total must be more than 0');
    const sum = kept.reduce((s, h) => s + h.balance, 0n);
    rows = kept.map((h) => ({ address: h.address, amount: sum > 0n ? (t * h.balance) / sum : 0n }));
    const zeroed = rows.filter((r) => r.amount === 0n).length;
    left.zero += zeroed;
    rows = rows.filter((r) => r.amount > 0n);
  } else {
    throw new Error('pick how to split the airdrop');
  }
  return { rows: rows.map((r, i) => ({ line: i + 1, ...r })), left };
}

// Reads a holders file saved by the token holders tool (koinos-token-holders/1).
export function holdersFromFile(file) {
  const problems = validateHoldersFile(file);
  if (problems.length) throw new Error(`This is not a token holders file: ${problems[0]}`);
  // Audit AB-146: a file that lists one holder twice is broken; paying from it would pay them twice.
  const seen = new Set();
  for (const h of file.holders) {
    if (seen.has(h.address)) throw new Error(`This holders file lists ${h.address} twice. Make a fresh one.`);
    seen.add(h.address);
  }
  return { token: file.token, holders: file.holders.map((h) => ({ address: h.address, balance: h.balance })) };
}

// Splits recipients into transactions of `size` transfers each.
export function toBatches(rows, size = LIMITS.batch) {
  if (!Number.isInteger(size) || size < 1) throw new Error('batch size must be a whole number above 0');
  const batches = [];
  for (let i = 0; i < rows.length; i += size) batches.push(rows.slice(i, i + size));
  return batches;
}

export const totalOf = (rows) => rows.reduce((s, r) => s + BigInt(r.amount), 0n);

/**
 * A fingerprint of the plan (token, sender, chain, every row in order), so progress saved in the
 * browser is only reused for exactly the same airdrop. Hex sha256.
 */
export async function planId({ chainId, token, sender, rows }) {
  const text = JSON.stringify([chainId, token, sender, rows.map((r) => [r.address, String(r.amount)])]);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A CSV a person can keep: one line per recipient, with the transaction that paid them.
// results: [{ status, transactionId }] per batch (from sendAirdrop's progress).
export function reportCsv({ rows, batches, results = [], decimals, symbol }) {
  const cell = (v) => {
    const s = String(v ?? '');
    // A spreadsheet must never run a cell as a formula (CSV injection).
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const out = [['address', `amount (${symbol})`, 'batch', 'status', 'transaction'].map(cell).join(',')];
  let i = 0;
  for (const [b, batch] of batches.entries()) {
    for (const r of batch) {
      const res = results[b] ?? {};
      out.push([r.address, formatAmount(r.amount, decimals), b + 1, res.status ?? 'not sent', res.transactionId ?? ''].map(cell).join(','));
      i += 1;
    }
  }
  if (i !== rows.length) throw new Error('the report does not match the list');
  return `${out.join('\n')}\n`;
}
