// Event alert recipes: small read-only checks of public Koinos chain data, each answering one
// question ("did this address receive tokens in the last hours?", "did this contract's code
// change?"...). Works in Node.js 20+ and browsers (plain fetch, no dependencies).
// READ ONLY: nothing here signs or sends a transaction. The GitHub side (alert issues) is in
// github.js; this file only reads the chain and describes what it found.
//
// Each recipe returns { kind, findings, summary }:
//   kind 'events':    findings are things that happened (each with a stable key, so the same
//                     transaction is never reported twice);
//   kind 'condition': findings is empty when all is well, or holds one finding while the
//                     problem lasts (the alert issue stays open until it clears).
//
// The idea (a free scheduled GitHub Action that reads public data and opens an issue, so GitHub
// emails you) comes from A Few Pools' alert workflows and Knode Games' watcher (ideas only).

import { LIMITS as HEALTH_LIMITS, checkNode, normalizeNodeUrl, readRecentBlocks } from '../../health-board/src/health.js';
import { formatAmount, readBalance, readToken } from '../../token-holders/src/holders.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields, readContractState, readTxTime } from '../../upgrade-transparency/src/upgrades.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const DEFAULT_NODE = 'https://api.koinos.io';
export const BLOCKS_PER_HOUR = 1200; // a Koinos block every 3 seconds or so

// The only node methods this file calls directly (others go through the shared readers above,
// which are read only too).
export const READ_METHODS = Object.freeze(['account_history.get_account_history', 'chain.get_account_rc']);

export const LIMITS = Object.freeze({
  maxHours: 24, // how far back event recipes look
  maxEntries: 200, // history entries read per check
  maxProducerHours: 4, // producer-quiet reads every block in this window
  timeoutMs: 15_000,
});

// ---------- the recipes, for people ----------

export const RECIPES = Object.freeze({
  activity: {
    title: 'Anything happens on an address',
    kind: 'events',
    help: 'Tells you about every transaction that touches the address: tokens sent or received, contract calls, anything.',
    inputs: ['address', 'hours'],
  },
  transfers: {
    title: 'Tokens sent or received',
    kind: 'events',
    help: 'Tells you when the address sends or receives tokens. Pick one token or any, incoming or outgoing, and a smallest amount.',
    inputs: ['address', 'direction', 'token', 'min-amount', 'hours'],
  },
  approvals: {
    title: 'A new spending approval is given',
    kind: 'events',
    help: 'Tells you when the address lets an app or another wallet spend its tokens (an approval), so a bad one is cancelled before it is used. Pick one token or any.',
    inputs: ['address', 'token', 'hours'],
  },
  'code-changed': {
    title: "A contract's code changes",
    kind: 'condition',
    help: 'Tells you when the code a contract runs is no longer the code you know (an upgrade), by its fingerprint.',
    inputs: ['address', 'code-sha256'],
  },
  'producer-quiet': {
    title: 'A block producer stops producing',
    kind: 'condition',
    help: 'Tells you when a producer address made no block in the last hours. A small producer makes few blocks: allow enough hours.',
    inputs: ['address', 'hours'],
  },
  'balance-below': {
    title: 'A balance gets low',
    kind: 'condition',
    help: 'Tells you when an address holds less of a token (KOIN by default) than an amount you pick. Good for bot or fee wallets.',
    inputs: ['address', 'token', 'below'],
  },
  'mana-below': {
    title: 'Mana gets low',
    kind: 'condition',
    help: 'Tells you when an address has less Mana than an amount you pick, so its transactions would start to fail.',
    inputs: ['address', 'below'],
  },
});

// ---------- checking what people typed ----------

export const SHA256_HEX = /^[0-9a-f]{64}$/;
const DECIMAL = /^\d{1,20}(\.\d{1,18})?$/;

// Text from the chain made safe to put in a GitHub issue (Markdown): letters, numbers and a few
// marks only, so it cannot @mention anyone, link anywhere or break the layout.
export const plain = (text, max = 40) => String(text ?? '').replace(/[^A-Za-z0-9 ._-]/g, '').trim().slice(0, max) || '?';

