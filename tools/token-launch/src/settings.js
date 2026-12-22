// Reads a launch token's settings straight from a node (read only, plain JSON-RPC, no koilib) and says
// in plain words what its taxes and owner can do. Used by the launch page, the token check pages and
// the wallet safety scanner. Works in the browser and in Node.js.

import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, argsBase64, base58Encode, base64ToBytes, decodeFields, sha256Hex, toHex } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, LAUNCH_TOKEN_ABI } from './abi.js';

export const TEMPLATE_V1 = 'koinos-tools-launch-token/1';
export const TEMPLATE_V2 = 'koinos-tools-launch-token/2';
export const TEMPLATE = 'koinos-tools-launch-token/3';
export const TEMPLATES = Object.freeze([TEMPLATE_V1, TEMPLATE_V2, TEMPLATE]);
/** True for templates with the launch options (capped minting, team share, limits...): /2 and later. */
export const hasOptions = (template) => template === TEMPLATE_V2 || template === TEMPLATE;
export const MAX_TAX_BPS = 1000; // 10%, enforced by the contract
export const MAX_LIST = 50;
// Limits of the launch options (/2 and later), the same numbers as the contract.
export const DAY_MS = 24 * 3600 * 1000;
export const MAX_LAUNCH_RULE_DAYS = 30; // wallet/trade limits and trading start end within 30 days
export const MIN_TEAM_VEST_DAYS = 30; // a team share unlocks over at least 30 days
export const MAX_FUTURE_DAYS = 3650; // mint end and team end within 10 years

// The SHA-256 of every launch template build this repo has published, and its template name. A test
// checks the newest one equals contract/wasm.sha256, so the page can't offer code that is not the published build.
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 46): owner actions also passed for any app contract the owner signed a transaction for.
  'b3d5cf8e5dfa06d774cd201e456f86ef597c1293db8a41493a7beb8c87b7de23': TEMPLATE_V1,
  // Second build (PR 69): owner actions only from the owner's own wallet.
  'f1e6c0ef417fec6c44ff50baf82dc7e466b1d73f4bf4760cb63570302bd33fc4': TEMPLATE_V1,
  // Third build (stress test): taxes round up, no zero-amount sends through an allowance, no sends to
  // the token's own address, newest-first allowance lists work.
  '91e1a5a4e34bea045e56bed92b727a3c7934f3c070daffaee80ab34ecc9f7fbe': TEMPLATE_V1,
  // Template /2 (more options, each one-way): capped minting until a date, team share with vesting,
  // wallet and trade limits, trading start, tax burn share, logo/website/description.
  '9e30f8a74438ac6bad641e759714b484c752b7fb2b065260b8095da2752a9f6d': TEMPLATE_V2,
  // Same template, audits AB-031 and AB-033: on mainnet only the A Few Pools pool contract or a KoinDX pair can be marked as a
  // pool, and a transfer checks the balance before spending an allowance, reverting (never failing) when short.
  '7d6b3210a8b7e9866781dd1c4e6b560cc95389937e86746757f6526ec5b6edea': TEMPLATE_V2,
  // Same template, audit AB-135: the wallet limit counts plain wallets only, so nobody can fill a shared contract
  // (escrow, lock, gift, airdrop) up to it and block everyone's deposits.
  'fbf0c6a1d2fdcf6cb25b0458713af7e1e2a8a142c1014d58b415a82020a68218': TEMPLATE_V2,
  // Template /3: launches only on an address with no old data, saves its set-up transaction so anyone can check it
  // (checkLaunchProof), and owner actions read the settings after the owner's authority was checked.
  '9c35766d6f9497caa0715f78ca9069fefd3b3a182bd68923a1232b234e0c2575': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
