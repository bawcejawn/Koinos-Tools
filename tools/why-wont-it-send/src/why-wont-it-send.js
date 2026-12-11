// Why won't it send? (item 113): checks the usual reasons a send fails or seems stuck, for one address.
// Runs in Node.js 22+ and in the browser. READ ONLY: every read goes through the starter kit's client
// (tools/kit/src/chain-read.js), which refuses anything that writes.
//
// What it reads: KOIN balance, Mana now (chain.get_account_rc), Mana held for waiting transactions
// (mempool.get_reserved_account_rc), the account's nonce in the last block (chain.get_account_nonce) and
// the highest nonce waiting in the mempool (mempool.get_pending_nonce). From those it says, in plain words:
//  - whether a transaction is waiting for a block (pending nonce above the chain nonce),
//  - whether Mana is held back for waiting transactions (about 60 blocks, even after they land),
//  - whether there is enough Mana for a send, and how long until there is,
//  - how much KOIN can move now (KOIN used as Mana cannot move until it refills).
//
// Koinos has no "cancel" for a waiting transaction: it goes into a block, or the node drops it (the mempool's
// default is after 120 seconds). So the page shows what is waiting and when it is safe to send again.

import { addressBytes, formatUnits, ChainError, base64urlToBytes, readFields } from '../../kit/src/chain-read.js';
import { gauge, manaAfter } from '../../mana-calculator/src/mana.js';

export const DROP_SECONDS = 120; // koinos-mempool TRANSACTION_EXPIRATION_DEFAULT (src/koinos_mempool.cpp)
export const HOLD_BLOCKS = 60; // Mana stays held about 60 blocks after a waiting transaction lands (fast-tx research)
export const BLOCK_SECONDS = 3;
export const PENDING_LIMIT = 10; // waiting transactions per account (fast-tx research, error -206)
export const FALLBACK_SEND_RC = 5_000_000n; // 0.05 KOIN: used only when the measured cost list did not load

// A nonce is a value_type message with uint64_value (field 5) in base64url: "KAE=" is 1. Absent = none.
export function decodeNonce(encoded) {
  if (encoded === undefined || encoded === null || encoded === '') return null;
  const bad = () => new ChainError('The node sent back a nonce this page does not understand.', 'bad-answer');
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(encoded)) throw bad();
  let fields;
  try {
    const bytes = base64urlToBytes(encoded);
    if (bytes[0] !== 0x28) throw bad();
    fields = readFields(bytes);
  } catch {
    throw bad();
  }
  const v = fields[5]?.[0];
  if (typeof v !== 'bigint' || Object.keys(fields).length !== 1) throw bad();
  return v;
}
const nonceOf = (answer) => decodeNonce(answer?.nonce);
const rcOf = (answer, field = 'rc') => {
  const v = String(answer?.[field] ?? '0');
  if (!/^\d{1,20}$/.test(v)) throw new ChainError('The node sent back a number this page does not understand.', 'bad-answer');
  return BigInt(v);
};

/**
 * Reads everything for one address. reader: createReader(...) from the kit.
 * Returns { address, koin, mana, reserved, chainNonce, pendingNonce (BigInt | null), mempool (bool: answered) }.
 */
export async function readSendState(reader, address) {
  await addressBytes(address); // a plain-words error for a typo, before any request
  const a = String(address).trim();
  if (!reader.koin) throw new Error('This network has no known KOIN contract.');
  const optional = (p) => p.then((v) => ({ ok: true, v }), () => ({ ok: false, v: null }));
  const [koin, mana, nonce, reserved, pending] = await Promise.all([
    reader.balanceOf(reader.koin, a),
    reader.accountRc(a),
    reader.call('chain.get_account_nonce', { account: a }),
    optional(reader.call('mempool.get_reserved_account_rc', { account: a })),
    optional(reader.call('mempool.get_pending_nonce', { payee: a })),
  ]);
  return {
    address: a,
    koin,
    mana,
    reserved: reserved.ok ? rcOf(reserved.v) : 0n,
    chainNonce: nonceOf(nonce) ?? 0n,
    pendingNonce: pending.ok ? nonceOf(pending.v) : null,
    mempool: reserved.ok && pending.ok,
  };
}

/** The cost of a KOIN send from the Mana calculator's measured list (rc), or null when it is missing or odd. */
export function sendCostFrom(costsFile) {
  const row = Array.isArray(costsFile?.costs) ? costsFile.costs.find((c) => c?.kind === 'koin-transfer') : null;
  const v = row?.high ?? row?.median;
  return Number.isSafeInteger(v) && v > 0 && v < 1e10 ? BigInt(v) : null;
}