// Reads a recipe's settings (strings, as GitHub passes action inputs) and checks them. Returns the
// clean settings, or throws with a plain reason.
export async function parseSettings(raw) {
  const get = (k) => String(raw?.[k] ?? '').trim();
  const recipe = get('recipe');
  if (!RECIPES[recipe]) throw new Error(`recipe must be one of: ${Object.keys(RECIPES).join(', ')}`);
  const s = { recipe, node: normalizeNodeUrl(get('node') || DEFAULT_NODE) };
  try {
    await addressBytes(get('address'));
  } catch (e) {
    throw new Error(`address: ${e.message}`);
  }
  s.address = get('address');
  const uses = RECIPES[recipe].inputs;
  if (uses.includes('hours')) {
    const max = recipe === 'producer-quiet' ? LIMITS.maxProducerHours : LIMITS.maxHours;
    const hours = get('hours') === '' ? 2 : Number(get('hours'));
    if (!Number.isInteger(hours) || hours < 1 || hours > max) throw new Error(`hours must be a whole number from 1 to ${max}`);
    s.hours = hours;
  }
  if (uses.includes('token')) {
    const token = get('token');
    if (token === '' || token === 'any') s.token = recipe === 'balance-below' ? KOIN : null;
    else {
      try {
        await addressBytes(token);
      } catch (e) {
        throw new Error(`token: ${e.message}`);
      }
      s.token = token;
    }
  }
  if (uses.includes('direction')) {
    s.direction = get('direction') || 'any';
    if (!['in', 'out', 'any'].includes(s.direction)) throw new Error('direction must be in, out or any');
  }
  if (uses.includes('min-amount')) {
    const v = get('min-amount') || '0';
    if (!DECIMAL.test(v)) throw new Error('min-amount must be a plain number, like 10 or 2.5');
    if (Number(v) > 0 && !s.token) throw new Error('min-amount needs a token (amounts differ from token to token)');
    s.minAmount = v;
  }
  if (uses.includes('below')) {
    const v = get('below');
    if (!DECIMAL.test(v) || Number(v) <= 0) throw new Error('below must be a number above 0, like 10 or 2.5');
    s.below = v;
  }
  if (uses.includes('code-sha256')) {
    const v = get('code-sha256').toLowerCase();
    if (!SHA256_HEX.test(v)) throw new Error('code-sha256 must be the 64-letter fingerprint of the code you know (the page fills it in)');
    s.codeSha256 = v;
  }
  return s;
}

// "2.5" with 8 decimals -> 250000000n (exact, no floating point).
export function toUnits(text, decimals) {
  const [whole, frac = ''] = String(text).split('.');
  if (frac.length > decimals) throw new Error(`that amount has more than ${decimals} decimals`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
}

// ---------- reading ----------

async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = LIMITS.timeoutMs } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`the node answered HTTP ${res.status}`);
    const body = await res.json();
    if (body?.error) throw new Error(`the node said: ${String(body.error.message ?? 'error').slice(0, 200)}`);
    return body?.result ?? {};
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// A KCS token transfer, mint or burn event's data: { from, to, value } (from is null for a mint,
// to is null for a burn), or null when it is none of these.
//   transfer_event { from = 1; to = 2; value = 3 }  mint_event { to = 1; value = 2 }  burn_event { from = 1; value = 2 }
export function decodeTransfer(event) {
  const kind = String(event?.name ?? '').match(/(?:^|\.)(transfer|mint|burn)_event$/)?.[1];
  if (!kind) return null;
  try {
    const f = decodeFields(base64ToBytes(event.data ?? ''));
    const addr = (n) => {
      const b = f[n]?.[0];
      return b instanceof Uint8Array && b.length ? base58Encode(b) : null;
    };
    const num = (n) => {
      const v = f[n]?.at(-1);
      return typeof v === 'bigint' ? v : 0n;
    };
    if (kind === 'transfer') return { from: addr(1), to: addr(2), value: num(3) };
    if (kind === 'mint') return { from: null, to: addr(1), value: num(2) };
    return { from: addr(1), to: null, value: num(2) };
  } catch {
    return null;
  }
}

