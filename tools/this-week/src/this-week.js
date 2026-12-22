// This week on Koinos (roadmap item 108): what happened on the whole chain in the last 7 days.
// Moved here from A Few Pools' "This week" page (Carl, 2026-12-07: it belongs with the community tools).
//
// Two halves, both in this file so they are tested together:
//  - updateWeek(): run before each site update (tools/this-week/src/cli.js). It reads every
//    irreversible block since the last run (transactions, active wallets, calls per contract, system changes),
//    the Koinos Fund proposals, and a name for the busiest contracts. READ ONLY: every call goes through the
//    `rpc` it is given, which in the build is the starter kit's client (tools/kit/src/chain-read.js); that
//    client refuses anything that writes.
//  - summarizeWeek(), weeklyPairs(), fundPlan(): pure. The page uses them on the published file
//    (site/this-week/data/week.json) and never reads a node itself.
//
// Runs in Node.js 22+ and in the browser: plain Uint8Array, no Buffer.

import { base58Decode, base58Encode, base64urlToBytes, bytesToBase64url } from '../../kit/src/chain-read.js';

export const FUND = '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9';
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const NAMESERVICE = '19WxDJ9Kcvx4VqQFkpwVmwVEy1hMuwXtQE';
// Entry points checked against the live contracts' ABIs (contract_meta_store, 2026-12-03): name service get_name;
// Koinos Fund get_global_vars and get_project (dates in ms); KCS-4 symbol, name and balance_of.
export const EP = Object.freeze({ getName: 0xe5070a16, symbol: 0xb76a7ca1, name: 0x82a3537f, balanceOf: 0x5c721497, fundVars: 776169940, fundProject: 3495374342 });
export const BLOCKS_PER_DAY = 28800; // 3 s blocks
export const DAY = 864e5;
export const CHUNK = 1000; // blocks per node request
export const KEEP_DAYS = 9;
export const KEEP_EVENTS_DAYS = 30;
export const TOP_CALLS = 100;
export const MAX_PAYERS = 5000;
export const KEEP_SNAPSHOTS = 10; // KoinDX snapshots, at most one per day
// The Koinos Fund System's own site (kfs.koinscan.com, run by Armana; its docs name the same fund contract).
export const KFS = 'https://kfs.koinscan.com';
export const PLAN_WORDS = Object.freeze({ full: 'Full payment', partial: 'Part payment', fund: 'Stays in the fund', out: 'Budget runs out first', novotes: 'No votes, no payment' });

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const isAddr = (id) => typeof id === 'string' && ADDRESS.test(id);
const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const utf8 = (b) => (b ? new TextDecoder().decode(b) : '');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
const varint = (n) => { const o = []; let v = BigInt(n); do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; o.push(b); } while (v); return o; };
const addrArg = (id) => bytesToBase64url(Uint8Array.from([0x0a, 25, ...base58Decode(id)]));

/** Protobuf reader that keeps repeated fields: { field: [values] }; varints as BigInt, bytes as Uint8Array. */
export function pbAll(buf) {
  const o = {};
  let i = 0;
  const vr = () => { let r = 0n; let s = 0n; let b; do { b = buf[i++]; if (b === undefined) throw new Error('bad varint'); r |= BigInt(b & 127) << s; s += 7n; } while (b & 128); return r; };
  while (i < buf.length) {
    const k = Number(vr()); const f = k >> 3; const t = k & 7;
    let v;
    if (t === 0) v = vr();
    else if (t === 2) { const l = Number(vr()); if (i + l > buf.length) throw new Error('cut-off answer'); v = buf.subarray(i, i + l); i += l; } else break;
    (o[f] ||= []).push(v);
  }
  return o;
}
/** A repeated uint64 field as numbers, whether the node sent it packed (one bytes value) or one value per entry. */
export function varints(list) {
  const out = [];
  for (const v of list || []) {
    if (typeof v === 'bigint') { out.push(Number(v)); continue; }
    let i = 0;
    while (i < v.length) {
      let r = 0n; let sh = 0n; let b;
      do { b = v[i++]; if (b === undefined) throw new Error('bad packed varint'); r |= BigInt(b & 127) << sh; sh += 7n; } while (b & 128);
      out.push(Number(r));
    }
  }
  return out;
}
const resultFields = (r) => pbAll(base64urlToBytes((r && r.result) || ''));