// Builds of template /2 whose mint cap and team unlock dates are not strong enough to be called a guarantee. While
// the newest build is one of them, mainnet launches offer a fixed supply with locked code only (see mainnetProblems).
const PROMISE_ONLY = new Set([
  '9e30f8a74438ac6bad641e759714b484c752b7fb2b065260b8095da2752a9f6d',
  '7d6b3210a8b7e9866781dd1c4e6b560cc95389937e86746757f6526ec5b6edea',
  'fbf0c6a1d2fdcf6cb25b0458713af7e1e2a8a142c1014d58b415a82020a68218',
]);
export const isPromiseOnly = (sha) => PROMISE_ONLY.has(sha);
// Builds before /3 don't record their own set-up, so nobody can confirm from the chain alone how many tokens existed
// at launch. A token counts as certain only when readLaunchToken checked its set-up (info.proven, checkLaunchProof).
export const SUPPLY_NOTE = 'The code can\'t make more tokens, but this version of it can\'t prove how many existed when it launched, or that no spending permissions were set before then. Don\'t treat either as certain: trust the token only as far as you trust the team.';
// The same for a /3 token whose set-up check did not pass; `reason` says why (checkLaunchProof).
const unprovenNote = (reason) => `Its launch could not be confirmed: ${reason} Don't treat the supply as certain, or that no spending permissions were set beforehand: trust it only as far as you trust the team.`;
/** What to say about the supply of a token that is not certain. */
export const supplyNote = (info) => (info?.knownTemplate === TEMPLATE && info.proofReason ? unprovenNote(info.proofReason) : SUPPLY_NOTE);
export const supplyCertain = (info) => info?.proven === true;
/** False while the newest build may not launch mintable, team share or unlocked tokens on mainnet. */
export const ALL_OPTIONS_ON_MAINNET = !isPromiseOnly(TEMPLATE_SHA256);
export const PAUSED_NOTE = 'Capped minting, a team share and launching without the code lock are paused on Koinos mainnet until the next version of the token code. A fixed supply with locked code works as usual, and every option works on a test chain.';
const FIRST_BUILD = Object.keys(TEMPLATE_CODE)[0];
const V1_LAST_BUILD = '91e1a5a4e34bea045e56bed92b727a3c7934f3c070daffaee80ab34ecc9f7fbe';

// ceil(amount * bps / 10000), exactly like the contract (rounded up, so tiny sells still pay).
export function taxOf(amount, bps) {
  const a = BigInt(amount);
  const b = BigInt(bps);
  if (a < 0n || b < 0n) throw new RangeError('negative amount');
  return (a * b + 9999n) / 10000n;
}

// What a buy or sell of `amount` base units really moves, with the taxes as they are now.
export function taxPreview(amount, { buy_tax_bps: buy = 0, sell_tax_bps: sell = 0 } = {}) {
  const a = BigInt(amount);
  const buyTax = taxOf(a, buy);
  const sellTax = taxOf(a, sell);
  return { buyReceives: a - buyTax, buyTax, sellPoolGets: a, sellTax, sellCosts: a + sellTax };
}

// "2.5" -> 250. Percent text with at most 2 decimals, 0 to 10.
export function percentToBps(text) {
  const s = String(text ?? '').trim().replace(/%$/, '').trim() || '0';
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) throw new Error('Type the tax as a number like 0, 2 or 2.5 (percent, at most 2 decimals).');
  const [whole, frac = ''] = s.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (bps > MAX_TAX_BPS) throw new Error('A tax can be at most 10%.');
  return bps;
}

// "50" -> 5000. Percent 0 to 100 with at most 2 decimals (the tax burn share).
export function sharePercentToBps(text) {
  const s = String(text ?? '').trim().replace(/%$/, '').trim() || '0';
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) throw new Error('Type a percent like 0, 50 or 100.');
  const [whole, frac = ''] = s.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (bps > 10_000) throw new Error('At most 100%.');
  return bps;
}

