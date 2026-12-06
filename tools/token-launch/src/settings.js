// Reads a launch token's settings straight from a node (read only, plain JSON-RPC, no koilib) and says
// in plain words what its taxes and owner can do. Used by the launch page, the token check pages and
// the wallet safety scanner. Works in the browser and in Node.js.

import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, argsBase64, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-launch-token/1';
export const MAX_TAX_BPS = 1000; // 10%, enforced by the contract
export const MAX_LIST = 50;

// The SHA-256 of every launch template build this repo has published, and its template name. A test
// checks the newest one equals contract/wasm.sha256, so the page can't offer code the CI did not build.
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 46): owner actions also passed for any app contract the owner signed a transaction for.
  'b3d5cf8e5dfa06d774cd201e456f86ef597c1293db8a41493a7beb8c87b7de23': TEMPLATE,
  // Second build (PR 69): owner actions only from the owner's own wallet.
  'f1e6c0ef417fec6c44ff50baf82dc7e466b1d73f4bf4760cb63570302bd33fc4': TEMPLATE,
  // Third build (stress test): taxes round up, no zero-amount sends through an allowance, no sends to
  // the token's own address, newest-first allowance lists work.
  '91e1a5a4e34bea045e56bed92b727a3c7934f3c070daffaee80ab34ecc9f7fbe': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
const FIRST_BUILD = Object.keys(TEMPLATE_CODE)[0];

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

export const bpsToPercent = (bps) => `${(Number(bps) / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

// "1,000,000.5" with 8 decimals -> base units as a BigInt.
export function parseAmount(text, decimals) {
  const typed = String(text ?? '').trim().replace(/[_\s]/g, '');
  // Commas only group thousands (1,000,000). "1,5" or "1.000,5" (comma as the decimal mark) is
  // refused rather than read as a very different number.
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(typed)) {
    throw new Error('Use a dot for decimals, like 1000000.5. Commas may only group thousands, like 1,000,000.');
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

export const READ_METHODS = Object.freeze(['chain.read_contract', 'chain.get_resource_limits']);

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
export const LAUNCH_USAGE = Object.freeze({ disk: 67_702n, network: 76_743n, compute: 1_198_512n });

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
  };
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
 * Everything about a launch token at `address`, read from the node at `url`:
 * { isLaunchToken, codeSha256, knownTemplate, uploadNeedsContract, settings, pools, exempt }.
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
  if (settings.template !== TEMPLATE) return { ...base, isLaunchToken: false, reason: 'This contract is not a launch template token.' };
  if (!settings.name) return { ...base, isLaunchToken: true, settings, pools: [], exempt: [], notSetUp: true };
  const pools = await readList(url, address, ENTRY.get_pools, options);
  const exempt = await readList(url, address, ENTRY.get_tax_exempt, options);
  return { ...base, isLaunchToken: true, settings, pools, exempt };
}

/**
 * Plain words about a launch token, for people deciding whether to buy, hold or airdrop it.
 * Returns { level: 'ok' | 'info' | 'warning' | 'danger', title, lines: [string] }.
 * Never claims more than the chain shows: the code fingerprint must be a published template build,
 * and "locked forever" needs both the setting and the upload switch.
 */
export function describeLaunchToken(info) {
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
    lines.push(s.tax_to ? `The tax goes to the wallet ${s.tax_to}.` : 'The tax is burned (destroyed), so the supply shrinks.');
    lines.push(`The taxes can only go down, never up (the code allows at most ${bpsToPercent(s.max_tax_bps || MAX_TAX_BPS)}). Only sends to and from the ${s.pool_count} marked pool${s.pool_count === 1 ? '' : 's'} pay it: buys, sells, and adding or taking out liquidity. Sending between wallets is free.`);
    lines.push(`${s.exempt_count} tax-free address${s.exempt_count === 1 ? '' : 'es'} never pay${s.exempt_count === 1 ? 's' : ''} it (see the list). When you approve a pool to sell X, the sell tax is taken from your wallet on top of X.`);
  }
  lines.push(`Fixed supply: ${formatAmount(s.initial_supply, s.decimals)} ${s.symbol} were made at launch and no more can ever be made.`);
  if (s.owner) {
    lines.push(`Owner ${s.owner} can lower the taxes, mark pools (only addresses that hold contract code: pools, but also smart wallets; the marked list is shown so anyone can check it), list tax-free addresses and change the tax wallet. The owner can't make new tokens, raise taxes, freeze anyone or move anyone's tokens.`);
    if (info.codeSha256 === FIRST_BUILD) {
      raise('warning');
      lines.push('It uses the first build of the template: an app the owner signs a transaction in could also use these owner actions (for example change the tax wallet). Newer launches allow them only from the owner\'s own wallet.');
    }
  }
  if (info.codeSha256 !== TEMPLATE_SHA256) {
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
    lines.push('The code is locked forever: nobody, not even its creator, can replace it.');
  } else {
    raise('warning');
    lines.push('The code is NOT locked: whoever holds the token address\'s key can upload new code that changes these rules. Ask the team why.');
  }
  return { level, title: `${s.name} (${s.symbol}): Koinos Tools launch template token`, lines };
}