export function emptyState() {
  return { standard: 'koinos-this-week/1', cursor: 0, cursorAt: null, days: {}, system: [], fund: null, labels: {}, koindx: [] };
}

/** Adds a batch of blocks (node JSON, block_store.get_blocks_by_height items) to the state. Pure. */
export function foldBlocks(state, items) {
  for (const it of items || []) {
    const blk = it && it.block;
    if (!blk || !blk.header) continue;
    const h = Number(it.block_height || blk.header.height || 0);
    const ts = Number(blk.header.timestamp || 0);
    if (!ts || !h) continue;
    const at = new Date(ts).toISOString();
    const day = at.slice(0, 10);
    const d = (state.days[day] ||= { blocks: 0, tx: 0, calls: {}, payers: [] });
    const payers = new Set(d.payers);
    d.blocks += 1;
    for (const t of blk.transactions || []) {
      d.tx += 1;
      const payer = t.header && t.header.payer;
      if (isAddr(payer) && payers.size < MAX_PAYERS) payers.add(payer);
      for (const op of t.operations || []) {
        if (op.call_contract) {
          const c = op.call_contract.contract_id;
          if (isAddr(c)) d.calls[c] = (own(d.calls, c) || 0) + 1;
        } else if (op.set_system_call || op.set_system_contract) {
          const s = op.set_system_call
            ? { op: 'set_system_call', call: Number(op.set_system_call.call_id ?? 0) || null, target: op.set_system_call.target?.system_call_bundle?.contract_id || null }
            : { op: 'set_system_contract', target: op.set_system_contract.contract_id || null, on: !!op.set_system_contract.system_contract };
          if (s.target && !isAddr(s.target)) s.target = null;
          if (!state.system.some((x) => x.tx === t.id && x.op === s.op)) state.system.push({ at, h, tx: String(t.id || '').slice(0, 80), ...s });
        }
      }
    }
    d.payers = [...payers];
    if (h > state.cursor) { state.cursor = h; state.cursorAt = at; }
  }
  return state;
}

/** Drops old days, events and labels; keeps only the busiest contracts per day, so the file stays small. */
export function prune(state, now) {
  const cut = new Date(now - KEEP_DAYS * DAY).toISOString().slice(0, 10);
  for (const k of Object.keys(state.days)) {
    if (k < cut) { delete state.days[k]; continue; }
    const c = state.days[k].calls;
    const ids = Object.keys(c);
    if (ids.length > TOP_CALLS) state.days[k].calls = Object.fromEntries(ids.sort((a, b) => c[b] - c[a]).slice(0, TOP_CALLS).map((i) => [i, c[i]]));
  }
  const ev = new Date(now - KEEP_EVENTS_DAYS * DAY).toISOString();
  state.system = state.system.filter((u) => u.at >= ev);
  for (const [k, v] of Object.entries(state.labels)) if (!v || !v.at || Date.parse(v.at) < now - 30 * DAY) delete state.labels[k];
  state.koindx = (state.koindx || []).slice(-KEEP_SNAPSHOTS);
  return state;
}

/**
 * Adds one KoinDX snapshot (their public pair list: all-time volume and trade counts), at most one per 20 hours.
 * pairs: [{ id, t0, s0, t1, s1, usd, vol, tx }]. Returns true when it was added.
 */
export function addSnapshot(state, pairs, now) {
  const list = state.koindx ||= [];
  const last = list[list.length - 1];
  if (last && now - Date.parse(last.at) < 20 * 3600e3) return false;
  const ok = (pairs || []).filter((p) => p && isAddr(p.id)).map((p) => ({
    id: p.id, t0: isAddr(p.t0) ? p.t0 : '', t1: isAddr(p.t1) ? p.t1 : '', s0: clean(p.s0, 16), s1: clean(p.s1, 16),
    usd: Number.isFinite(+p.usd) ? +p.usd : 0, vol: Number.isFinite(+p.vol) ? +p.vol : 0, tx: Number.isFinite(+p.tx) ? +p.tx : null,
  }));
  if (!ok.length) return false;
  list.push({ at: new Date(now).toISOString(), pairs: ok });
  return true;
}