export const bpsToPercent = (bps) => `${(Number(bps) / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

// "1,000,000.5" with 8 decimals -> base units as a BigInt.
export function parseAmount(text, decimals) {
  const typed = String(text ?? '').trim().replace(/[_\s]/g, '');
  // Commas only group thousands (1,000,000). "1,5" or "1.000,5" (comma as the decimal mark) is
  // refused rather than read as a very different number.
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(typed)) {
    throw new Error('Use a dot for decimals, like 1000000.5. Commas may only group thousands, like 1,000,000.');
  }
  // Audit AB-037: one comma group and no dot ("1,500") is read as 1.5 in much of Europe and as 1500 elsewhere:
  // refuse it rather than guess. Two or more groups (1,000,000) or a dot after them (1,500.0) can only mean thousands.
  if (/^[1-9]\d{0,2},\d{3}$/.test(typed)) {
    throw new Error('"1,500" could mean 1500 or 1.5. Type 1500 (no comma), or 1.5 with a dot.');
  }
  const s = typed.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('Type a plain number, like 1000000.');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`At most ${decimals} decimals.`);
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (value > 2n ** 64n - 1n) throw new Error('That is more than a Koinos token can hold. Use a smaller supply or fewer decimals.');
  return value;
}

export function formatAmount(value, decimals) {
  const v = BigInt(value);
  const d = Number(decimals);
  if (d === 0) return v.toLocaleString('en-US');
  const base = 10n ** BigInt(d);
  const frac = (v % base).toString().padStart(d, '0').replace(/0+$/, '');
  return `${(v / base).toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}

// ---------- reading (read calls only) ----------

export const READ_METHODS = Object.freeze(['chain.read_contract', 'chain.get_resource_limits', 'chain.get_head_info', 'block_store.get_blocks_by_height']);

export class NodeSaid extends Error {
  constructor(message) {
    super(message);
    this.name = 'NodeSaid';
  }
}

export async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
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
    if (body?.error) throw new NodeSaid(`the node said: ${String(body.error.message ?? body.error.data ?? 'error').slice(0, 200)}`);
    return body?.result ?? {};
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// What a launch uses, measured on the local test chain by the end-to-end test (which fails if a new
// build drifts more than 10% from these). Disk and network depend on the code size, not on the chain.
export const LAUNCH_USAGE = Object.freeze({ disk: 93_000n, network: 106_600n, compute: 1_550_000n });

/**
 * The Mana a launch needs on the node at `url` right now: the measured usage times the chain's current
 * prices (chain.get_resource_limits), plus 20% room. Returns { mana (BigInt, in 1e-8 Mana), koin (text) }.
 */
export async function estimateLaunchMana(url, options) {
  const { resource_limit_data: r = {} } = await rpc(url, 'chain.get_resource_limits', {}, options);
  const cost = LAUNCH_USAGE.disk * BigInt(r.disk_storage_cost ?? 0) + LAUNCH_USAGE.network * BigInt(r.network_bandwidth_cost ?? 0)
    + LAUNCH_USAGE.compute * BigInt(r.compute_bandwidth_cost ?? 0);
  const mana = (cost * 12n) / 10n;
  return { mana, koin: formatAmount(((mana + 999_999n) / 1_000_000n) * 1_000_000n, 8) };
}

const text = (bytes) => (bytes ? new TextDecoder().decode(bytes) : '');
const num = (f, n) => (f[n] ? f[n][f[n].length - 1] : 0n);
const addr = (f, n) => {
  const b = f[n]?.[f[n].length - 1];
  return b && b.length === 25 ? base58Encode(b) : '';
};

// token_settings bytes -> plain object (numbers as Number or BigInt).
export function decodeSettings(bytes) {
  const f = decodeFields(bytes);
  return {
    name: text(f[1]?.[0]),
    symbol: text(f[2]?.[0]),
    decimals: Number(num(f, 3)),
    owner: addr(f, 4),
    buy_tax_bps: Number(num(f, 5)),
    sell_tax_bps: Number(num(f, 6)),
    tax_to: addr(f, 7),
    code_locked: num(f, 8) !== 0n,
    initial_supply: BigInt(num(f, 9)),
    template: text(f[10]?.[0]),
    pool_count: Number(num(f, 11)),
    exempt_count: Number(num(f, 12)),
    max_tax_bps: Number(num(f, 13)),
    // Template /2 (0 or empty on /1 tokens).
    mint_cap: BigInt(num(f, 14)),
    minted: BigInt(num(f, 15)),
    mint_end_ms: Number(num(f, 16)),
    tax_burn_bps: Number(num(f, 17)),
    max_wallet: BigInt(num(f, 18)),
    max_tx: BigInt(num(f, 19)),
    limits_end_ms: Number(num(f, 20)),
    trading_start_ms: Number(num(f, 21)),
    team_wallet: addr(f, 22),
    team_amount: BigInt(num(f, 23)),
    team_claimed: BigInt(num(f, 24)),
    team_start_ms: Number(num(f, 25)),
    team_cliff_ms: Number(num(f, 26)),
    team_end_ms: Number(num(f, 27)),
    logo_url: text(f[28]?.[0]),
    website: text(f[29]?.[0]),
    description: text(f[30]?.[0]),
    launched_ms: Number(num(f, 31)),
    metadata_changes: Number(num(f, 32)),
    // Template /3 (empty on older tokens).
    setup_transaction: f[33]?.[0]?.length ? `0x${toHex(f[33][0])}` : '',
    setup_height: Number(num(f, 34)),
  };
}

