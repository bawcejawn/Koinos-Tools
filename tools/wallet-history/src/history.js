// Wallet activity history: what happened to a Koinos address, newest first, in plain words.
// "You sent 5 KOIN to KoinDX", "You received 20 VHP", "You swapped 10 KOIN for 300 KAN",
// "You allowed 1abc… to spend all of your KOIN", "Failed: nothing changed".
//
// It is NOT a block explorer: it tells the story from the wallet's side, and links to the
// explorers and the transaction explainer for the full details of one transaction.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. It reads
// with the read-only helpers of the other tools (upgrade-transparency's rpc for history, transactions
// and blocks; the wallet scanner for token names), each refusing any method not on its read list.
// No koilib and no dependencies: the same file runs in Node 22+ and in the browser.
//
// Everything read from the chain (symbols, names, event data) is data: pages show it with
// textContent only. Token events are read with the token standard's fixed layout (KCS-4), never
// with an ABI from the chain.

import { findMethod, normalizeAbi, validateRegistry } from '../../abi-registry/src/abi.js';
import {
  KNOWN_APPS, MAINNET_CHAIN_ID, UNLIMITED, buildKnowledge, checkFiles, formatAmount, readTokenInfo,
} from '../../wallet-scanner/src/scanner.js';
import { checkToken } from '../../token-list/src/token-list.js';
import {
  addressBytes, base58Encode, base64ToBytes, decodeFields, mapLimit, rpc,
} from '../../upgrade-transparency/src/upgrades.js';

export { MAINNET_CHAIN_ID, UNLIMITED };

export const LIMITS = Object.freeze({
  pageSize: 25, // history entries per "Load older"
  maxPageSize: 100,
  events: 200, // events read per transaction
  operations: 50,
  csvRows: 5000,
  timeoutMs: 15_000,
});

// Mainnet system tokens (the same addresses as the wallet scanner and the token list).
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';