// A KCS-4 approve event's data: { owner, spender, value }, or null when it is not one.
//   approve_event { owner = 1; spender = 2; value = 3 }
export const UNLIMITED = 2n ** 64n - 1n;
export function decodeApprove(event) {
  if (!/(?:^|\.)approve_event$/.test(String(event?.name ?? ''))) return null;
  try {
    const f = decodeFields(base64ToBytes(event.data ?? ''));
    const addr = (n) => {
      const b = f[n]?.[0];
      return b instanceof Uint8Array && b.length ? base58Encode(b) : null;
    };
    const v = f[3]?.at(-1);
    const out = { owner: addr(1), spender: addr(2), value: typeof v === 'bigint' ? v : 0n };
    return out.owner && out.spender ? out : null;
  } catch {
    return null;
  }
}

// The address's transactions in the last `hours`, newest first: [{ id, time, height, events }].
// Block entries (a producer's block rewards) are left out: they come every few blocks.
export async function recentTransactions(url, address, { hours, now = Date.now(), options = {} } = {}) {
  const since = now - hours * 3600_000;
  const out = [];
  let seq = null;
  let read = 0;
  while (read < LIMITS.maxEntries) {
    const params = { address, limit: 50, ascending: false, irreversible: false };
    if (seq !== null) params.seq_num = String(seq);
    const values = (await rpc(url, 'account_history.get_account_history', params, options)).values ?? [];
    if (!values.length) break;
    read += values.length;
    for (const v of values) {
      const id = v?.trx?.transaction?.id;
      if (!id) continue;
      if (!/^0x[0-9a-f]{68}$/.test(id)) continue;
      // A node without the transaction store (like the local test chain) cannot say when: the
      // entry is then kept, and the 200-entry limit and the issue's memory stop repeats.
      const when = await readTxTime(url, id, options).catch(() => null);
      if (when?.time && when.time < since) return out;
      out.push({ id, time: when?.time ?? null, height: when?.height ?? null, events: v.trx.receipt?.events ?? [], reverted: Boolean(v.trx.receipt?.reverted) });
    }
    const lowest = Math.min(...values.map((v) => Number(v?.seq_num ?? 0)));
    if (lowest <= 0) break;
    seq = lowest - 1;
  }
  return out;
}

const tokenCache = new Map();
async function tokenLabel(url, token, options) {
  const key = `${url} ${token}`;
  if (!tokenCache.has(key)) {
    tokenCache.set(key, readToken(url, token, options).then(
      (t) => ({ symbol: plain(t.symbol || 'token', 16), decimals: t.decimals }),
      () => ({ symbol: 'token', decimals: 0 }),
    ));
  }
  return tokenCache.get(key);
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'time unknown');

// ---------- the recipes ----------

async function activity(s, ctx) {
  const txs = await recentTransactions(s.node, s.address, { hours: s.hours, now: ctx.now, options: ctx.options });
  const findings = [];
  for (const tx of txs) {
    const lines = [];
    for (const e of tx.events) {
      const t = decodeTransfer(e);
      if (t && (t.from === s.address || t.to === s.address)) {
        const { symbol, decimals } = await tokenLabel(s.node, e.source, ctx.options);
        const amount = `${formatAmount(t.value, decimals)} ${symbol}`;
        lines.push(t.to === s.address ? `Received ${amount}${t.from ? ` from ${t.from}` : ' (new tokens)'}` : `Sent ${amount}${t.to ? ` to ${t.to}` : ' (burned)'}`);
      } else {
        lines.push(`Event ${plain(e?.name, 60)} from contract ${plain(e?.source, 40)}`);
      }
    }
    if (!lines.length) lines.push('A transaction with no events (for example a contract upload or a failed call).');
    if (tx.reverted) lines.unshift('This transaction was reverted: it changed nothing.');
    findings.push({ key: tx.id, title: `Transaction at ${when(tx.time)}`, lines, link: `https://koinosscan.com/tx/${tx.id}` });
  }
  return { kind: 'events', findings, summary: `${findings.length} transaction(s) touched ${s.address} in the last ${s.hours} h.` };
}