// What a team share has unlocked at time `nowMs`, exactly like the contract.
export function teamVested(s, nowMs) {
  const amount = BigInt(s.team_amount ?? 0);
  if (amount === 0n || nowMs < s.team_cliff_ms) return 0n;
  if (nowMs >= s.team_end_ms) return amount;
  return (amount * BigInt(Math.floor(nowMs - s.team_start_ms))) / BigInt(s.team_end_ms - s.team_start_ms);
}

export const dateText = (ms) => new Date(Number(ms)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

const pct = (part, whole) => {
  const w = BigInt(whole);
  if (w === 0n) return '0%';
  const bps = (BigInt(part) * 10_000n) / w;
  return bpsToPercent(Number(bps));
};

/**
 * Every option of a launch token as a list of { key, label, value } in plain words, one per power, for
 * the token pages, the wallet safety scanner and contract diff. `nowMs` decides what has ended; promiseOnly: the
 * token runs a build whose mint cap and team dates are the owner's promise (isPromiseOnly); certain: supplyCertain;
 * note: supplyNote.
 */
export function describeOptions(s, nowMs = Date.now(), promiseOnly = false, certain = false, note = SUPPLY_NOTE) {
  const out = [];
  const add = (key, label, value) => out.push({ key, label, value });
  const total = s.minted > 0n ? s.minted : BigInt(s.initial_supply ?? 0);
  const amount = (v) => `${formatAmount(v, s.decimals)} ${s.symbol}`;
  if (s.mint_cap > 0n && s.owner && nowMs < s.mint_end_ms && s.mint_cap > s.minted) {
    add('mint', 'Supply', `Mintable: the owner can still make up to ${amount(s.mint_cap - s.minted)} more, until ${dateText(s.mint_end_ms)}. The cap and date can only go down.`);
  } else if (s.mint_cap > 0n) {
    add('mint', 'Supply', `Minting has ended for good: ${promiseOnly ? 'no more can be made' : `${amount(s.minted)} were ever made, no more can be`}.`);
  } else {
    add('mint', 'Supply', certain ? 'Fixed: no more can ever be made.' : note);
  }
  if (s.team_amount > 0n) {
    const left = s.team_amount - s.team_claimed;
    add('team', 'Team share', `${amount(s.team_amount)} (${pct(s.team_amount, total)} of all made) for ${s.team_wallet}, unlocking bit by bit from ${dateText(s.team_cliff_ms)} to ${dateText(s.team_end_ms)}. ${left > 0n ? `${amount(left)} still held by the token.` : 'All of it has been sent.'} ${promiseOnly ? 'With this version of the token code, those dates are the team\'s promise, not a guarantee.' : s.code_locked ? 'Nobody can release it sooner.' : 'The code is not locked yet, so the token address\'s key could still change these rules.'}`);
  }
  if (s.buy_tax_bps || s.sell_tax_bps) {
    const burn = s.tax_to ? (s.tax_burn_bps ? `${bpsToPercent(s.tax_burn_bps)} of it is burned, the rest goes to ${s.tax_to}` : `it goes to ${s.tax_to}`) : 'all of it is burned';
    add('tax', 'Taxes', `Buy ${bpsToPercent(s.buy_tax_bps)}, sell ${bpsToPercent(s.sell_tax_bps)}; ${burn}. Taxes only go down; the burned share only goes up.`);
  } else {
    add('tax', 'Taxes', 'None, and they can never be added.');
  }
  if ((s.max_wallet > 0n || s.max_tx > 0n) && nowMs < s.limits_end_ms) {
    const parts = [];
    if (s.max_wallet > 0n) parts.push(`a wallet can hold at most ${amount(s.max_wallet)} (${pct(s.max_wallet, total)})`);
    if (s.max_tx > 0n) parts.push(`one buy or sell can move at most ${amount(s.max_tx)} (${pct(s.max_tx, total)})`);
    add('limits', 'Launch limits', `Until ${dateText(s.limits_end_ms)}: ${parts.join(', and ')}. They switch off by themselves and can only be loosened.`);
  } else if (s.limits_end_ms > 0) {
    add('limits', 'Launch limits', 'Ended: no wallet or trade limit.');
  }
  if (s.trading_start_ms > nowMs) {
    add('start', 'Trading start', `Buying and selling with a pool opens ${dateText(s.trading_start_ms)} (only the owner, adding liquidity, trades before). It can only move sooner.`);
  }
  if (s.logo_url || s.website || s.description) {
    add('about', 'About', `Set by the owner${s.metadata_changes ? `, changed ${s.metadata_changes} time${s.metadata_changes === 1 ? '' : 's'} since launch` : ''}. Links are not checked by anyone: be careful.`);
  }
  return out;
}

async function readContract(url, contract, entryPoint, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: contract, entry_point: entryPoint, args: argsBase64(args) }, options);
  return base64ToBytes(result.result ?? '');
}