/** KoinDX's public pair list -> the fields a snapshot keeps. */
export function koindxPairsFrom(result) {
  return (result || []).map((p) => ({
    id: p?.id, t0: p?.token0?.id, s0: p?.token0?.symbol === 'koin' ? 'KOIN' : p?.token0?.symbol, t1: p?.token1?.id, s1: p?.token1?.symbol === 'koin' ? 'KOIN' : p?.token1?.symbol,
    usd: +p?.reserveUSD || 0, vol: +p?.volumeUSD || 0, tx: Number.isFinite(+p?.txCount) ? +p.txCount : null,
  }));
}

async function readText(rpc, contract, ep) {
  const r = await rpc('chain.read_contract', { contract_id: contract, entry_point: ep, args: '' });
  return clean(utf8((resultFields(r)[1] || [])[0]), 40);
}

/**
 * A short name for a contract. Our own checked lists (`known`: address -> name) first; then what the contract
 * says about itself: the Koinos name service, its token symbol or name. Those self-chosen names are kept apart
 * (kind 'name' / 'token') so the page puts them in quotes: anyone can call a contract "KOIN".
 */
export async function label(rpc, state, known, id, now, left = () => true) {
  if (own(known, id)) return own(known, id);
  const c = own(state.labels, id);
  if (c && (c.l || Date.parse(c.at) > now - DAY)) return c.l; // a blank is tried again the next day
  let l = '';
  let kind = '';
  try {
    const r = await rpc('chain.read_contract', { contract_id: NAMESERVICE, entry_point: EP.getName, args: addrArg(id) });
    const rec = (resultFields(r)[1] || [])[0];
    if (rec) { l = clean(utf8((pbAll(rec)[1] || [])[0]), 40); if (l) kind = 'name'; }
  } catch { /* no @name */ }
  if (!l && left()) try { l = await readText(rpc, id, EP.symbol); if (l) kind = 'token'; } catch { /* not a token */ }
  if (!l && left()) try { l = await readText(rpc, id, EP.name); if (l) kind = 'token'; } catch { /* no name */ }
  if (!l && !left()) return ''; // out of time: try again next run instead of saving a blank
  state.labels[id] = { l, kind, at: new Date(now).toISOString() };
  return l;
}

/** The Koinos Fund proposals. On the very first read nothing is "new" (we don't know when the old ones came in). */
export async function readFund(rpc, prev, now, deadline = Infinity) {
  const vars = resultFields(await rpc('chain.read_contract', { contract_id: FUND, entry_point: EP.fundVars, args: '' }));
  const total = Number((vars[2] || [0n])[0]);
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('bad proposal count');
  const seen = new Map(((prev && prev.projects) || []).map((p) => [p.id, p.firstSeen]));
  const projects = [];
  // the newest 100 proposals (the open ones are the newest)
  for (let id = Math.max(1, total - 99); id <= total; id += 1) {
    if (Date.now() > deadline) throw new Error('out of time');
    const q = resultFields(await rpc('chain.read_contract', { contract_id: FUND, entry_point: EP.fundProject, args: bytesToBase64url(Uint8Array.from([0x08, ...varint(id)])) }));
    if (!q[1]) continue;
    const n = (f) => Number((q[f] || [0n])[0]);
    projects.push({
      id, title: clean(utf8((q[4] || [])[0]), 120), desc: clean(utf8((q[5] || [])[0]), 400),
      // total_votes adds up balance x weight, and weight counts 5% steps (20 = 100%), so KOIN of votes = total / 20
      // (matches kfs.koinscan.com exactly)
      koinMonth: n(6) / 1e8, start: n(7), end: n(8), status: ['upcoming', 'active', 'past'][n(9)] || 'past', votes: n(10) / 1e8 / 20,
      toFund: q[3] && q[3][0] ? base58Encode(q[3][0]) === FUND : false, // "Save the Funds for Later": its share stays in the fund
      firstSeen: seen.has(id) ? seen.get(id) : (prev ? new Date(now).toISOString() : null),
    });
  }
  return { at: new Date(now).toISOString(), total, projects, payout: await nextPayout(rpc, vars, now) };
}

/**
 * The next monthly payout and its budget, as the fund's docs give it: budget = min(balance, 2 x (balance - remaining)),
 * where remaining is what was left after the last payout. The balance on payout day is a guess: what came in since the
 * last payout, carried on at the same pace (kfs.koinscan.com does the same).
 */
