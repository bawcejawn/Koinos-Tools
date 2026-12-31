// The Mana sponsor (Mana Station): set it up, read it, run it, buy a plan, and send transactions it pays for.
// Works in the browser and Node.js. This file never sees a private key unless a signer object is passed in.
//
// Set up = ONE transaction from a NEW, empty wallet account (the station's address), two operations:
//   1. upload_contract: the template code (its SHA-256 must be a build this repo published), all three
//      "authorizes" switches on;
//   2. initialize: the KOIN contract, the owner and the station's limits (the owner can change the limits later).
// Then the owner sends it KOIN (its Mana comes from that KOIN and refills by itself) and adds senders or prices.
//
// A sponsored transaction: payer = the station, payee = the sender, the sender signs it; the station's contract
// decides (see contract/assembly/ManaSponsor.ts) and pays only what its rules allow.

import { Contract, Transaction, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances } from '../../allowances/src/sealed.js';
import {
  checkHeader, checkNetwork, checkSetupProof, checkedSigner, refuser, sha256Hex, signAndSend,
} from '../../token-lock/src/lock.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { ENTRY, MANA_SPONSOR_ABI } from './abi.js';
import { checkUpgraderChoice, describeUpgrade, readUpgrade } from '../../kit/src/upgrade.js';
import { isKoinosAddress } from '../../kit/src/address.js';

export const TEMPLATE = 'koinos-tools-mana-sponsor/5';
export const TEMPLATE_V4 = 'koinos-tools-mana-sponsor/4';
export const TEMPLATE_V3 = 'koinos-tools-mana-sponsor/3';
// SHA-256 of every station build this repo published -> template. Keep old ones once used on mainnet.
export const TEMPLATE_CODE = Object.freeze({
  // /3 (Carl, 2026-12-18): open mode (set_open): any wallet, no sign-up, per-wallet day and week limits, a daily pool
  // for all of them, an optional hourly pace, covered contracts only, signed by the wallet. /2 added the shared
  // upgrade rule (tools/kit/src/upgrade.js): Carl's own station gets an upgrade wallet (2-day notice before new code);
  // every station other people make is sealed for good. /1 (cc594256…) and /2 (dddd549f…) were never on mainnet, so
  // they are dropped.
  'd4533ced21d504f6dc047e322b73fbef7b4d234311b181728f8ff4d7df821261': TEMPLATE_V3, // Carl's own station (Dec 19)
  // /4 (Carl, 2026-12-20: "cut of each plan sale"): /3 plus Koinos Tools' share of every plan and ticket sale (FEE_BPS
  // to FEE_TO, fixed in the code), and the 50 KOIN set-up fee.
  '4c1775f616ed8b2de28febea2054445c7dc56f5af76aefc6f8085c605ed2c9af': TEMPLATE_V4,
  // /5 (Carl, 2026-12-20: staking with free Mana, "rock solid"): /4 plus paired approvals (set_pairs): one approve the
  // station pays for, only right before the owner-listed call with the same amount. Every new station is set up from
  // /5, and Carl's /3 station upgrades to it.
  '09cda1df989c4732e8d399f362e7aa098d593e7a57ce6c13712cd72b342ff6d1': TEMPLATE,
});
// /3 is allowed only at these addresses (Carl's own station, set up Dec 19 before fees existed), and an upgrade may
// only bring in the newest code: so no station can get back to fee-free code.
export const LEGACY_STATIONS = Object.freeze(['18VkxffUCmCc23zS51mkrbijn7ibLNZXHN']);
// Templates with open mode, and templates that pay Koinos Tools a share of each sale.
export const OPEN_TEMPLATES = Object.freeze([TEMPLATE_V3, TEMPLATE_V4, TEMPLATE]);
export const FEE_TEMPLATES = Object.freeze([TEMPLATE_V4, TEMPLATE]);
// Templates with paired approvals (set_pairs, get_pairs).
export const PAIR_TEMPLATES = Object.freeze([TEMPLATE]);
// Koinos Tools' share of every sale on a /4 station: 1,000 basis points = 10%, to Carl's fee address. The contract
// holds the same numbers (FEE_BPS, FEE_TO bytes); a test checks they match.
export const FEE_BPS = 1_000n;
export const FEE_TO = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
/** The fee on a sale (rounded up: the owner's part is rounded down), exactly as the contract works it out. */
export const feeOf = (amount) => {
  const a = BigInt(amount);
  const keep = 10_000n - FEE_BPS;
  return a - ((a / 10_000n) * keep + ((a % 10_000n) * keep) / 10_000n);
};
/** The fee on a sale from buyer to treasury: none when either is the fee address itself. */
/** The one-time set-up fee every /4 station pays FEE_TO from its own KOIN inside initialize: 50 KOIN (8 decimals). */
export const SETUP_FEE = 50n * 100_000_000n;
/**
 * KOIN the new account needs before Set up: the 50 KOIN fee plus the upload's Mana. On mainnet the upload took more
 * than 60 Mana (Carl's station, Dec 19), so ask for 150 there; a test chain only needs the fee and a little Mana.
 * Counted in Mana, not KOIN: KOIN's transfer needs the sender's Mana to cover it, and the upload's Mana is charged at
 * the end of the same transaction.
 */