async function readList(url, token, entryPoint, options) {
  const out = [];
  let start = null;
  for (let page = 0; page < 3; page += 1) {
    const args = start ? Uint8Array.from([0x0a, 25, ...start, 0x10, MAX_LIST]) : Uint8Array.from([0x10, MAX_LIST]);
    const list = decodeFields(await readContract(url, token, entryPoint, args, options))[1] ?? [];
    for (const b of list) if (b.length === 25) out.push(base58Encode(b));
    if (list.length < MAX_LIST) break;
    start = list[list.length - 1];
  }
  return out;
}

/**
 * Checks a /3 token's proof of a clean launch: the transaction its initialize saved must be on the chain, not reverted,
 * and start with a known /3 build uploaded to this address (upload switch on), then initialize with the code locked.
 * That build's initialize refuses an address that holds anything from other code, and with the code locked from that
 * moment nothing else can ever have run there. A token launched unlocked can't be proven: other code could have run
 * before it was locked. Returns { ok, reason }; never throws (a node that can't answer is "not proven").
 */
export async function checkLaunchProof(url, address, settings, options) {
  const no = (reason) => ({ ok: false, reason });
  if (!settings.setup_transaction || !settings.setup_height) return no('it does not say how it was set up.');
  let items;
  try {
    const head = await rpc(url, 'chain.get_head_info', {}, options);
    const answer = await rpc(url, 'block_store.get_blocks_by_height', {
      head_block_id: head.head_topology.id, ancestor_start_height: settings.setup_height, num_blocks: 2, return_block: true, return_receipt: true,
    }, options);
    items = answer.block_items ?? [];
  } catch (error) {
    return no(`this node could not show its set-up transaction (${error.message}).`);
  }
  for (const item of items) {
    const tx = (item.block?.transactions ?? []).find((x) => x?.id === settings.setup_transaction);
    if (!tx) continue;
    const receipt = (item.receipt?.transaction_receipts ?? []).find((x) => x?.id === settings.setup_transaction);
    if (!receipt || receipt.reverted) return no('its set-up transaction did not go through.');
    const ops = tx.operations ?? [];
    const up = ops[0]?.upload_contract;
    const init = ops[1]?.call_contract;
    if (ops.length !== 2 || !up || !init) return no('its set-up transaction is not just an upload and a set-up.');
    if (up.contract_id !== address || init.contract_id !== address || Number(init.entry_point) !== ENTRY.initialize) return no('its set-up transaction is for another address.');
    if (up.authorizes_upload_contract !== true) return no('it was uploaded without the code lock switch.');
    let sha;
    let lockCode;
    try {
      sha = await sha256Hex(base64ToBytes(up.bytecode ?? ''));
      lockCode = readSetupLockCode(base64ToBytes(init.args ?? ''));
    } catch {
      return no('its set-up transaction could not be read.');
    }
    if (TEMPLATE_CODE[sha] !== TEMPLATE) return no('it was set up with other code.');
    if (lockCode !== 1n) return no('its code was not locked at launch, so other code could have run there before it was locked.');
    return { ok: true, reason: '' };
  }
  return no('its set-up transaction was not found where it says.');
}