export async function nextPayout(rpc, vars, now) {
  try {
    const at = Number((varints(vars[5]).filter((t) => t > now).sort((a, b) => a - b))[0] || 0);
    const remaining = Number((vars[6] || [0n])[0]) / 1e8;
    if (!at) return null;
    const d = new Date(at);
    const last = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0, 12); // payouts: noon UTC, last day of the month
    const r = await rpc('chain.read_contract', { contract_id: KOIN, entry_point: EP.balanceOf, args: addrArg(FUND) });
    const balance = Number((resultFields(r)[1] || [0n])[0]) / 1e8;
    if (!(now > last) || !(balance >= remaining)) return { at, balance, remaining, budget: null };
    const est = remaining + (balance - remaining) * (at - last) / (now - last);
    return { at, balance, remaining, budget: Math.max(0, Math.min(est, 2 * (est - remaining))) };
  } catch { return null; }
}

/**
 * The build's step. `rpc(method, params)` is a read-only client; `known` maps address -> name from this site's
 * checked lists. Errors stop a part but keep everything read so far (the cursor only moves with saved blocks).
 * budgetMs bounds the whole step (blocks get 70% of it).
 */
export async function updateWeek({ rpc, state, known = {}, now = Date.now(), budgetMs = 5 * 60e3, log = () => {} }) {
  state = state && state.standard === 'koinos-this-week/1' ? state : emptyState();
  const t0 = Date.now();
  const deadline = t0 + budgetMs;
  const blocksBy = t0 + 0.7 * budgetMs;
  const left = () => Date.now() < deadline;
  const head = await rpc('chain.get_head_info', {});
  const lib = Number(head?.last_irreversible_block || 0);
  const headId = head?.head_topology?.id;
  if (!lib || !headId) throw new Error('no head info');
  let from = state.cursor ? state.cursor + 1 : lib - 7 * BLOCKS_PER_DAY;
  if (lib - from > KEEP_DAYS * BLOCKS_PER_DAY) {
    log('this week: gap too long, starting a fresh 7 days');
    state = { ...emptyState(), fund: state.fund, labels: state.labels, koindx: state.koindx };
    from = lib - 7 * BLOCKS_PER_DAY;
  }
  let scanned = 0;
  let chunk = CHUNK;
  try {
    while (from <= lib && Date.now() < blocksBy) {
      const n = Math.min(chunk, lib - from + 1);
      let r;
      try {
        r = await rpc('block_store.get_blocks_by_height', { head_block_id: headId, ancestor_start_height: from, num_blocks: n, return_block: true, return_receipt: false });
      } catch (e) {
        // a public node sometimes fails a big answer ("internal server error"): ask for smaller batches
        if (chunk <= 125) throw e;
        chunk = Math.floor(chunk / 2);
        continue;
      }
      // only the unbroken run of blocks from `from` on: a node answer with a hole never moves the cursor past it
      const got = new Map(((r && r.block_items) || []).map((it) => [Number(it.block_height), it]));
      const items = [];
      for (let h = from; h <= lib && got.has(h); h += 1) items.push(got.get(h));
      if (!items.length) break;
      foldBlocks(state, items);
      from = state.cursor + 1;
      scanned += items.length;
    }
  } catch (e) { log(`this week: block read stopped: ${e.message}`); } // keep what was read; the next run carries on
  log(`this week: ${scanned} blocks read, now at ${state.cursor} (irreversible ${lib})`);
  if (left()) try { state.fund = await readFund(rpc, state.fund, now, deadline); } catch (e) { log(`fund read failed: ${e.message}`); }
  // names: system change targets and the busiest contracts of the week
  const tally = {};
  for (const d of Object.values(state.days)) for (const [c, k] of Object.entries(d.calls)) tally[c] = (tally[c] || 0) + k;
  const want = new Set([...state.system.map((s) => s.target).filter(Boolean), ...Object.keys(tally).sort((a, b) => tally[b] - tally[a]).slice(0, 20)]);
  let looked = 0;
  for (const id of want) {
    if (looked >= 60 || !left()) break;
    looked += 1;
    await label(rpc, state, known, id, now, left);
  }
  // our own names are saved as 'known'; one taken off our lists loses its trusted name at once
  for (const id of want) if (own(known, id)) state.labels[id] = { l: clean(own(known, id), 80), kind: 'known', at: new Date(now).toISOString() };
  for (const [id, v] of Object.entries(state.labels)) if (v && v.kind === 'known' && !own(known, id)) delete state.labels[id];
  return prune(state, now);
}