export const setupKoinNeeded = ({ mainnet = false } = {}) => SETUP_FEE + (mainnet ? 100n : 1n) * 100_000_000n;
const formatKoin = (v) => utils.formatUnits(String(v), 8);
export const feeFor = (amount, { buyer = '', treasury = '' } = {}) => (buyer === FEE_TO || treasury === FEE_TO ? 0n : feeOf(amount));
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
export const UPGRADE_CODES = Object.freeze({ [TEMPLATE_SHA256]: TEMPLATE });
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const MANA = 100_000_000n;
export const DAY_MS = 86_400_000;
export const MAX_CONTRACTS = 5;
export const MAX_LABEL = 40;
export const MAX_RC_HARD = 1_000n * MANA;
export const MAX_MANA_DAY = 1_000_000n * MANA;
export const MAX_UNIT = 1_000_000_000_000n;
export const MAX_WEEK = 7_000_000n * MANA;
export const MAX_TARGETS = 32;
export const HOUR_MS = 3_600_000;
// Entry points open mode never pays for (KCS-4 transfer, approve, burn).
export const NEVER_COVERED = Object.freeze([0x27f576ca, 0x74e21680, 0x859facc5]);
export const TERMS = 'Prepaid, paid straight to the station owner. No refunds and no auto-renew: a plan ends on its end date unless renewed, at the price then. The station pays the sender\'s Mana up to the daily amount (UTC days); each transaction counts its full Mana limit. The station pays only while it has Mana: the owner keeps it funded. The owner may pause the station or remove a sender for abuse; that time is not refunded. Not redeemable for KOIN or cash.';
export const MAINNET_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
// The stablecoins Carl's Mana Station took (both 8 decimals, bridged by Vortex). The Vortex bridge has been paused
// since 2026-12-12, so the page doesn't suggest them for now; an owner may still collect in them (mana-sponsor.js).
export const MAINNET_TOKENS = Object.freeze({
  vUSDT: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh',
  vUSDC: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj',
});
// Stations the page offers in its pick list (Carl, 2026-12-19: "how is anyone going to use a station when there's no
// address to pull from?"). The page still reads and proves each one (template fingerprint) before showing it.
export const KNOWN_STATIONS = Object.freeze({
  mainnet: Object.freeze([
    Object.freeze({ address: '18VkxffUCmCc23zS51mkrbijn7ibLNZXHN', name: 'Carl\'s Mana Station (Knode Games)' }),
  ]),
});
// Carl's introductory prices from Mana Station (2026-10-19), per payment token of 8 decimals:
// 1,000 Mana a day costs $0.03 for 1 day, $0.20 for 7 days, $0.75 for 30 days; a big-upload ticket costs $0.05 per
// 1,000 Mana, at least 5,000 Mana ($0.25). One purchase at most 500 vUSDT or 100 vUSDC.
export const DEFAULT_PRICES = Object.freeze({
  price_1d: 3_000_000n, price_7d: 20_000_000n, price_30d: 75_000_000n, big_per_1000: 5_000_000n, big_min_mana: 5_000n * MANA,
});
export const DEFAULT_MAX_PER_PURCHASE = Object.freeze({ vUSDT: 500n * 100_000_000n, vUSDC: 100n * 100_000_000n });