const SETUP_FIELDS = new Map(Object.values(LAUNCH_TOKEN_ABI.koilib_types.nested.token.nested.initialize_args.fields).map((f) => [f.id, f.type]));
const SETUP_LOCK_CODE = LAUNCH_TOKEN_ABI.koilib_types.nested.token.nested.initialize_args.fields.lock_code.id;
const LARGEST = { bool: 1n, uint32: 2n ** 32n - 1n, uint64: 2n ** 64n - 1n };

/**
 * The lock_code (0n or 1n) in initialize's arguments, read only when they are written in the one standard way: known
 * fields, each once, in rising order, with the type the contract gives them, and numbers in their shortest form.
 * Throws on anything else: two programs may read the same odd bytes differently, so the contract could have understood
 * something other than this page does.
 */
export function readSetupLockCode(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (at >= bytes.length) throw new Error('cut short');
      const b = bytes[at];
      at += 1;
      value |= BigInt(b & 127) << BigInt(7 * i);
      if (b < 128) {
        if (b === 0 && i > 0) throw new Error('a number longer than needed');
        return value;
      }
    }
    throw new Error('a number too long');
  };
  let last = 0;
  let lockCode = 0n;
  while (at < bytes.length) {
    const tag = varint();
    const field = Number(tag >> 3n);
    const type = SETUP_FIELDS.get(field);
    if (!type) throw new Error('an unknown field');
    if (field <= last) throw new Error('a field twice or out of order');
    last = field;
    const isNumber = type in LARGEST;
    if (!isNumber && type !== 'string' && type !== 'bytes') throw new Error('an unknown type');
    if (Number(tag & 7n) !== (isNumber ? 0 : 2)) throw new Error('a field with the wrong type');
    const value = varint();
    if (isNumber) {
      if (value > LARGEST[type]) throw new Error('a number too big for its field');
      if (field === SETUP_LOCK_CODE) lockCode = value;
    } else {
      if (value > BigInt(bytes.length - at)) throw new Error('cut short');
      at += Number(value);
    }
  }
  return lockCode;
}

/**
 * Everything about a launch token at `address`, read from the node at `url`:
 * { isLaunchToken, codeSha256, knownTemplate, uploadNeedsContract, settings, pools, exempt, proven, proofReason }.
 * proven: a known /3 build, locked, whose launch checkLaunchProof confirmed: only then is the supply certain.
 * isLaunchToken is false (with a reason) for any other contract or a wallet. Never throws for
 * "not a launch token"; throws when the node can't be read.
 */
export async function readLaunchToken(url, address, options) {
  await addressBytes(address); // a typo fails here, before any request
  const meta = await readContractState(url, address, options);
  if (!meta.exists) return { isLaunchToken: false, reason: 'There is no contract at this address.' };
  const base = { codeSha256: meta.codeSha256, knownTemplate: TEMPLATE_CODE[meta.codeSha256] ?? null, uploadNeedsContract: Boolean(meta.flags?.upload) };
  let settings;
  try {
    settings = decodeSettings(await readContract(url, address, ENTRY.get_token_settings, new Uint8Array(0), options));
  } catch (error) {
    if (error?.name === 'NodeSaid') return { ...base, isLaunchToken: false, reason: 'This contract is not a launch template token.' };
    throw error;
  }
  if (!TEMPLATES.includes(settings.template)) return { ...base, isLaunchToken: false, reason: 'This contract is not a launch template token.' };
  if (!settings.name) return { ...base, isLaunchToken: true, settings, pools: [], exempt: [], notSetUp: true };
  const pools = await readList(url, address, ENTRY.get_pools, options);
  const exempt = await readList(url, address, ENTRY.get_tax_exempt, options);
  const read = { ...base, isLaunchToken: true, settings, pools, exempt, proven: false, proofReason: '' };
  if (base.knownTemplate !== TEMPLATE) return read;
  if (!settings.code_locked || !base.uploadNeedsContract) return { ...read, proofReason: 'its code is not locked, so it can still be replaced.' };
  const proof = await checkLaunchProof(url, address, settings, options);
  return { ...read, proven: proof.ok, proofReason: proof.reason };
}