// ---------- the page's side: pure ----------

/** How the page names a contract: our checked name as is, a self-chosen name in quotes with where it came from. */
export function labelOf(data, id) {
  const c = own(data && data.labels, id) || {};
  const l = String(c.l || '');
  if (!l) return '';
  if (c.kind === 'known') return l;
  if (c.kind === 'name') return `"${l}" (name service)`;
  return `"${l}" token`;
}

export const voteUrl = (p) => (p && Number.isSafeInteger(p.id) && p.id > 0 ? `${KFS}/projects/${p.id}` : null);

/**
 * Who gets paid at the next payout, as the fund's docs describe it: proposals running on payout day, most votes
 * first, each takes its monthly ask from the budget until it runs out. A proposal with no votes gets nothing but
 * still uses its share. One paid to the fund itself ("Save the Funds for Later") keeps its share in the fund.
 */
export function fundPlan(payout, list) {
  if (!payout || !Number.isFinite(payout.budget) || !Number.isFinite(payout.at)) return null;
  let left = payout.budget;
  const by = {};
  const running = list.filter((p) => (+p.start || 0) <= payout.at && (+p.end || 0) >= payout.at).sort((a, b) => b.votes - a.votes);
  running.forEach((p, i) => {
    const ask = Math.max(0, +p.koinMonth || 0);
    const share = Math.min(ask, left);
    left -= share;
    const gets = p.votes > 0 ? share : 0;
    const kind = !(p.votes > 0) ? 'novotes' : !gets ? 'out' : p.toFund ? 'fund' : gets >= ask ? 'full' : 'partial';
    by[p.id] = { rank: i + 1, gets, kind };
  });
  return { at: payout.at, budget: payout.budget, by };
}

/** "Replaces #9" in a newer proposal: its author asks voters to move their votes there. */
export function replacedBy(list, id) {
  for (const q of list) {
    const m = /\breplaces #(\d+)\b/i.exec(q.desc || '');
    if (m && Number(m[1]) === id && q.id !== id) return q.id;
  }
  return null;
}

/**
 * The busiest KoinDX pairs between the latest snapshot and the one nearest a week before it.
 * Trade counts are all-time totals, so each pair's count comes from the nearest earlier snapshot that has one,
 * and a pair with no earlier count shows 0 (never its all-time total).
 */