const stationContract = (address, provider, signer) => new Contract({ id: address, abi: MANA_SPONSOR_ABI, provider, signer });
const big = (v) => BigInt(v ?? 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (x) => JSON.parse(JSON.stringify(x));

export const units = (v, what) => {
  if (typeof v === 'bigint' && v >= 0n) return v;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return BigInt(v);
  throw new Error(`${what}: a whole number (like 5000000n or "5000000").`);
};

/** Whole Mana (like "12.5") to base units. */
export function manaUnits(text, what = 'Mana') {
  const m = /^\s*(\d{1,9})(?:\.(\d{1,8}))?\s*$/.exec(String(text ?? ''));
  if (!m) throw new Error(`${what}: a number of Mana, like 50 or 2.5.`);
  return BigInt(m[1]) * MANA + BigInt((m[2] ?? '').padEnd(8, '0'));
}

/** Base units to whole Mana text ("12.5"). */
export function manaText(v) {
  const n = big(v);
  const whole = n / MANA;
  const frac = (n % MANA).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** What the contract charges: ceil(whole Mana rounded up x price per 1,000 / 1,000). */
export function priceFor(manaBase, per1000) {
  const whole = (big(manaBase) + MANA - 1n) / MANA;
  return (whole * big(per1000) + 999n) / 1000n;
}

/** The price of 1, 7 or 30 days from a price row (null when that term is not offered). */
export function planPrice(row, manaPerDay, days) {
  const t = days === 1 ? row.price1d : days === 7 ? row.price7d : days === 30 ? row.price30d : 0n;
  return t > 0n ? priceFor(manaPerDay, t) : null;
}

/** Checks a station's limits. Throws in plain words. Returns them as whole numbers. */
export function checkRules({
  max_rc, free_day_cap = 0n, keep_mana = 0n, sell_cap = 0n, big_cap = 0n, treasury = '', min_plan_mana = 0n, gift_day_cap = 0n,
} = {}, { station } = {}) {
  const r = {
    max_rc: units(max_rc, 'Most Mana per transaction'), free_day_cap: units(free_day_cap, 'Free Mana a day'),
    keep_mana: units(keep_mana, 'Mana to keep'), sell_cap: units(sell_cap, 'Mana a day for sale'), big_cap: units(big_cap, 'Big-upload Mana'),
    treasury: String(treasury ?? ''), min_plan_mana: units(min_plan_mana, 'Smallest plan'), gift_day_cap: units(gift_day_cap, 'Gift Mana a day'),
  };
  if (r.max_rc <= 0n || r.max_rc > MAX_RC_HARD) throw new Error('Most Mana per transaction: more than 0, at most 1,000 Mana.');
  for (const k of ['free_day_cap', 'sell_cap', 'big_cap', 'min_plan_mana', 'gift_day_cap']) if (r[k] > MAX_MANA_DAY) throw new Error('Daily amounts: at most 1,000,000 Mana.');
  if (r.keep_mana > 1_000_000_000n * MANA) throw new Error('Mana to keep: at most 1,000,000,000.');
  if (r.treasury && (!ADDRESS.test(r.treasury) || r.treasury === station)) throw new Error('Payments go to: a wallet address (not the station), or empty for the owner.');
  return r;
}

const rulesArgs = (r) => ({
  max_rc: String(r.max_rc), free_day_cap: String(r.free_day_cap), keep_mana: String(r.keep_mana), sell_cap: String(r.sell_cap),
  big_cap: String(r.big_cap), ...(r.treasury ? { treasury: r.treasury } : {}), min_plan_mana: String(r.min_plan_mana),
  gift_day_cap: String(r.gift_day_cap),
});

/**
 * Checks a set-up: the KOIN contract, the owner, the limits and the upgrade wallet ('' = sealed for good: every
 * station other people make; Carl's own station names its separate upgrade wallet).
 */
export function checkSettings({ koin, owner, rules, upgrader = '' } = {}, { station } = {}) {
  if (!ADDRESS.test(String(koin ?? ''))) throw new Error('KOIN: the KOIN contract\'s address.');
  if (!isKoinosAddress(String(owner ?? ''))) throw new Error('Owner: a Koinos wallet address (check it for typos).');
  if (station && owner === station) throw new Error('Owner: use your own wallet, not the station\'s new account.');
  if (owner === koin) throw new Error('Owner: a wallet, not the KOIN contract.');
  if (upgrader !== '' && !isKoinosAddress(upgrader)) throw new Error('Upgrade wallet: a Koinos wallet address, or leave it empty to seal the code for good.');
  if (upgrader !== '' && (upgrader === station || upgrader === koin)) throw new Error('Upgrade wallet: a separate wallet, not the station\'s own account or the KOIN contract.');
  return { koin, owner, rules: checkRules(rules, { station }), upgrader };
}

/** The two set-up operations. */
export async function buildSetupOperations({ wallet, bytecode, settings }) {
  if (!ADDRESS.test(String(wallet))) throw new Error('Pick the new station account.');
  const s = checkSettings(settings, { station: wallet });
  const { utils } = await import('koilib');
  const upload = {
    upload_contract: {
      contract_id: wallet,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(MANA_SPONSOR_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await stationContract(wallet).functions.initialize(
    { koin: s.koin, owner: s.owner, rules: rulesArgs(s.rules), ...(s.upgrader ? { upgrader: s.upgrader } : {}) }, { onlyOperation: true },
  );
  return [upload, operation];
}

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the station address. */
export function verifySetupTransaction(tx, { wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== wallet) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the station');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

// ---------- reading ----------

export function normalizeRules(r = {}) {
  return {
    maxRc: big(r.max_rc), freeDayCap: big(r.free_day_cap), keepMana: big(r.keep_mana), sellCap: big(r.sell_cap),
    bigCap: big(r.big_cap), treasury: r.treasury ?? '', minPlanMana: big(r.min_plan_mana), giftDayCap: big(r.gift_day_cap),
  };
}

export function normalizeInfo(r = {}) {
  return {
    template: r.template ?? '', koin: r.koin ?? '', owner: r.owner ?? '', rules: normalizeRules(r.rules ?? {}), paused: Boolean(r.paused),
    sold: big(r.sold), bigOpen: big(r.big_open), freeDay: big(r.free_day), freeUsed: big(r.free_used), giftUsed: big(r.gift_used),
    paidSenders: [...(r.paid_senders ?? [])], setupTransaction: r.setup_transaction ?? '', setupHeight: big(r.setup_height),
    offeredOwner: r.offered_owner ?? '',
  };
}

export function normalizePlan(p = {}) {
  return {
    sender: p.sender ?? '', buyer: p.buyer ?? '', label: p.label ?? '', manaPerDay: big(p.mana_per_day), until: Number(p.until ?? 0),
    allowTransfers: Boolean(p.allow_transfers), contracts: [...(p.contracts ?? [])], paid: Boolean(p.paid), token: p.token ?? '',
    paidTotal: big(p.paid_total), usedToday: big(p.used_today), usedTotal: big(p.used_total), txCount: big(p.tx_count),
    addedAt: Number(p.added_at ?? 0), giftPerDay: big(p.gift_per_day), giftUntil: Number(p.gift_until ?? 0), giftUsedToday: big(p.gift_used_today),
  };
}

export function normalizePrice(p = {}) {
  return {
    token: p.token ?? '', price1d: big(p.price_1d), price7d: big(p.price_7d), price30d: big(p.price_30d),
    bigPer1000: big(p.big_per_1000), bigMinMana: big(p.big_min_mana), maxPerPurchase: big(p.max_per_purchase), active: Boolean(p.active),
  };
}

export function normalizeTicket(t = {}) {
  return {
    payee: t.payee ?? '', buyer: t.buyer ?? '', mana: big(t.mana), remaining: big(t.remaining), until: Number(t.until ?? 0),
    token: t.token ?? '', paid: big(t.paid),
  };
}

/** What a sender may use today (base units): its plan while it runs, plus a running gift. */
export function limitToday(plan, nowMs = Date.now()) {
  if (!plan?.sender) return 0n;
  const base = plan.until === 0 || nowMs < plan.until ? plan.manaPerDay : 0n;
  return base + (plan.giftUntil > nowMs ? plan.giftPerDay : 0n);
}

/** A sender's state in words: 'none' | 'ended' | 'active'. */
export function senderStatus(plan, nowMs = Date.now()) {
  if (!plan?.sender) return 'none';
  return limitToday(plan, nowMs) > 0n ? 'active' : 'ended';
}

/**
 * Reads a station: { exists, isStation, knownTemplate, codeSha256, sealed, proven, info, prices, upgrade, upgradeText,
 * upgradeLevel, reason }. sealed: all three "authorizes" switches are on (its key counts for nothing). The code itself
 * is sealed for good or upgradeable openly (upgradeLevel; tools/kit/src/upgrade.js); an announced upgrade to code this
 * site did not publish makes proven false. Use it only when knownTemplate, sealed and proven are all true.
 */
export async function readStation({ provider, nodeUrl, legacy = LEGACY_STATIONS }, address) {
  if (!ADDRESS.test(String(address))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  // A test may name its own stand-in for Carl's station (an upgrade rehearsal); never on mainnet, or if unsure.
  if (legacy !== LEGACY_STATIONS) {
    const chainId = await provider.getChainId().catch(() => null);
    if (chainId === null || isMainnetChainId(chainId)) legacy = LEGACY_STATIONS;
  }
  // /3 has no fees: only Carl's own station may run it. Anyone else's /3 is someone skipping the fees.
  if (knownTemplate === TEMPLATE_V3 && !legacy.includes(address)) {
    return { exists: true, isStation: false, knownTemplate: null, codeSha256: state.codeSha256, sealed: false, proven: false, reason: 'This contract runs an old Mana Station code that only Koinos Tools\' own station may use. Do not use it.' };
  }
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isStation: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a Mana station published by Koinos Tools.' };
  const c = stationContract(address, provider);
  const info = normalizeInfo((await c.functions.get_station_info({})).result);
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This station is not set up yet.' };
  const chainId = await provider.getChainId().catch(() => '');
  if (!chainId) return { ...base, info, reason: 'The node did not say which chain it is on. Try again.' }; // the KOIN check below needs it
  if (isMainnetChainId(chainId) && info.koin !== MAINNET_KOIN) return { ...base, info, reason: `It was set up with a KOIN contract that is not the real one (${MAINNET_KOIN}). Do not use it.` };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    // A station set up with fee-free /3 code and upgraded later skipped the set-up fee: only Carl's own may have done so.
    const setupCodes = legacy.includes(address) ? TEMPLATE_CODE
      : Object.fromEntries(Object.entries(TEMPLATE_CODE).filter(([, t]) => t !== TEMPLATE_V3));
    proof = await checkSetupProof(provider, address, info, { initializeEntry: ENTRY.initialize, codes: setupCodes });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it.` };
  const upgrade = await readUpgrade({ provider, contract: address, abi: MANA_SPONSOR_ABI });
  const head = await provider.getHeadInfo().catch(() => null);
  const said = describeUpgrade(upgrade, { now: Number(head?.head_block_time ?? Date.now()), codes: UPGRADE_CODES, mainnet: isMainnetChainId(chainId) });
  if (said.level === 'danger') return { ...base, info, upgrade, reason: said.text };
  const prices = ((await c.functions.get_prices({})).result?.prices ?? []).map(normalizePrice);
  // An allowance the address's key gave BEFORE the set-up survives it (the station's code refuses new ones after), and
  // its spender could take the station's KOIN, and so its Mana, or anything sent to it. Our set-up refuses such an
  // address, but a station set up by hand may have one (audit 2026-12-22).
  const allowances = await checkStationAllowances(provider, address, { info, prices, mainnet: isMainnetChainId(chainId) });
  // flagged: the owner may still open it, to take its KOIN out (Withdraw only); nobody else may (audit 2026-12-22).
  if (allowances.rows.length) return { ...base, info, upgrade, prices, flagged: true, reason: allowanceDanger(allowances.rows) };
  const allowanceWarning = allowances.complete ? '' : ALLOWANCE_UNCHECKED;
  return { ...base, proven: true, info, prices, upgrade, upgradeText: said.text, upgradeLevel: said.level, allowanceWarning };
}

export const ALLOWANCE_UNCHECKED = 'This node could not check whether the station\'s address gave anyone permission to move its tokens before its set-up. Don\'t buy a plan or send it KOIN until the check passes: read it again, or pick another node.';

const toHexBytes = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromB64 = (text) => utils.decodeBase64url(String(text ?? '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

/**
 * Token allowances the station's address gave before its set-up (KOIN and VHP on mainnet, the station's KOIN, its
 * payment tokens, and every token its history shows an approve for). Only the history up to the set-up transaction
 * is read: nothing can approve for the station after it. Returns { rows, complete }; a failed check is incomplete.
 */
export async function checkStationAllowances(provider, address, { info, prices = [], mainnet = false, deps = {} } = {}) {
  const check = deps.checkAccountAllowances ?? checkAccountAllowances;
  const untilTransaction = info?.setupTransaction ? `0x${toHexBytes(fromB64(info.setupTransaction))}` : undefined;
  const extraTokens = [...new Set([info?.koin, ...prices.map((p) => p.token)].filter((t) => ADDRESS.test(String(t ?? ''))))];
  try {
    const r = await check(provider, address, { network: mainnet ? 'mainnet' : 'test', extraTokens, untilTransaction });
    return { rows: r.rows ?? [], complete: Boolean(r.complete) && Boolean(untilTransaction) };
  } catch {
    return { rows: [], complete: false };
  }
}

export function allowanceDanger(rows) {
  const r = rows[0];
  const token = r.token?.symbol || r.token?.address || 'a token';
  return `Before its set-up, this station's address gave ${r.spender} permission to move its ${token}${rows.length > 1 ? ` (and ${rows.length - 1} more)` : ''}. That permission still works: the spender could take the station's KOIN, and so its Mana, or anything sent to it. Don't buy from it, fund it or take it over.`;
}

export async function readSender(provider, station, sender) {
  return normalizePlan((await stationContract(station, provider).functions.get_sender({ address: sender })).result ?? {});
}

export async function readTicket(provider, station, payee) {
  return normalizeTicket((await stationContract(station, provider).functions.get_ticket({ address: payee })).result ?? {});
}

/** Every sender, in address order (pages of 50). */
export async function listSenders(provider, station, { max = 1000 } = {}) {
  const c = stationContract(station, provider);
  const out = [];
  let start;
  while (out.length < max) {
    const { result } = await c.functions.list_senders(start ? { start, limit: 50 } : { limit: 50 });
    const page = (result?.plans ?? []).map(normalizePlan).filter((p) => p.sender !== start);
    if (!page.length) break;
    out.push(...page);
    start = page.at(-1).sender;
  }
  return out.slice(0, max);
}

/**
 * Would the station pay for this call right now? { ok, reason, leftToday, leftWeek, kind }. kind: 'sender', 'ticket'
 * or 'open' (open mode). An app asks this before the person signs, to pick who pays. In open mode the real
 * transaction must also be signed by `sender` (would_pay can't check a signature that does not exist yet).
 */
export async function wouldPay(provider, station, { sender, rc, contract, entryPoint, pair = null }) {
  if (pair && !ADDRESS.test(String(pair.contract))) throw new Error('Paired call: the contract\'s address (1...).');
  const extra = pair ? { pair_contract: pair.contract, pair_entry_point: Number(pair.entryPoint), amount: String(units(pair.amount, 'Amount')) } : {};
  const { result } = await stationContract(station, provider).functions.would_pay({
    sender, rc: String(units(rc, 'Mana limit')), contract, entry_point: Number(entryPoint), ...extra,
  });
  return {
    ok: Boolean(result?.ok), reason: result?.reason ?? '', leftToday: big(result?.left_today), leftWeek: big(result?.left_week),
    kind: result?.kind ?? '',
  };
}

export function normalizeOpen(r = {}) {
  const rules = r.rules ?? {};
  const c = r.counters ?? {};
  return {
    on: Boolean(rules.on), walletDay: big(rules.wallet_day), walletWeek: big(rules.wallet_week), poolDay: big(rules.pool_day),
    hourPct: Number(rules.hour_pct ?? 0),
    targets: (rules.targets ?? []).map((t) => ({ contract: t.contract ?? '', entryPoint: Number(t.entry_point ?? 0) })),
    day: Number(c.day ?? 0), usedDay: big(c.used_day), hour: Number(c.hour ?? 0), usedHour: big(c.used_hour),
    usedTotal: big(c.used_total), txCount: big(c.tx_count),
  };
}

export function normalizeOpenWallet(w = {}) {
  return {
    wallet: w.wallet ?? '', day: Number(w.day ?? 0), usedDay: big(w.used_day), week: Number(w.week ?? 0), usedWeek: big(w.used_week), usedTotal: big(w.used_total),
    txCount: big(w.tx_count), firstAt: Number(w.first_at ?? 0), blocked: Boolean(w.blocked),
  };
}

/** Open mode: its limits, covered contracts and what all open wallets used today and this hour. */
export async function readOpen(provider, station) {
  return normalizeOpen((await stationContract(station, provider).functions.get_open({})).result ?? {});
}

/** Koinos Tools' share of each sale on a /4 station, and its set-up fee: { bps, to, setupFee } as the station says. */
export async function readFee(provider, station) {
  const r = (await stationContract(station, provider).functions.get_fee({})).result ?? {};
  return { bps: Number(r.fee_bps ?? 0), to: r.fee_to ?? '', setupFee: BigInt(r.setup_fee ?? 0) };
}

/** Paired approvals on a /5 station: [{ token, spender, entryPoint, amountField }] (empty = off). */
export async function readPairs(provider, station) {
  const r = (await stationContract(station, provider).functions.get_pairs({})).result ?? {};
  return (r.rules ?? []).map((p) => ({
    token: p.token ?? '', spender: p.spender ?? '', entryPoint: Number(p.entry_point ?? 0), amountField: Number(p.amount_field ?? 0), wires: wiresOf(p.wires),
  }));
}

// koilib gives a HEX field as "0x0202..."; one wire type per byte.
function wiresOf(hex) {
  const h = String(hex ?? '').replace(/^0x/i, '');
  const out = [];
  for (let k = 0; k + 1 < h.length; k += 2) out.push(Number.parseInt(h.slice(k, k + 2), 16));
  return out;
}
const wiresHex = (wires) => `0x${wires.map((w) => w.toString(16).padStart(2, '0')).join('')}`;
const WIRE_TYPES = new Set([0, 1, 2, 5]);

const NOT_PAIRED = new Set([0, 0x27f576ca, 0x74e21680, 0x859facc5]); // none, transfer, approve, burn
/** Checks paired approvals exactly as set_pairs does, before anything is signed. */
export function checkPairs(pairs, { station = '' } = {}) {
  if (!Array.isArray(pairs) || pairs.length > 8) throw new Error('Paired approvals: at most 8.');
  const seen = new Set();
  return pairs.map((p, k) => {
    const n = `Paired approval ${k + 1}`;
    if (!isKoinosAddress(String(p.token)) || !isKoinosAddress(String(p.spender))) throw new Error(`${n}: the token and the contract, as addresses (checked).`);
    if (p.token === p.spender) throw new Error(`${n}: the token and the contract must differ.`);
    if (p.token === station || p.spender === station) throw new Error(`${n}: never the station itself.`);
    const entryPoint = Number(p.entryPoint);
    if (!Number.isInteger(entryPoint) || entryPoint < 0 || entryPoint > 0xffffffff || NOT_PAIRED.has(entryPoint)) throw new Error(`${n}: the contract's method number (not a transfer, approve or burn).`);
    const wires = Array.isArray(p.wires) ? p.wires.map(Number) : [];
    if (wires.length < 1 || wires.length > 32 || !wires.every((w) => WIRE_TYPES.has(w))) throw new Error(`${n}: the method's argument layout, 1 to 32 fields, each a wire type 0, 1, 2 or 5.`);
    const amountField = Number(p.amountField);
    if (!Number.isInteger(amountField) || amountField < 1 || amountField > wires.length || wires[amountField - 1] !== 0) throw new Error(`${n}: the amount's field number, a uint64 field of the layout.`);
    const key = `${p.token} ${p.spender} ${entryPoint}`;
    if (seen.has(key)) throw new Error(`${n} is listed twice.`);
    seen.add(key);
    return { token: p.token, spender: p.spender, entryPoint, amountField, wires };
  });
}

/** Open mode: what one wallet used today and this week (all 0 before its first paid transaction). */
export async function readOpenWallet(provider, station, wallet) {
  return normalizeOpenWallet((await stationContract(station, provider).functions.get_open_wallet({ address: wallet })).result ?? {});
}

/** The week number open mode counts in (weeks start Monday 00:00 UTC), and when the next one starts (ms). */
export function openWeek(nowMs = Date.now()) {
  const day = Math.floor(nowMs / DAY_MS);
  const week = Math.floor((day + 3) / 7);
  return { week, nextStart: (week * 7 - 3 + 7) * DAY_MS };
}

/** Checks open mode settings like the contract does; returns the set_open arguments. Mana amounts in base units. */
export function checkOpen({ on = false, walletDay = 0n, walletWeek = 0n, poolDay = 0n, hourPct = 0, targets = [] } = {}, { station } = {}) {
  const wd = units(walletDay, 'Mana a day for each wallet');
  const ww = units(walletWeek, 'Mana a week for each wallet');
  const pd = units(poolDay, 'Mana a day for all open wallets');
  if (wd > MAX_MANA_DAY || pd > MAX_MANA_DAY) throw new Error('Mana a day: at most 1,000,000.');
  if (ww > MAX_WEEK) throw new Error('Mana a week: at most 7,000,000.');
  const hp = Number(hourPct);
  if (!Number.isInteger(hp) || hp < 0 || hp > 100) throw new Error('Share of the day per hour: 0 to 100 (0 = no hourly pace).');
  if (!Array.isArray(targets) || targets.length > MAX_TARGETS) throw new Error('Covered contracts: at most 32.');
  const seen = new Set();
  const list = targets.map((t) => {
    const contract = String(t?.contract ?? '').trim();
    const entryPoint = Number(t?.entryPoint ?? 0);
    if (!ADDRESS.test(contract) || contract === station) throw new Error(`Covered contracts: "${contract}" is not a contract address.`);
    if (!Number.isInteger(entryPoint) || entryPoint < 0 || entryPoint > 0xffffffff) throw new Error('Covered method: a method number, or 0 for any.');
    if (NEVER_COVERED.includes(entryPoint)) throw new Error('Token transfers, approvals and burns can\'t be covered.');
    const key = `${contract}:${entryPoint}`;
    if (seen.has(key)) throw new Error(`Covered contracts: ${contract} is listed twice.`);
    seen.add(key);
    return { contract, entry_point: entryPoint };
  });
  if (on && (wd === 0n || pd === 0n)) throw new Error('Open mode on: set Mana a day for each wallet and for all of them.');
  if (on && !list.length) throw new Error('Open mode on: list at least one covered contract.');
  return { on: Boolean(on), wallet_day: String(wd), wallet_week: String(ww), pool_day: String(pd), hour_pct: hp, targets: list };
}

export async function quotePlan(provider, station, { sender, manaPerDay, days, token }) {
  const { result } = await stationContract(station, provider).functions.quote_plan({
    sender, mana_per_day: String(units(manaPerDay, 'Mana a day')), days: Number(days), token,
  });
  return { ok: Boolean(result?.ok), reason: result?.reason ?? '', price: big(result?.price), until: Number(result?.until ?? 0), terms: result?.terms ?? '' };
}

export async function quoteBigUpload(provider, station, { payee, mana, token }) {
  const { result } = await stationContract(station, provider).functions.quote_big_upload({ payee, mana: String(units(mana, 'Mana')), token });
  return { ok: Boolean(result?.ok), reason: result?.reason ?? '', price: big(result?.price), until: Number(result?.until ?? 0), terms: result?.terms ?? '' };
}

// ---------- building ----------

function checkContracts(list) {
  if (!Array.isArray(list) || list.length > MAX_CONTRACTS) throw new Error('Only these contracts: at most 5.');
  for (const a of list) if (!ADDRESS.test(String(a))) throw new Error(`Only these contracts: "${a}" is not an address.`);
  if (new Set(list).size !== list.length) throw new Error('Only these contracts: an address is listed twice.');
  return [...list];
}

function checkLabel(label) {
  const l = String(label ?? '').trim();
  if (l.length > MAX_LABEL) throw new Error('Name: at most 40 letters.');
  return l;
}

/** The owner's operation for one action on the station. kind: set_sender, gift_mana, remove_sender, set_rules, set_price,
 *  set_paused, set_open, set_pairs, set_open_block, set_owner (offer; '' cancels), accept_owner, withdraw. */
export async function buildOwnerOperation(station, kind, a = {}) {
  if (!ADDRESS.test(String(station))) throw new Error('Station: not a Koinos address.');
  const f = stationContract(station).functions;
  const op = async (name, args) => (await f[name](args, { onlyOperation: true })).operation;
  switch (kind) {
    case 'set_sender': {
      if (!ADDRESS.test(String(a.sender)) || a.sender === station) throw new Error('Sender: a wallet address.');
      const m = units(a.manaPerDay, 'Mana a day');
      if (m <= 0n || m > MAX_MANA_DAY) throw new Error('Mana a day: more than 0, at most 1,000,000.');
      const until = Number(a.until ?? 0);
      if (!Number.isSafeInteger(until) || until < 0) throw new Error('End: a date, or none.');
      return op('set_sender', {
        sender: a.sender, mana_per_day: String(m), until: String(until), allow_transfers: Boolean(a.allowTransfers),
        contracts: checkContracts(a.contracts ?? []), label: checkLabel(a.label),
      });
    }
    case 'gift_mana': {
      if (!ADDRESS.test(String(a.sender)) || a.sender === station) throw new Error('Wallet: a wallet address.');
      const days = Number(a.days);
      if (!Number.isInteger(days) || days < 0 || days > 365) throw new Error('How long: 0 to 365 days (0 ends the gift).');
      const m = days === 0 ? 0n : units(a.manaPerDay, 'Extra Mana a day');
      if (days > 0 && (m <= 0n || m > MAX_MANA_DAY)) throw new Error('Extra Mana a day: more than 0, at most 1,000,000.');
      return op('gift_mana', { sender: a.sender, mana_per_day: String(m), days });
    }
    case 'remove_sender':
      if (!ADDRESS.test(String(a.sender))) throw new Error('Sender: a wallet address.');
      return op('remove_sender', { address: a.sender });
    case 'set_rules':
      return op('set_rules', rulesArgs(checkRules(a.rules, { station })));
    case 'set_price': {
      if (!ADDRESS.test(String(a.token)) || a.token === station) throw new Error('Token: the payment token\'s address.');
      const p = {};
      for (const k of ['price_1d', 'price_7d', 'price_30d', 'big_per_1000']) {
        p[k] = units(a[k] ?? 0n, 'Price');
        if (p[k] > MAX_UNIT) throw new Error('Prices: at most 10,000 whole tokens per 1,000 Mana.');
      }
      p.big_min_mana = units(a.big_min_mana ?? 0n, 'Smallest ticket');
      if (p.big_min_mana > MAX_MANA_DAY) throw new Error('Smallest ticket: at most 1,000,000 Mana.');
      p.max_per_purchase = units(a.max_per_purchase ?? 0n, 'Most per purchase');
      return op('set_price', {
        token: a.token, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])), active: a.active !== false,
      });
    }
    case 'set_paused':
      return op('set_paused', { paused: Boolean(a.paused) });
    case 'set_open':
      return op('set_open', checkOpen(a, { station }));
    case 'set_pairs':
      return op('set_pairs', { rules: checkPairs(a.pairs ?? [], { station }).map((p) => ({ token: p.token, spender: p.spender, entry_point: p.entryPoint, amount_field: p.amountField, wires: wiresHex(p.wires) })) });
    case 'set_open_block':
      if (!ADDRESS.test(String(a.wallet)) || a.wallet === station) throw new Error('Wallet: a wallet address.');
      return op('set_open_block', { wallet: a.wallet, blocked: a.blocked !== false });
    case 'set_owner':
      if (a.owner === '') return op('set_owner', {}); // cancels the offer
      if (!isKoinosAddress(String(a.owner)) || a.owner === station) throw new Error('New owner: a wallet address (checked, not the station).');
      return op('set_owner', { address: a.owner });
    case 'accept_owner':
      return op('accept_owner', {});
    case 'withdraw': {
      if (!ADDRESS.test(String(a.to)) || a.to === station) throw new Error('To: a wallet address (not the station).');
      const v = units(a.value, 'Amount');
      if (v <= 0n) throw new Error('Take out more than 0 KOIN.');
      return op('withdraw', { to: a.to, value: String(v) });
    }
    default:
      throw new Error(`Unknown action: ${kind}`);
  }
}

/**
 * Buying a plan: two operations, signed by the buyer (and by the sender too when it is another wallet):
 * approve the station for exactly the price on the payment token, then buy_plan. maxPrice = the quoted price.
 */
export async function buildBuyPlan({ station, buyer, sender, manaPerDay, days, token, price, contracts = [], label = '' }) {
  for (const [v, what] of [[station, 'Station'], [buyer, 'Buyer'], [sender, 'Sender'], [token, 'Token']]) {
    if (!ADDRESS.test(String(v))) throw new Error(`${what}: not a Koinos address.`);
  }
  if (![1, 7, 30].includes(Number(days))) throw new Error('Days: 1, 7 or 30.');
  const m = units(manaPerDay, 'Mana a day');
  if (m < MANA || m > MAX_MANA_DAY) throw new Error('Mana a day: 1 to 1,000,000.');
  const p = units(price, 'Price');
  const approve = (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: buyer, spender: station, value: String(p) }, { onlyOperation: true })).operation;
  const buy = (await stationContract(station).functions.buy_plan({
    buyer, sender, mana_per_day: String(m), days: Number(days), token, max_price: String(p), contracts: checkContracts(contracts), label: checkLabel(label),
  }, { onlyOperation: true })).operation;
  return [approve, buy];
}

/** Buying a big-upload ticket: approve exactly the price, then buy_big_upload. */
export async function buildBuyBigUpload({ station, buyer, payee, mana, token, price }) {
  for (const [v, what] of [[station, 'Station'], [buyer, 'Buyer'], [payee, 'Payee'], [token, 'Token']]) {
    if (!ADDRESS.test(String(v))) throw new Error(`${what}: not a Koinos address.`);
  }
  const p = units(price, 'Price');
  const approve = (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: buyer, spender: station, value: String(p) }, { onlyOperation: true })).operation;
  const buy = (await stationContract(station).functions.buy_big_upload({
    buyer, payee, mana: String(units(mana, 'Mana')), token, max_price: String(p),
  }, { onlyOperation: true })).operation;
  return [approve, buy];
}