async function transfers(s, ctx) {
  const txs = await recentTransactions(s.node, s.address, { hours: s.hours, now: ctx.now, options: ctx.options });
  const findings = [];
  for (const tx of txs) {
    if (tx.reverted) continue;
    tx.events.forEach((e, i) => findings.push({ e, i, tx }));
  }
  const out = [];
  for (const { e, i, tx } of findings) {
    const t = decodeTransfer(e);
    if (!t) continue;
    if (s.token && e.source !== s.token) continue;
    const incoming = t.to === s.address;
    const outgoing = t.from === s.address;
    if (!incoming && !outgoing) continue;
    if ((s.direction === 'in' && !incoming) || (s.direction === 'out' && !outgoing)) continue;
    const { symbol, decimals } = await tokenLabel(s.node, e.source, ctx.options);
    if (s.token && t.value < toUnits(s.minAmount ?? '0', decimals)) continue;
    const amount = `${formatAmount(t.value, decimals)} ${symbol}`;
    out.push({
      key: `${tx.id}:${i}`,
      title: incoming ? `Received ${amount}` : `Sent ${amount}`,
      lines: [incoming ? `From ${t.from ?? '(new tokens)'}` : `To ${t.to ?? '(burned)'}`, `Token contract ${plain(e.source)}`, `At ${when(tx.time)}`],
      link: `https://koinosscan.com/tx/${tx.id}`,
    });
  }
  return { kind: 'events', findings: out, summary: `${out.length} matching transfer(s) in the last ${s.hours} h.` };
}

// Item 72's twin (roadmap item 75): every approval this address GAVE in the last hours (not ones others gave it,
// and not cancels to 0), with a link to the allowance checker to cancel it.
async function approvals(s, ctx) {
  const txs = await recentTransactions(s.node, s.address, { hours: s.hours, now: ctx.now, options: ctx.options });
  const out = [];
  for (const tx of txs) {
    if (tx.reverted) continue;
    for (const [i, e] of tx.events.entries()) {
      const a = decodeApprove(e);
      if (!a || a.owner !== s.address || a.value === 0n) continue;
      if (s.token && e.source !== s.token) continue;
      const { symbol, decimals } = await tokenLabel(s.node, e.source, ctx.options);
      const amount = a.value === UNLIMITED ? `all of your ${symbol} (no limit)` : `up to ${formatAmount(a.value, decimals)} ${symbol}`;
      out.push({
        key: `${tx.id}:${i}`,
        title: `New approval: ${short(a.spender)} may spend your ${symbol}`,
        lines: [
          `Spender ${a.spender} may now move ${amount} from ${s.address} without asking again.`,
          `Token contract ${plain(e.source)}`,
          `At ${when(tx.time)}`,
          `Not you, or no longer needed? Cancel it: https://bawcejawn.github.io/Koinos-Tools/allowances/?address=${s.address}`,
        ],
        link: `https://koinosscan.com/tx/${tx.id}`,
      });
    }
  }
  return { kind: 'events', findings: out, summary: `${out.length} new approval(s) given by ${s.address} in the last ${s.hours} h.` };
}

async function codeChanged(s, ctx) {
  const state = await readContractState(s.node, s.address, ctx.options);
  if (!state.exists) {
    return { kind: 'condition', findings: [{ key: 'code:none', title: 'No contract at this address any more', lines: [`The address ${s.address} runs no code.`] }], summary: 'No contract found.' };
  }
  if (state.codeSha256 === s.codeSha256) return { kind: 'condition', findings: [], summary: `Code unchanged (${s.codeSha256.slice(0, 12)}…).` };
  return {
    kind: 'condition',
    findings: [{
      key: `code:${state.codeSha256}`,
      title: 'The contract runs different code',
      lines: [`Expected fingerprint: ${s.codeSha256}`, `Now: ${state.codeSha256}`, 'Check what changed before you use it again. When you are happy with the new code, put the new fingerprint in your workflow.'],
      link: 'https://bawcejawn.github.io/Koinos-Tools/upgrade-transparency/',
    }],
    summary: 'Code changed.',
  };
}