export function weeklyPairs(hist, now) {
  const snaps = (hist || []).filter((h) => h && h.at && Array.isArray(h.pairs) && Number.isFinite(Date.parse(h.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (snaps.length < 2) return null;
  const last = snaps[snaps.length - 1];
  const target = Date.parse(last.at) - 7 * DAY;
  let first = snaps[0];
  for (const s of snaps.slice(0, -1)) if (Math.abs(Date.parse(s.at) - target) < Math.abs(Date.parse(first.at) - target)) first = s;
  const before = new Map(first.pairs.map((p) => [p.id, p]));
  const txBase = new Map();
  for (const s of snaps.slice(0, -1)) for (const q of s.pairs) {
    if (!q || !Number.isFinite(q.tx)) continue;
    const cur = txBase.get(q.id);
    if (!cur || Math.abs(Date.parse(s.at) - target) < Math.abs(Date.parse(cur.at) - target)) txBase.set(q.id, { at: s.at, tx: q.tx });
  }
  const rows = [];
  for (const p of last.pairs) {
    const b = before.get(p.id);
    if (!b) continue;
    const tb = txBase.get(p.id);
    const vol = Math.max(0, (+p.vol || 0) - (+b.vol || 0));
    const tx = tb && Number.isFinite(p.tx) ? Math.max(0, p.tx - tb.tx) : 0;
    if (!vol && !tx) continue;
    const name = p.s0 && p.s1 ? `${p.s0}/${p.s1}` : `${p.id.slice(0, 6)}…`;
    rows.push({ id: p.id, name, t0: p.t0, t1: p.t1, vol, tx, usd: +p.usd || 0 });
  }
  rows.sort((a, b) => b.vol - a.vol || b.tx - a.tx);
  return {
    from: first.at, to: last.at, days: (Date.parse(last.at) - Date.parse(first.at)) / DAY,
    vol: rows.reduce((s, r) => s + r.vol, 0), tx: rows.reduce((s, r) => s + r.tx, 0), rows,
    stale: now ? now - Date.parse(last.at) > 3 * DAY : false,
  };
}

/**
 * The two tokens of a KoinDX pair when both are on our verified list: [symbol, symbol], KOIN first; else null.
 * By address, never by symbol (anyone can call a token "vUSDT"). KoinDX gives KOIN and VHP no address in its own list, so
 * the tokens come from what the pair contract itself says (`pairs`: site/known-contracts/koindx-pairs.json); a pair newer
 * than that file counts only when KoinDX gave both addresses. verified: address -> symbol.
 */
export function verifiedPair(row, verified, pairs) {
  const tokens = own(pairs, row.id) ?? [row.t0, row.t1];
  if (!verified || !Array.isArray(tokens) || tokens.length !== 2) return null;
  const [a, b] = tokens.map((t) => verified.get(t));
  if (!a || !b || a === b) return null;
  return tokens[1] === KOIN ? [b, a] : [a, b];
}

/** What the page shows, from the published file. null when there is nothing yet. */
export function summarizeWeek(data, now) {
  if (!data || !data.cursorAt || !data.days) return null;
  const end = Date.parse(data.cursorAt);
  if (!end) return null;
  // one window for everything: the 7 UTC days up to the last block read (today is partial)
  const keys = Object.keys(data.days).sort().filter((k) => k <= data.cursorAt.slice(0, 10)).slice(-7);
  if (!keys.length) return null;
  const start = Date.parse(`${keys[0]}T00:00:00Z`);
  let tx = 0;
  const wallets = new Set();
  const calls = {};
  let peak = null; // the busiest day
  for (const k of keys) {
    const d = data.days[k] || {};
    const n = Number(d.tx) || 0;
    tx += n;
    if (n > 0 && (!peak || n > peak.tx)) peak = { day: k, tx: n };
    for (const p of d.payers || []) wallets.add(p);
    for (const [c, n] of Object.entries(d.calls || {})) calls[c] = (own(calls, c) || 0) + (Number(n) || 0);
  }
  const system = (data.system || []).filter((e) => e && Date.parse(e.at) >= start && Date.parse(e.at) <= end)
    .map((e) => ({ at: e.at, op: e.op, on: !!e.on, target: isAddr(e.target) ? e.target : '', label: isAddr(e.target) ? labelOf(data, e.target) : '' }));
  const busiest = Object.entries(calls).filter(([c]) => isAddr(c)).map(([id, n]) => ({ id, n, label: labelOf(data, id) }))
    .sort((a, b) => b.n - a.n).slice(0, 10);
  const f = data.fund;
  const fund = f && Array.isArray(f.projects) ? f.projects
    .filter((p) => p && (p.status === 'active' || p.status === 'upcoming'))
    .map((p) => ({ ...p, votes: Number(p.votes) || 0, isNew: !!p.firstSeen && Date.parse(p.firstSeen) >= start }))
    .sort((a, b) => b.votes - a.votes) : null; // most votes first: the order the fund pays in
  const plan = fund ? fundPlan(f.payout, fund) : null;
  if (fund) for (const p of fund) { p.plan = (plan && plan.by[p.id]) || null; p.replacedBy = replacedBy(fund, p.id); }
  return {
    from: keys[0], to: data.cursorAt, tx, perDay: tx / Math.max(1, (end - start) / DAY), peak, wallets: wallets.size, system, busiest, fund,
    payout: plan ? { at: plan.at, budget: plan.budget } : null,
    koindx: weeklyPairs(data.koindx, now),
    koindxWait: koindxWait(data.koindx, now),
    stale: now ? now - end > 3 * DAY : false,
  };
}

/**
 * Why there is no KoinDX week yet, in plain words for the page (walk-through, 2026-12-16: the tile showed "?").
 * null when a week can be shown. { short, text } otherwise.
 */
export function koindxWait(hist, now) {
  const snaps = (hist || []).filter((h) => h && h.at && Array.isArray(h.pairs) && Number.isFinite(Date.parse(h.at)));
  if (snaps.length >= 2) return null;
  if (!snaps.length) {
    return { short: 'Not read yet', text: 'KoinDX\'s trade totals have not been read yet. They are read once a day; a week shows after two readings.' };
  }
  const next = Date.parse(snaps[0].at) + 20 * 3600e3;
  const late = now && now > next + 12 * 3600e3;
  return late
    ? { short: 'Not read lately', text: 'KoinDX\'s trade totals were read once, but not since: their site may be down. A week shows after a second reading.' }
    : { short: 'Tomorrow', text: `KoinDX's trade totals were read once. A week shows after the second reading, from ${new Date(next).toISOString().slice(0, 16).replace('T', ' ')} UTC.` };
}

/** Checks a file before the build publishes it or the page uses it. Returns a list of problems (empty = fine). */
export function validateWeek(file) {
  const p = [];
  const obj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  const iso = (t) => typeof t === 'string' && t.length <= 30 && Number.isFinite(Date.parse(t));
  if (!obj(file)) return ['not an object'];
  if (file.standard !== 'koinos-this-week/1') p.push('wrong standard');
  if (!count(file.cursor)) p.push('bad cursor');
  if (file.cursorAt !== null && !iso(file.cursorAt)) p.push('bad cursorAt');
  if (!obj(file.days)) p.push('no days');
  else {
    if (Object.keys(file.days).length > KEEP_DAYS + 2) p.push('too many days');
    for (const [k, d] of Object.entries(file.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) { p.push(`bad day ${k.slice(0, 20)}`); continue; }
      if (!obj(d) || !count(d.tx) || !count(d.blocks) || !Array.isArray(d.payers) || d.payers.length > MAX_PAYERS || !obj(d.calls)) { p.push(`bad day data ${k}`); continue; }
      if (!d.payers.every(isAddr)) p.push(`bad payer ${k}`);
      if (Object.keys(d.calls).length > TOP_CALLS * 50) p.push(`too many calls ${k}`);
      for (const [c, n] of Object.entries(d.calls)) if (!isAddr(c) || !count(n)) { p.push(`bad call count ${k}`); break; }
    }
  }
  if (!Array.isArray(file.system) || file.system.length > 1000) p.push('no system list');
  else for (const e of file.system) if (!obj(e) || !iso(e.at) || typeof e.op !== 'string' || (e.target !== null && !isAddr(e.target))) { p.push('bad system change'); break; }
  if (!obj(file.labels)) p.push('no labels');
  else for (const [k, v] of Object.entries(file.labels)) if (!isAddr(k) || !obj(v) || typeof v.l !== 'string' || v.l.length > 120 || typeof v.kind !== 'string') { p.push('bad label'); break; }
  if (!Array.isArray(file.koindx) || file.koindx.length > KEEP_SNAPSHOTS + 5) p.push('no KoinDX list');
  else for (const snap of file.koindx) {
    if (!obj(snap) || !iso(snap.at) || !Array.isArray(snap.pairs) || snap.pairs.length > 5000) { p.push('bad KoinDX snapshot'); break; }
    if (!snap.pairs.every((q) => obj(q) && isAddr(q.id) && typeof q.s0 === 'string' && typeof q.s1 === 'string' && Number.isFinite(q.vol) && Number.isFinite(q.usd) && (q.tx === null || Number.isFinite(q.tx)))) { p.push('bad KoinDX pair'); break; }
  }
  if (file.fund !== null && file.fund !== undefined) {
    const f = file.fund;
    if (!obj(f) || !Array.isArray(f.projects) || f.projects.length > 100) p.push('bad fund');
    else if (!f.projects.every((q) => obj(q) && Number.isSafeInteger(q.id) && typeof q.title === 'string' && typeof q.desc === 'string' && Number.isFinite(q.votes) && Number.isFinite(q.koinMonth) && Number.isFinite(q.start) && Number.isFinite(q.end) && typeof q.status === 'string')) p.push('bad fund proposal');
    else if (f.payout !== null && f.payout !== undefined && (!obj(f.payout) || !Number.isFinite(f.payout.at) || (f.payout.budget !== null && !Number.isFinite(f.payout.budget)))) p.push('bad fund payout');
  }
  return p;
}