/**
 * Throws unless tx is exactly what was built, paid by `payer`: calls to the station, plus (for a purchase) one approve
 * first, on the payment token, for the station, for exactly the price.
 */
export function verifyStationTransaction(tx, { payer, station, operations, payment }, expect = {}) {
  checkHeader(tx?.header ?? {}, payer, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== operations.length) refuser('it has a different number of operations');
  ops.forEach((o, i) => {
    const call = o?.call_contract;
    if (!call || Object.keys(o).length !== 1) refuser('an operation is not a contract call');
    if (payment && i === 0) {
      if (call.contract_id !== payment.token || Number(call.entry_point) !== TOKEN_APPROVE_ABI.methods.approve.entry_point) refuser('the first operation is not the payment approval');
    } else if (call.contract_id !== station) refuser('it calls another contract');
  });
  if (!same(ops, operations)) refuser('the operations were changed');
}

/**
 * Sends station operations from `signer`'s own wallet (the owner, or a buyer). payment: { token } for purchases.
 * The wallet's copy is checked before anything is sent. Returns what signAndSend returns.
 */
export async function sendStationOperations({ provider, signer, station, operations, payment, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  const payer = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const ops = clone(operations);
  const verify = (tx, extra) => verifyStationTransaction(tx, { payer, station, operations: ops, payment }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer } });
  for (const o of ops) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  return signAndSend(transaction, verify, onStep, waitMs);
}