// Explorers we link to instead of building another one (Carl, 2026-12-05).
export const EXPLORERS = Object.freeze([
  Object.freeze({ name: 'KoinosScan', tx: (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`, address: (a) => `https://koinosscan.com/address/${encodeURIComponent(a)}` }),
]);

const TX_ID = /^0x1220[0-9a-f]{64}$/;
const isAddressText = (v) => typeof v === 'string' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v);
const short = (a) => (isAddressText(a) ? `${a.slice(0, 5)}…${a.slice(-4)}` : String(a ?? '?'));

// ---- reading ----

function bigintOf(value) {
  try {
    const n = BigInt(value ?? 0);
    return n >= 0n ? n : 0n;
  } catch {
    return 0n;
  }
}

// One token event's fields, by the token standard's layout. Returns null when it is not readable.
//   transfer_event: from (1), to (2), value (3)    mint_event: to (1), value (2)
//   burn_event:     from (1), value (2)            approve_event: owner (1), spender (2), value (3)
export function decodeTokenEvent(name, data) {
  // Most tokens name their events "token.transfer_event"; some leave off "_event" ("token.transfer"),
  // and some use their own prefix ("punkskoincontract.transfer_event"). Only the last part counts.
  const kind = String(name ?? '').split('.').pop().replace(/_event$/, '').concat('_event');
  if (!['transfer_event', 'mint_event', 'burn_event', 'approve_event'].includes(kind)) return null;
  let f;
  try {
    f = decodeFields(base64ToBytes(data ?? ''));
  } catch {
    return null;
  }
  // The last copy of a field counts, as in the contract's own decoder.
  const addr = (n) => {
    const b = f[n]?.at(-1);
    return b instanceof Uint8Array && b.length === 25 ? base58Encode(b) : null;
  };
  const num = (n) => {
    const v = f[n]?.[f[n].length - 1];
    return typeof v === 'bigint' && v <= UNLIMITED ? v : null;
  };
  let out;
  if (kind === 'transfer_event') out = { kind: 'transfer', from: addr(1), to: addr(2), value: num(3) };
  else if (kind === 'mint_event') out = { kind: 'mint', to: addr(1), value: num(2) };
  else if (kind === 'burn_event') out = { kind: 'burn', from: addr(1), value: num(2) };
  else out = { kind: 'approve', owner: addr(1), spender: addr(2), value: num(3) };
  if (out.value === null) return null;
  for (const k of ['from', 'to', 'owner', 'spender']) if (k in out && !out[k]) return null;
  return out;
}

// One account history entry -> a plain item. Unknown shapes become { kind: 'unknown' }.
export function readEntry(entry) {
  const seq = bigintOf(entry?.seq_num);
  const trx = entry?.trx;
  if (trx?.transaction) {
    const t = trx.transaction;
    const r = trx.receipt ?? {};
    const header = t.header ?? {};
    const ops = (Array.isArray(t.operations) ? t.operations : []).slice(0, LIMITS.operations).map((op) => {
      // args (base64, capped) lets other tools read a call's details, like a transfer's memo (pay links).
      if (op?.call_contract) return { kind: 'call', contract: String(op.call_contract.contract_id ?? ''), entryPoint: Number(op.call_contract.entry_point ?? 0) >>> 0, args: typeof op.call_contract.args === 'string' ? op.call_contract.args.slice(0, 4096) : '' };
      if (op?.upload_contract) return { kind: 'upload', contract: String(op.upload_contract.contract_id ?? '') };
      if (op?.set_system_call || op?.set_system_contract) return { kind: 'system' };
      return { kind: 'other' };
    });
    return {
      seq,
      kind: 'tx',
      id: TX_ID.test(String(t.id ?? '')) ? t.id : null,
      payer: isAddressText(header.payer) ? header.payer : null,
      payee: isAddressText(header.payee) ? header.payee : null,
      reverted: r.reverted === true,
      rcUsed: bigintOf(r.rc_used),
      operations: ops,
      events: (Array.isArray(r.events) ? r.events : []).slice(0, LIMITS.events).map((e) => ({
        source: String(e?.source ?? ''),
        name: String(e?.name ?? ''),
        data: e?.data ?? '',
        impacted: Array.isArray(e?.impacted) ? e.impacted.map(String) : [],
      })),
    };
  }
  const block = entry?.block;
  if (block?.header || block?.receipt) {
    const r = block.receipt ?? {};
    return {
      seq,
      kind: 'block',
      id: TX_ID.test(String(r.id ?? '')) ? r.id : null,
      height: bigintOf(block.header?.height ?? r.height),
      time: Number(block.header?.timestamp ?? 0) || null,
      producer: isAddressText(block.header?.signer) ? block.header.signer : null,
      events: (Array.isArray(r.events) ? r.events : []).slice(0, LIMITS.events).map((e) => ({
        source: String(e?.source ?? ''), name: String(e?.name ?? ''), data: e?.data ?? '', impacted: Array.isArray(e?.impacted) ? e.impacted.map(String) : [],
      })),
    };
  }
  return { seq, kind: 'unknown' };
}

/**
 * One page of an address's history, newest first. before = the seq number to start below (from the
 * previous page's next), or null for the newest. Returns { items, next } where next is null when
 * there is nothing older. Throws a plain message when the node has no account history.
 */
// Node answers on the first page that do NOT mean "no account history": a busy node, a limit, a
// bad page number. Any other error there means the node does not serve account history (real nodes
// word that in different ways), so the plain message is shown.
export const NOT_NO_HISTORY = /rate|too many|limit|busy|overload|try again|seq_num|timeout|timed out/i;

export async function readHistoryPage(url, address, { before = null, limit = LIMITS.pageSize, ...options } = {}) {
  await addressBytes(address);
  const size = Math.max(1, Math.min(LIMITS.maxPageSize, Number(limit) || LIMITS.pageSize));
  if (before !== null && bigintOf(before) < 0n) return { items: [], next: null };
  const params = { address, limit: size, ascending: false, irreversible: false };
  if (before !== null) params.seq_num = bigintOf(before).toString();
  let answer;
  try {
    answer = await rpc(url, 'account_history.get_account_history', params, options);
  } catch (error) {
    const message = String(error?.message ?? error);
    // Only an error on the first page can mean the node keeps no history; a busy node or a limit is
    // shown in the node's own words, and so is any error on an older page.
    if (before === null && /the node said/.test(message) && !NOT_NO_HISTORY.test(message)) {
      throw new Error('This node does not keep account history, so it cannot show activity. Pick another node.');
    }
    throw error;
  }
  const values = Array.isArray(answer?.values) ? answer.values : [];
  const items = values.map(readEntry);
  const lowest = items.reduce((low, i) => (low === null || i.seq < low ? i.seq : low), null);
  const next = values.length < size || lowest === null || lowest === 0n ? null : lowest - 1n;
  return { items, next };
}

/**
 * Adds { time (ms), height } to each transaction item, with two batched reads (the transactions'
 * blocks, then those blocks' headers). Items the node cannot place keep time null.
 */
export async function addTimes(url, items, options = {}) {
  const ids = [...new Set(items.filter((i) => i.kind === 'tx' && i.id && !i.time).map((i) => i.id))];
  if (!ids.length) return items;
  // A transaction can be listed in more than one block (forks that lost): ask for all of them and
  // use the one the node has.
  let blocksOf = new Map();
  try {
    const t = await rpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: ids }, options);
    for (const x of t.transactions ?? []) {
      const id = x?.transaction?.id;
      const list = (Array.isArray(x?.containing_blocks) ? x.containing_blocks : []).filter((b) => TX_ID.test(String(b))).slice(0, 4);
      if (TX_ID.test(String(id)) && list.length) blocksOf.set(id, list);
    }
  } catch {
    blocksOf = new Map();
  }
  const blocks = [...new Set([...blocksOf.values()].flat())];
  const when = new Map();
  if (blocks.length) {
    try {
      const b = await rpc(url, 'block_store.get_blocks_by_id', { block_ids: blocks, return_block: true, return_receipt: false }, options);
      for (const item of b.block_items ?? []) {
        const time = Number(item?.block?.header?.timestamp ?? 0);
        when.set(String(item?.block_id ?? item?.block?.id ?? ''), { time: time > 0 ? time : null, height: bigintOf(item?.block_height ?? item?.block?.header?.height) });
      }
    } catch {
      // times stay unknown; the history still shows
    }
  }
  for (const i of items) {
    const w = (blocksOf.get(i.id) ?? []).map((b) => when.get(b)).find(Boolean);
    if (w) {
      i.time = w.time;
      i.height = w.height;
    }
  }
  return items;
}