/**
 * Plain words about a launch token, for people deciding whether to buy, hold or airdrop it.
 * Returns { level: 'ok' | 'info' | 'warning' | 'danger', title, lines: [string] }.
 * Never claims more than the chain shows: the code fingerprint must be a published template build,
 * "locked" needs both the setting and the upload switch, and "fixed supply" needs a proven set-up (supplyCertain).
 */
export function describeLaunchToken(info, nowMs = Date.now()) {
  if (!info?.isLaunchToken) return { level: 'info', title: 'Not a launch template token', lines: [info?.reason ?? 'Not a launch template token.'] };
  const s = info.settings;
  const lines = [];
  let level = 'ok';
  const raise = (to) => {
    const order = ['ok', 'info', 'warning', 'danger'];
    if (order.indexOf(to) > order.indexOf(level)) level = to;
  };
  if (!info.knownTemplate) {
    // Its settings come from code nobody has checked: none of the template's promises can be repeated.
    return {
      level: 'danger',
      title: 'Unknown code that claims to be a launch token',
      lines: [`It says it is a Koinos Tools launch token, but its code (${String(info.codeSha256).slice(0, 12)}…) is not a build published by Koinos Tools. Treat it as unknown code: its taxes and rules can be anything.`],
    };
  }
  if (info.notSetUp) {
    raise('warning');
    lines.push('It was uploaded but never set up, so it has no supply yet.');
    return { level, title: 'Launch template token (not set up)', lines };
  }
  if (s.buy_tax_bps === 0 && s.sell_tax_bps === 0) {
    lines.push('No buy or sell tax.');
  } else {
    raise('info');
    lines.push(`Buy tax ${bpsToPercent(s.buy_tax_bps)}: a buyer gets that much less from the pool. Sell tax ${bpsToPercent(s.sell_tax_bps)}: a seller pays that much extra on top of what is sold.`);
    if (!s.tax_to) lines.push('The tax is burned (destroyed), so the supply shrinks.');
    else if (s.tax_burn_bps >= 10_000) lines.push('The tax is burned (destroyed), so the supply shrinks.');
    else if (s.tax_burn_bps > 0) lines.push(`${bpsToPercent(s.tax_burn_bps)} of the tax is burned; the rest goes to the wallet ${s.tax_to}. The burned share can only go up.`);
    else lines.push(`The tax goes to the wallet ${s.tax_to}.`);
    lines.push(`The taxes can only go down, never up (the code allows at most ${bpsToPercent(s.max_tax_bps || MAX_TAX_BPS)}). Only sends to and from the ${s.pool_count} marked pool${s.pool_count === 1 ? '' : 's'} pay it: buys, sells, and adding or taking out liquidity. Sending between wallets is free.`);
    lines.push(`${s.exempt_count} tax-free address${s.exempt_count === 1 ? '' : 'es'} never pay${s.exempt_count === 1 ? 's' : ''} it (see the list). When you approve a pool to sell X, the sell tax is taken from your wallet on top of X.`);
  }
  const v2 = hasOptions(s.template);
  const certain = supplyCertain(info);
  const promiseOnly = v2 && isPromiseOnly(info.codeSha256);
  const mintOpen = v2 && s.mint_cap > 0n && Boolean(s.owner) && nowMs < s.mint_end_ms && s.mint_cap > s.minted;
  if (!certain && (!v2 || s.mint_cap === 0n)) {
    raise('warning');
    lines.push(`Supply: the token says ${formatAmount(s.initial_supply + (s.team_amount ?? 0n), s.decimals)} ${s.symbol} were made at launch. ${supplyNote(info)}`);
  } else if (!v2 || s.mint_cap === 0n) {
    lines.push(`Fixed supply: ${formatAmount(s.initial_supply + (s.team_amount ?? 0n), s.decimals)} ${s.symbol} were made at launch and no more can ever be made.`);
  } else if (mintOpen) {
    raise('warning');
    lines.push(`NOT a fixed supply: the owner can still make up to ${formatAmount(s.mint_cap - s.minted, s.decimals)} ${s.symbol} more (cap ${formatAmount(s.mint_cap, s.decimals)}), until ${dateText(s.mint_end_ms)}. New tokens lower the share everyone else holds. The cap and the date can only go down.`);
  } else {
    lines.push(promiseOnly ? 'Minting has ended for good: no more can be made.' : `Minting has ended for good: ${formatAmount(s.minted, s.decimals)} ${s.symbol} were ever made and no more can be.`);
  }
  if (!certain && s.mint_cap > 0n) {
    raise('warning');
    lines.push(info.knownTemplate === TEMPLATE && info.proofReason ? unprovenNote(info.proofReason) : 'This version of the code can\'t prove how many tokens existed when it launched, or that no spending permissions were set before then: don\'t treat either as certain.');
  }
  if (promiseOnly && s.mint_cap > 0n) {
    raise('warning');
    lines.push('With this version of the token code, the mint cap is the owner\'s promise, not a guarantee. Look at the total supply yourself, and count on it only as far as you trust the owner.');
  }
  if (promiseOnly && s.team_amount > 0n) raise('warning');
  if (v2) {
    for (const o of describeOptions(s, nowMs, promiseOnly, certain, supplyNote(info))) {
      if (o.key === 'mint' || o.key === 'tax') continue;
      if (o.key === 'team' || o.key === 'limits' || o.key === 'start') raise('info');
      lines.push(`${o.label}: ${o.value}`);
    }
  }
  if (s.owner) {
    lines.push(`Owner ${s.owner} can lower the taxes, mark pools (only addresses that hold contract code: pools, but also smart wallets; the marked list is shown so anyone can check it), list tax-free addresses${v2 ? ' (they also skip the launch limits)' : ''} and change the tax wallet.${v2 && !(promiseOnly && (s.mint_cap > 0n || s.team_amount > 0n)) ? ' Every other option can only move in holders\' favour.' : ''} The owner can't ${promiseOnly && s.mint_cap > 0n ? '' : mintOpen ? 'pass the mint cap, ' : 'make new tokens, '}raise taxes${certain ? ', freeze anyone or move anyone\'s tokens' : ' or freeze anyone'}.`);
    if (info.codeSha256 === FIRST_BUILD) {
      raise('warning');
      lines.push('It uses the first build of the template: an app the owner signs a transaction in could also use these owner actions (for example change the tax wallet). Newer launches allow them only from the owner\'s own wallet.');
    }
  }
  if (info.knownTemplate === TEMPLATE_V1 && info.codeSha256 !== V1_LAST_BUILD) {
    raise('info');
    lines.push('It uses an older build of the template: its taxes round down (tiny sells can skip them), and tokens sent to the token\'s own address can be moved by whoever holds that address\'s key.');
  }
  if (s.owner) {
    // what the owner can do is listed above
  } else if (s.code_locked && info.uploadNeedsContract) {
    lines.push('Nobody owns it any more and its code is locked: its taxes and lists can never change.');
    if (s.exempt_count > 0 && (s.buy_tax_bps > 0 || s.sell_tax_bps > 0)) {
      raise('info');
      lines.push(`Its ${s.exempt_count} tax-free address${s.exempt_count === 1 ? '' : 'es'} stay tax-free forever. Check who they belong to: a former owner may have kept one.`);
    }
  } else {
    lines.push('Nobody owns it any more, so its settings can\'t be changed through the token, but see the code warning below.');
  }
  if (s.code_locked && info.uploadNeedsContract) {
    lines.push(`The code is locked${certain ? ' forever' : ''}: nobody, not even its creator, can replace it.`);
  } else {
    raise('warning');
    lines.push('The code is NOT locked: whoever holds the token address\'s key can upload new code that changes these rules. Ask the team why.');
  }
  return { level, title: `${s.name} (${s.symbol}): Koinos Tools launch template token`, lines };
}