const HOUR = 3_600_000;
/** Satoshi -> KOIN text with at most 4 decimals (rounded down). */
export const koinText = (sats) => formatUnits(sats, 8).replace(/(\.\d{0,4})\d*$/, '$1').replace(/\.0*$/, '').replace(/(\.\d*?)0+$/, '$1');
function waitText(ms) {
  if (ms <= 60_000) return 'about a minute';
  if (ms < HOUR) return `about ${Math.ceil(ms / 60_000)} minutes`;
  if (ms < 48 * HOUR) return `about ${Math.ceil(ms / HOUR)} hours`;
  return `about ${Math.ceil(ms / (24 * HOUR))} days`;
}

/**
 * What the numbers mean. state: from readSendState. sendCost: rc a KOIN send needs (BigInt) or null.
 * Returns { verdict: 'waiting' | 'blocked' | 'unknown' | 'ok', title, findings: [{ id, level, title, says }], waiting (count),
 *   canSend (BigInt: KOIN that can move now, in satoshi), gauge }.
 */
export function diagnose(state, { sendCost = null } = {}) {
  const g = gauge({ koin: state.koin, mana: state.mana, reserved: state.reserved });
  const findings = [];
  const add = (id, level, title, says) => findings.push({ id, level, title, says });
  const waiting = state.pendingNonce !== null && state.pendingNonce > state.chainNonce ? Number(state.pendingNonce - state.chainNonce) : 0;
  const cost = sendCost ?? FALLBACK_SEND_RC;

  if (waiting > 0) {
    add('waiting', 'warn', `${waiting === 1 ? 'A send is' : `${waiting} sends are`} waiting for a block`,
      `Koinos has no cancel button. A waiting send goes into a block within seconds, or the node drops it after about ${DROP_SECONDS / 60} minutes. Do not send it again yet: watch this page until it says clear.`);
    if (waiting >= PENDING_LIMIT) add('limit', 'bad', `${PENDING_LIMIT} sends waiting: the most allowed`, 'The node refuses an 11th until a block takes some. Nothing more can be sent for a moment.');
  }
  if (state.reserved > 0n) {
    add('held', 'warn', 'Mana is held for waiting sends',
      `Mana is set aside for sends that are waiting or just landed. It comes back about ${HOLD_BLOCKS} blocks (about ${Math.round((HOLD_BLOCKS * BLOCK_SECONDS) / 60)} minutes) after they land.`);
  }
  if (!state.mempool) {
    add('no-mempool', 'warn', 'Waiting sends could not be checked', 'The node did not answer about waiting sends, so this page can\'t say nothing is waiting. If you sent something in the last few minutes, wait and check your wallet\'s history before sending again. The Mana numbers are still right.');
  }
  if (state.koin === 0n) {
    add('no-koin', 'bad', 'No KOIN, so no Mana', 'Every send needs Mana, and Mana comes from KOIN in this address. Get a little KOIN first, or use an app that pays Mana for you.');
  } else if (g.available < cost) {
    const ms = msUntil(g, cost);
    add('low-mana', 'bad', 'Not enough Mana for a send right now',
      `A KOIN send usually needs up to ${koinText(cost)} KOIN of Mana, and this address has ${koinText(g.available)} free. ${Number.isFinite(ms) && state.reserved === 0n ? `It refills by itself in ${waitText(ms)}.` : 'Wait for held Mana to come back, or add KOIN.'}`);
  }
  const canSend = g.available < state.koin ? g.available : state.koin;
  if (state.koin > 0n && g.now < g.max) {
    add('koin-as-mana', 'info', 'Some KOIN is busy as Mana',
      'KOIN used as Mana cannot be sent until the Mana refills. Sending more gives the error "insufficient mana for transfer".');
  }

  const blocked = findings.some((f) => f.level === 'bad');
  // Never "clear" without having checked for waiting sends (audit AB-131): that is its own, unknown answer.
  const verdict = waiting > 0 || (state.reserved > 0n && !blocked) ? 'waiting' : blocked ? 'blocked' : !state.mempool ? 'unknown' : 'ok';
  const title = verdict === 'ok'
    ? 'Clear: nothing is waiting and there is Mana. A send should go through now.'
    : verdict === 'waiting'
      ? 'Something is still waiting. Wait before sending again.'
      : verdict === 'unknown'
        ? 'There is Mana for a send, but waiting sends could not be checked. Make sure nothing is still on its way before sending again.'
        : 'A send would fail right now.';
  if (verdict === 'ok') add('clear', 'good', 'Safe to send', 'Nothing is waiting and this address has Mana for a send. If it still fails, check the wallet steps below.');
  return { verdict, title, findings, waiting, canSend, gauge: g, sendCost: cost };
}

/** How many ms until `need` rc of Mana is free, at the account's refill speed (Infinity with no KOIN). */
export function msUntil(g, need) {
  if (g.available >= need) return 0;
  if (g.max === 0n) return Infinity;
  let lo = 0;
  let hi = 5 * 24 * HOUR;
  if (manaAfter(g, hi) - g.reserved < need) return Infinity;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (manaAfter(g, mid) - g.reserved >= need) hi = mid; else lo = mid;
  }
  return hi;
}