// ---- what we know about addresses and tokens ----

/**
 * Reads the ABI registry from this site (or a copy of it), for function NAMES only: nothing here
 * decodes arguments. A damaged registry or ABI file is left out and named in notes.
 * Returns { registry, abis, notes }.
 */
export async function loadAbiNames(base = 'https://koinos-tools.pages.dev/', { fetchFn = globalThis.fetch } = {}) {
  const get = async (path) => {
    const res = await fetchFn(new URL(path, base).href, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  let registry;
  try {
    registry = await get('abi-registry/registry.json');
  } catch (e) {
    return { registry: null, abis: {}, notes: [`Could not read the ABI registry (${String(e?.message ?? e).slice(0, 80)}), so function names are not shown.`] };
  }
  if (validateRegistry(registry).length) return { registry: null, abis: {}, notes: ['The ABI registry could not be used (it is damaged).'] };
  const abis = {};
  const notes = [];
  const used = new Set((registry.contracts ?? []).map((c) => c.abi));
  await Promise.all(registry.abis.filter((a) => used.has(a.id)).map(async (a) => {
    try {
      abis[a.id] = await get(`abi-registry/${a.file}`);
    } catch (e) {
      notes.push(`Could not read the ABI ${a.id} (${String(e?.message ?? e).slice(0, 80)}).`);
    }
  }));
  return { registry, abis, notes };
}

/**
 * The lookups a description needs. files = { tokenList, sourceIndex, watchlist } (the wallet
 * scanner's loadSiteFiles), registry/abis = the ABI registry (for function names only), book =
 * [{ address, label }] from the person's own address book (names they gave, shown as "label").
 * chain = { url, ...options } to read token symbols that are not on the list, or null (offline).
 */
export function makeContext({ chainId = MAINNET_CHAIN_ID, files = {}, notes = [], registry = null, abis = {}, book = [], chain = null } = {}) {
  const checked = checkFiles(files);
  const knowledge = buildKnowledge({ chainId, ...checked.files, apps: KNOWN_APPS, notes: [...notes, ...checked.notes] });
  const methods = new Map(); // address -> normalized ABI (registry contracts only, checked files)
  if (registry && registry.chainId === chainId && validateRegistry(registry).length === 0) {
    for (const c of registry.contracts ?? []) {
      try {
        if (abis[c.abi]) methods.set(c.address, normalizeAbi(abis[c.abi]));
      } catch {
        knowledge.notes.push(`The ABI for ${c.name} could not be used (it is damaged).`);
      }
    }
  }
  const labels = new Map();
  for (const e of Array.isArray(book) ? book : []) {
    if (isAddressText(e?.address) && typeof e.label === 'string' && e.label.trim()) labels.set(e.address, e.label.trim().slice(0, 60));
  }
  return { chainId, knowledge, methods, labels, chain, tokens: new Map() };
}

// What to call an address: the person's own label first, then the site's lists, else short form.
export function nameOf(ctx, address, owner) {
  if (address === owner) return 'you';
  const label = ctx.labels.get(address);
  if (label) return `${label} (${short(address)})`;
  const known = ctx.knowledge.names.get(address);
  if (known) return known;
  return short(address);
}

// { symbol, decimals, check } of a token, from the list, else the chain (cached per context).
export function tokenOf(ctx, address) {
  if (!ctx.tokens.has(address)) {
    ctx.tokens.set(address, (async () => {
      const entry = ctx.knowledge.tokenList?.tokens.find((t) => t.address === address);
      let info = entry ? { symbol: entry.symbol, decimals: entry.decimals, name: entry.name } : null;
      let said;
      if (!info && ctx.chain?.url) {
        try {
          const read = await readTokenInfo(ctx.chain.url, address, ctx.chain);
          said = read.symbol; // compared as the chain gave it: a "?" would hide a look-alike letter
          info = { symbol: String(read.symbol ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 16) || '?', decimals: Number(read.decimals), name: String(read.name ?? '').slice(0, 60) };
        } catch {
          info = null;
        }
      }
      const check = ctx.knowledge.tokenList ? checkToken(ctx.knowledge.tokenList, { address, symbol: said ?? info?.symbol }) : null;
      return { address, symbol: info?.symbol ?? null, name: info?.name ?? null, decimals: Number.isInteger(info?.decimals) ? info.decimals : null, check };
    })());
  }
  return ctx.tokens.get(address);
}

export function amountWords(value, token) {
  const sym = token?.symbol ?? 'tokens';
  if (value === UNLIMITED) return `all of your ${sym} (no limit)`;
  if (token?.decimals === null || token?.decimals === undefined) return `${value} units of ${sym}`;
  return `${formatAmount(value, token.decimals)} ${sym}`;
}

const isFake = (token) => token?.check?.status === 'known-lookalike' || token?.check?.status === 'lookalike';

// ---- describing one item from the wallet's side ----

/** Same-token moves added together, in the order they first appear: [{ token, amount }]. */
export function sumByToken(moves) {
  const by = new Map();
  for (const m of moves) {
    const key = m.token?.address ?? m.token;
    const t = by.get(key) ?? { token: m.token, amount: 0n };
    t.amount += m.amount;
    by.set(key, t);
  }
  return [...by.values()];
}

/**
 * What a trade really changed, per token: a swap split over two routes, a fee taken on the way or change handed
 * back all move the same token more than once. moves = [{ direction, token, amount }].
 * Returns { outs, ins } = [{ token, amount }], with tokens that ended even left out.
 */
export function netMoves(moves) {
  const signed = sumByToken(moves.map((m) => ({ token: m.token, amount: m.direction === 'out' ? -m.amount : m.amount })));
  return {
    outs: signed.filter((t) => t.amount < 0n).map((t) => ({ token: t.token, amount: -t.amount })),
    ins: signed.filter((t) => t.amount > 0n),
  };
}

// Pool events (from mainnet receipts, 2026-12-06; the same layouts the liquidity positions tool reads).
export const POOL_EVENTS = Object.freeze({
  afp: 'pool.liquidity_event', // A Few Pools: { account = 1, ..., added = 7 }
  koindxMint: 'core.mint_event', // KoinDX: liquidity added { to = 1, amount0 = 2, amount1 = 3 }
  koindxBurn: 'core.burn_event', // KoinDX: liquidity taken out { from = 1, to = 2, amount0 = 3, amount1 = 4 }
});
export const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR'; // A Few Pools' pool contract (mainnet)

/**
 * 'added' | 'removed' | null: whether a transaction put money into a liquidity pool or took it out, from the
 * pools' own events. Any contract can name an event anything, so an event counts only when it comes from the right
 * contract and names `owner`: A Few Pools' pool contract, or a KoinDX pair that the owner's tokens went to or came
 * from in this same transaction (`partners`).
 */
export function liquidityAction(events, owner, partners = []) {
  const last = (f, n) => f[n]?.[f[n].length - 1];
  const who = (f, n) => {
    const v = last(f, n);
    return v instanceof Uint8Array ? base58Encode(v) : null;
  };
  for (const e of events ?? []) {
    const kdx = e?.name === POOL_EVENTS.koindxMint || e?.name === POOL_EVENTS.koindxBurn;
    if (e?.name !== POOL_EVENTS.afp && !kdx) continue;
    let f;
    try {
      f = decodeFields(base64ToBytes(e.data ?? ''));
    } catch {
      continue;
    }
    if (e.name === POOL_EVENTS.afp) {
      if (e.source !== AFP_POOL || who(f, 1) !== owner || last(f, 7) === undefined) continue;
      return last(f, 7) === 1n ? 'added' : 'removed';
    }
    if (!partners.includes(e.source)) continue;
    if (e.name === POOL_EVENTS.koindxMint && who(f, 1) === owner) return 'added';
    if (e.name === POOL_EVENTS.koindxBurn && who(f, 2) === owner) return 'removed';
  }
  return null;
}

/**
 * Plain words for one history item, from `owner`'s side. Returns
 * { title, lines: [text], level: 'ok'|'info'|'warning'|'danger', moves: [{ direction, token, amount, other }],
 *   mana (text or null), paidBy, failed, tags: [kind] }.
 */
export async function describe(item, owner, ctx) {
  const out = { title: '', lines: [], level: 'ok', moves: [], mana: null, paidBy: null, failed: false, tags: [] };
  const warn = (level, text) => {
    out.lines.push(text);
    const order = ['ok', 'info', 'warning', 'danger'];
    if (order.indexOf(level) > order.indexOf(out.level)) out.level = level;
  };

  if (item.kind === 'unknown') {
    out.title = 'Something we cannot read';
    out.level = 'info';
    return out;
  }

  if (item.kind === 'block') {
    out.tags.push('block');
    out.title = `Made block ${item.height}`;
    for (const e of item.events) {
      const ev = decodeTokenEvent(e.name, e.data);
      if (ev?.kind === 'mint' && ev.to === owner) out.moves.push({ direction: 'in', token: await tokenOf(ctx, e.source), amount: ev.value, other: null });
      if (ev?.kind === 'burn' && ev.from === owner) out.moves.push({ direction: 'out', token: await tokenOf(ctx, e.source), amount: ev.value, other: null });
    }
    const earned = out.moves.filter((m) => m.direction === 'in');
    const used = out.moves.filter((m) => m.direction === 'out');
    if (earned.length) out.title += `: earned ${earned.map((m) => amountWords(m.amount, m.token)).join(' and ')}`;
    if (used.length) out.title += `${earned.length ? ',' : ':'} used ${used.map((m) => amountWords(m.amount, m.token)).join(' and ')}`;
    return out;
  }

  // A transaction.
  const sender = item.payee ?? item.payer;
  const mine = sender === owner;
  if (item.payer && item.payer !== owner && mine) out.paidBy = item.payer;
  if (item.payer === owner && item.rcUsed > 0n) out.mana = formatAmount(item.rcUsed, 8);

  if (item.reverted) {
    out.failed = true;
    out.tags.push('failed');
    out.title = mine ? 'A transaction you sent failed' : 'A failed transaction';
    warn('warning', `It failed, so nothing changed${out.mana ? `, but it still used ${out.mana} Mana` : ''}.`);
    for (const op of item.operations) if (op.kind === 'call') out.lines.push(`It tried to call ${await callWords(ctx, op, owner)}.`);
    return out;
  }

  // Token events that touch the owner.
  const sent = [];
  const got = [];
  const approvals = [];
  for (const e of item.events) {
    const ev = decodeTokenEvent(e.name, e.data);
    if (!ev || !isAddressText(e.source)) continue;
    const touches = [ev.from, ev.to, ev.owner].includes(owner);
    if (!touches) continue;
    const token = await tokenOf(ctx, e.source);
    if (ev.kind === 'transfer' && ev.from === owner && ev.to !== owner) sent.push({ token, amount: ev.value, other: ev.to });
    else if (ev.kind === 'transfer' && ev.to === owner && ev.from !== owner) got.push({ token, amount: ev.value, other: ev.from });
    else if (ev.kind === 'mint' && ev.to === owner) got.push({ token, amount: ev.value, other: null, minted: true });
    else if (ev.kind === 'burn' && ev.from === owner) sent.push({ token, amount: ev.value, other: null, burned: true });
    else if (ev.kind === 'approve' && ev.owner === owner) approvals.push({ token, amount: ev.value, spender: ev.spender });
  }
  // Paying a friend and swapping in one transaction are two things: the payment is not part of the price.
  const payments = mine && got.length ? sent.filter((s) => isPlainSend(item, owner, s)) : [];
  const traded = sent.filter((s) => !payments.includes(s));
  if (!traded.length) payments.length = 0; // all that went out was sent to someone, and coins came in: a purchase
  for (const s of sent) out.moves.push({ direction: 'out', token: s.token, amount: s.amount, other: s.other, ...(payments.includes(s) ? { payment: true } : {}) });
  for (const g of got) out.moves.push({ direction: 'in', token: g.token, amount: g.amount, other: g.other });

  const calls = item.operations.filter((o) => o.kind === 'call');
  const app = calls.map((o) => ctx.labels.get(o.contract) ?? ctx.knowledge.names.get(o.contract)).find((n) => n && !/ token$/.test(n));
  const via = app ? ` on ${app}` : '';
  const list = (arr) => sumByToken(arr).map((m) => amountWords(m.amount, m.token)).join(' and ');

  const spent = payments.length ? traded : sent;
  const net = netMoves(out.moves.filter((m) => !m.payment));
  const pool = mine ? liquidityAction(item.events, owner, [...sent, ...got].map((m) => m.other).filter(Boolean)) : null;
  const burnKoin = sent.find((s) => s.burned && s.token.address === KOIN);
  const mintVhp = got.find((g) => g.minted && g.token.address === VHP);
  if (pool === 'added' && spent.length) {
    // Money put into a pool is not a payment to someone (walk-through, 2026-12-16: the tax report said "Sent").
    out.tags.push('liquidity', 'liquidity-in');
    out.title = `Put ${list(net.outs.length ? net.outs : spent)} into a pool${via}${net.ins.length ? ` (got ${list(net.ins)} back as pool shares)` : ''}`;
  } else if (pool === 'removed' && got.length) {
    out.tags.push('liquidity', 'liquidity-out');
    out.title = `Took ${list(net.ins.length ? net.ins : got)} out of a pool${via}${net.outs.length ? ` (gave back ${list(net.outs)} in pool shares)` : ''}`;
  } else if (burnKoin && mintVhp && sent.length === 1 && got.length === 1) {
    out.tags.push('burn');
    out.title = `Burned ${amountWords(burnKoin.amount, burnKoin.token)} for ${amountWords(mintVhp.amount, mintVhp.token)} (for block production)`;
  } else if (sent.length && got.length && mine) {
    out.tags.push('swap');
    if (net.outs.length && net.ins.length) {
      out.title = `Swapped ${list(net.outs)} for ${list(net.ins)}${via}`;
    } else {
      // A trade that starts and ends in the same token (arbitrage): say what it netted.
      const change = net.ins.length ? `gained ${list(net.ins)}` : net.outs.length ? `lost ${list(net.outs)}` : 'ended even';
      out.title = `Traded ${list(spent)} in a loop${via} and ${change}`;
    }
  } else if (sent.length) {
    out.tags.push('sent');
    const to = [...new Set(sent.map((s) => (s.burned ? null : s.other)).filter(Boolean))];
    if (sent.every((s) => s.burned)) {
      out.tags.push('token-burn');
      out.title = `Burned ${list(sent)}`;
    } else out.title = `Sent ${list(sent)} to ${to.length === 1 ? nameOf(ctx, to[0], owner) : `${to.length} addresses`}`;
    if (got.length) {
      // Someone else's transaction moved tokens both ways, like a trade bot or a limit order: say both halves.
      out.tags.push('exchange');
      out.title += ` and received ${list(got)}`;
    }
    if (!mine) out.tags.push('by-others');
    if (!mine) warn('warning', `You did not send this transaction: ${sender ? nameOf(ctx, sender, owner) : 'another account'} did, using an allowance you gave.`);
  } else if (got.length) {
    out.tags.push('received');
    const from = [...new Set(got.map((g) => (g.minted ? null : g.other)).filter(Boolean))];
    out.title = `Received ${list(got)}${from.length === 1 ? ` from ${nameOf(ctx, from[0], owner)}` : from.length > 1 ? ` from ${from.length} addresses` : ''}${got.every((g) => g.minted) ? ' (newly created)' : ''}`;
  }

  if (payments.length) {
    const to = [...new Set(payments.map((s) => s.other))];
    out.title += `, and sent ${list(payments)} to ${to.length === 1 ? nameOf(ctx, to[0], owner) : `${to.length} addresses`}`;
  }

  // A gift (gift links: a transfer whose memo is "gift:<note>"): say so, and show the giver's note.
  if (out.tags.includes('received') || out.tags.includes('sent')) {
    // only a gift call whose token really moved, between the same two wallets, in the same direction
    const matching = (op, g) => out.moves.find((m) => m.token.address === op.contract
      && ((m.direction === 'in' && g.to === owner && m.other === g.from) || (m.direction === 'out' && g.from === owner && m.other === g.to)));
    const found = calls.map((op) => ({ g: giftTransfer(op), op })).find(({ g, op }) => g && matching(op, g));
    if (found) {
      const move = matching(found.op, found.g);
      out.tags.push('gift');
      out.title = `🎁 ${out.title.replace(/^Received /, 'Gift of ').replace(/^Sent /, 'Sent a gift of ')}`;
      if (found.g.note) out.lines.unshift(`Note: “${found.g.note}”`);
      if (move.direction === 'in' && move.token.check && move.token.check.status !== 'verified' && !isFake(move.token)) {
        warn('warning', 'This gift is in a token that is not verified: it may be worthless. Never follow links in its note.');
      }
    }
  }

  for (const a of approvals) {
    out.tags.push('approval');
    if (a.amount !== 0n) out.tags.push('gave-approval');
    const who = nameOf(ctx, a.spender, owner);
    const text = a.amount === 0n
      ? `Cancelled the allowance ${who} had on your ${a.token.symbol ?? 'tokens'}`
      : `Allowed ${who} to spend ${amountWords(a.amount, a.token)}`;
    if (!out.title) out.title = text;
    else out.lines.push(`${text}.`);
    const knownSpender = ctx.labels.has(a.spender) || ctx.knowledge.names.has(a.spender);
    if (a.amount === UNLIMITED) warn('warning', 'An unlimited allowance stays until you cancel it. Check it in the allowance checker.');
    else if (a.amount !== 0n && !knownSpender) warn('info', 'An allowance stays until it is used up or cancelled. Check it in the allowance checker.');
  }

  for (const m of out.moves) {
    if (isFake(m.token)) {
      const real = m.token.check.real ?? m.token.check.lookalike;
      warn('danger', `${m.token.symbol ?? 'This token'} here is a copy, not the real ${real?.symbol ?? 'token'}. It is likely worthless.`);
    }
  }
  if (got.some((g) => !g.minted && g.other && !mine) && got.some((g) => g.token.check && g.token.check.status !== 'verified' && !isFake(g.token))) {
    warn('info', 'Someone sent you a token that is not verified. Unasked-for tokens are often bait: do not visit links in their names.');
  }

  if (!out.title) {
    const ups = item.operations.filter((o) => o.kind === 'upload');
    if (ups.length) {
      out.tags.push('upload');
      out.title = ups.some((u) => u.contract === owner) ? 'Put contract code on this account' : `Uploaded contract code to ${nameOf(ctx, ups[0].contract, owner)}`;
      warn('info', 'This changes what code runs at that address.');
    } else if (calls.length && mine) {
      out.tags.push('call');
      const words = [];
      for (const op of calls.slice(0, 3)) words.push(await callWords(ctx, op, owner));
      out.title = `Used ${words.join(', ')}${calls.length > 3 ? ` and ${calls.length - 3} more` : ''}`;
    } else if (item.operations.some((o) => o.kind === 'system')) {
      out.tags.push('system');
      out.title = 'A chain-wide change (governance)';
    } else if (!mine) {
      out.tags.push('mention');
      out.title = `Named in a transaction by ${sender ? nameOf(ctx, sender, owner) : 'another account'}`;
      out.level = 'info';
    } else {
      out.title = 'A transaction with nothing to show';
    }
  }
  if (out.paidBy) out.lines.push(`Mana was paid by ${nameOf(ctx, out.paidBy, owner)}, not by you.`);
  return out;
}

const TRANSFER_ENTRY = 0x27f576ca; // KCS-4 transfer(from = 1, to = 2, value = 3, memo = 4)
export const GIFT_MEMO = 'gift:';

/**
 * Whether coins that left `owner` were simply sent to someone: the transaction itself asks the token for exactly this
 * transfer, and the address that got them did nothing else in it (sent nothing on, was not called, reported nothing),
 * so it is no pool, router or shop.
 */
function isPlainSend(item, owner, { token, amount, other, burned }) {
  if (burned || !other) return false;
  const asked = item.operations.some((op) => {
    if (op.kind !== 'call' || op.contract !== token.address || op.entryPoint !== TRANSFER_ENTRY) return false;
    const ev = decodeTokenEvent('token.transfer_event', op.args); // a transfer's arguments are laid out like its event
    return ev && ev.from === owner && ev.to === other && ev.value === amount;
  });
  return asked && !item.operations.some((op) => op.contract === other)
    && !item.events.some((e) => e.source === other || decodeTokenEvent(e.name, e.data)?.from === other);
}

/**
 * A transfer call with a gift memo ("gift:<note>"): { from, to, note } or null. The note is one plain line
 * (control and invisible characters removed), at most 100 characters: it is shown as text only.
 */
export function giftTransfer(op) {
  if (op?.kind !== 'call' || op.entryPoint !== TRANSFER_ENTRY) return null;
  let f;
  try {
    f = decodeFields(base64ToBytes(op.args ?? ''));
  } catch {
    return null;
  }
  if ([1, 2, 4].some((n) => (f[n]?.length ?? 0) !== 1)) return null;
  const addr = (n) => (f[n][0] instanceof Uint8Array && f[n][0].length === 25 ? base58Encode(f[n][0]) : null);
  let memo;
  try {
    memo = new TextDecoder('utf-8', { fatal: true }).decode(f[4][0]);
  } catch {
    return null;
  }
  if (!memo.startsWith(GIFT_MEMO) || !addr(1) || !addr(2)) return null;
  const note = memo.slice(GIFT_MEMO.length)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u061c\u180e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return { from: addr(1), to: addr(2), note };
}

// "swap on KoinDX swap (periphery)" / "function 0x1234abcd on 1abc…"
export async function callWords(ctx, op, owner) {
  const who = nameOf(ctx, op.contract, owner);
  const abi = ctx.methods.get(op.contract);
  const m = abi ? findMethod(abi, op.entryPoint) : null;
  if (m) return `${m.name.replace(/_/g, ' ')} on ${who}`;
  return `${who}`;
}

// ---- the whole page of history ----

/**
 * Reads one page and describes each item. Returns { items: [{ ...item, words }], next }.
 * withTimes: false skips the two extra reads for dates.
 */
export async function loadHistory(url, owner, ctx, { before = null, limit = LIMITS.pageSize, withTimes = true, ...options } = {}) {
  const page = await readHistoryPage(url, owner, { before, limit, ...options });
  if (withTimes) await addTimes(url, page.items, options);
  await mapLimit(page.items, 4, async (item) => {
    item.words = await describe(item, owner, ctx);
  });
  return page;
}

// ---- saving as a spreadsheet ----

// A cell for a CSV file. Text that a spreadsheet would run as a formula (= + - @, tab, return) gets
// a leading apostrophe, so a token symbol or label from anyone cannot become a formula. A plain
// number (like -2.5) stays a number, so the spreadsheet can add it up.
export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_COLUMNS = ['date', 'what happened', 'direction', 'amount', 'token', 'token address', 'other address', 'mana used', 'failed', 'transaction'];

/** Rows of a CSV file (one row per token movement, or one row when nothing moved). */
export function toCsv(items) {
  const rows = [CSV_COLUMNS];
  for (const item of items) {
    if (rows.length > LIMITS.csvRows) break;
    const w = item.words ?? {};
    const base = [item.time ? new Date(item.time).toISOString() : '', w.title ?? ''];
    const tail = [w.mana ?? '', w.failed ? 'yes' : '', item.id ?? (item.kind === 'block' ? `block ${item.height}` : '')];
    if (w.moves?.length) {
      for (const m of w.moves) {
        const amount = m.token?.decimals === null || m.token?.decimals === undefined ? String(m.amount) : formatAmount(m.amount, m.token.decimals);
        rows.push([...base, m.direction === 'in' ? 'in' : 'out', m.direction === 'in' ? amount : `-${amount}`, m.token?.symbol ?? '', m.token?.address ?? '', m.other ?? '', ...tail]);
      }
    } else {
      rows.push([...base, '', '', '', '', '', ...tail]);
    }
  }
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const some = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * What happened in the entries read so far, in a few sentences: "1 payment in, 1 payment out. 1 entry gave an app the
 * right to spend tokens: check it on Approvals." words: what describe() said about each entry that is not junk; read:
 * how many entries were read, junk included; all: true once that is the whole history. Each entry is counted once.
 */
export function happened(words, { all = false, read = words.length } = {}) {
  if (!read) return '';
  const n = { block: 0, trade: 0, pool: 0, burn: 0, tokenBurn: 0, others: 0, in: 0, out: 0, failed: 0, gave: 0, other: 0 };
  for (const w of words) {
    const has = (tag) => w.tags.includes(tag);
    const ways = new Set(w.moves.map((m) => m.direction));
    if (w.failed) n.failed += 1;
    else if (has('by-others')) n.others += 1;
    else if (has('block')) n.block += 1;
    else if (has('liquidity')) n.pool += 1;
    else if (has('burn')) n.burn += 1;
    else if (has('token-burn')) n.tokenBurn += 1;
    else if (has('swap')) n.trade += 1;
    else if (ways.has('in')) n.in += 1;
    else if (ways.has('out')) n.out += 1;
    else if (!has('approval')) n.other += 1;
    if (!w.failed && has('gave-approval')) n.gave += 1;
  }
  const parts = [
    n.in ? some(n.in, 'payment in', 'payments in') : '', n.out ? some(n.out, 'payment out', 'payments out') : '',
    n.trade ? some(n.trade, 'swap') : '', n.pool ? some(n.pool, 'pool move') : '', n.burn ? some(n.burn, 'burn for VHP', 'burns for VHP') : '', n.tokenBurn ? some(n.tokenBurn, 'token burn') : '',
    n.block ? some(n.block, 'block made', 'blocks made') : '', n.other ? some(n.other, 'other action') : '',
  ].filter(Boolean);
  const said = [];
  // First, because it matters most: coins that left without this wallet asking.
  if (n.others) said.push(`${some(n.others, 'entry', 'entries')} moved coins out without this wallet sending it: look at ${n.others === 1 ? 'it' : 'them'} below.`);
  if (parts.length) said.push(`${parts.join(', ')}.`);
  else if (!n.others) said.push(words.length ? 'No coins sent, received or swapped.' : 'Only junk tokens sent to this wallet.');
  if (n.gave) said.push(`${some(n.gave, 'entry', 'entries')} gave an app the right to spend tokens: check ${n.gave === 1 ? 'it' : 'them'} on Approvals.`);
  if (n.failed) said.push(`${some(n.failed, 'transaction')} failed (Mana may still have been used).`);
  return `${all ? '' : `In the newest ${some(read, 'entry', 'entries')}: `}${said.join(' ')}`;
}