async function producerQuiet(s, ctx) {
  const head = await checkNode(s.node, ctx.options.fetchFn ? { fetchImpl: ctx.options.fetchFn } : {});
  if (!head.ok) throw new Error(`the node did not answer: ${head.message}`);
  const count = Math.min(s.hours * BLOCKS_PER_HOUR, head.height);
  const blocks = await readRecentBlocks(s.node, {
    headId: head.headId,
    headHeight: head.height,
    count,
    limits: { ...HEALTH_LIMITS, maxBlocks: count, blocksPerCall: 1000 },
    ...(ctx.options.fetchFn ? { fetchImpl: ctx.options.fetchFn } : {}),
  });
  const mine = blocks.filter((b) => b.signer === s.address);
  if (mine.length) {
    const last = mine.at(-1);
    return { kind: 'condition', findings: [], summary: `${mine.length} block(s) by this producer in the last ${blocks.length} blocks; newest at ${when(last.time)}.` };
  }
  return {
    kind: 'condition',
    findings: [{ key: 'quiet', title: `No block from this producer in ${s.hours} h`, lines: [`Looked at the last ${blocks.length} blocks (up to height ${head.height}).`, `Producer ${s.address} made none of them.`] }],
    summary: 'Producer is quiet.',
  };
}

async function balanceBelow(s, ctx) {
  const { symbol, decimals } = await tokenLabel(s.node, s.token, ctx.options);
  const balance = await readBalance(s.node, s.token, s.address, ctx.options);
  const limit = toUnits(s.below, decimals);
  const text = `${formatAmount(balance, decimals)} ${symbol}`;
  if (balance >= limit) return { kind: 'condition', findings: [], summary: `Balance ${text}, not below ${s.below}.` };
  return { kind: 'condition', findings: [{ key: 'low', title: `Balance is low: ${text}`, lines: [`${s.address} holds ${text}, below your limit of ${s.below} ${symbol}.`] }], summary: 'Balance is low.' };
}

async function manaBelow(s, ctx) {
  const result = await rpc(s.node, 'chain.get_account_rc', { account: s.address }, ctx.options);
  const rc = BigInt(String(result.rc ?? '0').replace(/\D/g, '') || '0');
  const limit = toUnits(s.below, 8);
  const text = `${formatAmount(rc, 8)} Mana`;
  if (rc >= limit) return { kind: 'condition', findings: [], summary: `${text}, not below ${s.below}.` };
  return { kind: 'condition', findings: [{ key: 'low', title: `Mana is low: ${text}`, lines: [`${s.address} has ${text}, below your limit of ${s.below}. Mana refills over about 5 days, or hold more KOIN.`] }], summary: 'Mana is low.' };
}

const RUN = { activity, transfers, approvals, 'code-changed': codeChanged, 'producer-quiet': producerQuiet, 'balance-below': balanceBelow, 'mana-below': manaBelow };

// Runs one recipe. settings: from parseSettings. options.fetchFn replaces fetch (tests).
export async function runRecipe(settings, { now = Date.now(), options = {} } = {}) {
  return RUN[settings.recipe](settings, { now, options });
}

// A watch's own id: the same recipe on the same address (and the same settings) is the same watch.
export function watchId(s) {
  return [s.recipe, s.address, s.token ?? '', s.direction ?? '', s.minAmount ?? '', s.below ?? '', s.codeSha256 ?? ''].join('|');
}

// A short default name for a watch, like "transfers 1AbCdE…xyz".
export const defaultName = (s) => `${s.recipe} ${short(s.address)}`;