/**
 * Sets up a new station. signer is a NEW, empty wallet account (it signs and pays the set-up's Mana; after this its
 * key can do nothing for the station). On mainnet, settings.koin must be the real KOIN contract.
 */
export async function setupStation({ provider, nodeUrl, signer, bytecode, settings, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const wallet = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const want = checkSettings(settings, { station: wallet });
  checkUpgraderChoice(want.upgrader, wallet, { mainnet: isMainnetChainId(chainId) });
  if (isMainnetChainId(chainId) && want.koin !== MAINNET_KOIN) throw new Error(`On mainnet, KOIN is ${MAINNET_KOIN}. Nothing was sent.`);
  const sha = await sha256Hex(bytecode);
  if (TEMPLATE_CODE[sha] !== TEMPLATE) throw new Error(`The station code is not the newest build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const need = setupKoinNeeded({ mainnet: isMainnetChainId(chainId) });
  const manaHeld = BigInt(await provider.getAccountRc(wallet));
  if (manaHeld < need) throw new Error(`The new account has ${formatKoin(manaHeld)} Mana. It needs at least ${formatKoin(need)}: 50 for the set-up fee, the rest for the upload. Send it more KOIN (or wait for its Mana to refill). Nothing was sent.`);
  const state = await readContractState(nodeUrl, wallet);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the station, and pick it. Nothing was sent.');
  const allowances = await checkAccountAllowances(provider, wallet, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s). Create a NEW account in Kondor for the station. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = clone(await buildSetupOperations({ wallet, bytecode, settings: want }));
  const verify = (tx, extra) => verifySetupTransaction(tx, { wallet, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readStation({ provider, nodeUrl }, wallet);
  if (!read.isStation || !read.sealed || !read.proven || read.notSetUp || read.info.owner !== want.owner) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the station does not read back as expected yet. Check it again in a minute.`);
  }
  return { wallet, ...sent, read };
}

/**
 * The options an app passes to koilib's Transaction so the station pays: payer = the station, payee = the sender
 * (who signs). rcLimit counts in full against the sender's daily Mana: set it to what the call costs when the sender pays,
 * plus about 1.5 Mana for the station's own check (STATION_EXTRA in mana-sponsor.js), or the node refuses it ("insufficient rc").
 */
export function sponsoredOptions({ station, sender, rcLimit, chainId }) {
  if (!ADDRESS.test(String(station))) throw new Error('Station: not a Koinos address.');
  if (!ADDRESS.test(String(sender)) || sender === station) throw new Error('Sender: a wallet address.');
  const rc = units(rcLimit, 'rcLimit');
  // Up to 1,000 Mana for a plan's call; more only makes sense with a big-upload ticket.
  if (rc <= 0n || rc > MAX_MANA_DAY) throw new Error('rcLimit: more than 0, at most 1,000,000 Mana.');
  return { payer: station, payee: sender, rcLimit: String(rc), ...(chainId ? { chainId } : {}) };
}

export { ENTRY, MANA_SPONSOR_ABI };
