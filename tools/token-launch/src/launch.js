// Launches a Koinos Tools launch token, and sends the owner's actions afterwards. Signed in the
// person's own wallet (Kondor): this file never sees a private key. Works in the browser and Node.js.
//
// Launch = ONE transaction from the new token address, with two operations:
//   1. upload_contract: the launch template code (its SHA-256 must be a build this repo published),
//      with "authorizes upload" on, so the code lock in the contract decides about any new code;
//   2. initialize: name, symbol, decimals, supply, owner, taxes, tax wallet, code lock.
// Both happen or neither does. Safety steps, the same pattern as the @name and allowance pages:
//   - the network is the one picked, the token address is empty (no contract yet);
//   - a free dry run sizes the Mana (the wallet is asked twice);
//   - what the wallet signed is compared, field by field, with what was built, then sent;
//   - after the block, the settings are read back from the chain and must match.

import { Contract, Transaction, utils } from 'koilib';
import { assertNotRevertedInBlock, TEST_COPY_NOTE, WALLET_SAID_NO, saidNoIn, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { ENTRY, LAUNCH_TOKEN_ABI } from './abi.js';
import { AFP_POOL, KOINDX_PAIR_CODES } from './liquidity.js';
import {
  ALL_OPTIONS_ON_MAINNET, DAY_MS, MAX_FUTURE_DAYS, MAX_LAUNCH_RULE_DAYS, MAX_TAX_BPS, MIN_TEAM_VEST_DAYS, PAUSED_NOTE, TEMPLATE_SHA256, bpsToPercent, dateText, formatAmount, parseAmount,
  percentToBps, readLaunchToken, sharePercentToBps,
} from './settings.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { isAddressTypo, isKoinosAddress } from '../../kit/src/address.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});

const REFUSE = 'The transaction is not the one that was built';

// ---------- the form ----------

const HOUR_MS = 3600 * 1000;
const LINK = /^https:\/\/[\x21-\x7e]{1,192}$/;
const BAD_LINK_SIGN = /["'<>\\`]/;

function wholeNumber(text, min, max) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,5}$/.test(t)) return NaN;
  const n = Number(t);
  return n >= min && n <= max ? n : NaN;
}

/**
 * The launch form in plain text -> { args, problems }. args is initialize's arguments (numbers as
 * strings, the way koilib wants them); problems is a list of plain sentences (empty when all is well).
 * Dates are typed as days (or hours) from now; nowMs is the time they count from. Minimums get an hour
 * of room so the block's time, a little later than the page's, still passes the contract's checks.
 */
export function readLaunchForm(form, nowMs = Date.now()) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const symbol = String(form.symbol ?? '').trim().toUpperCase();
  const decimalsText = String(form.decimals ?? '8').trim();
  if (!/^[\x20-\x7e]{1,32}$/.test(name)) problems.push('Name: 1 to 32 plain letters, numbers, spaces or signs (no emoji or accents).');
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) problems.push('Symbol: 1 to 10 letters A-Z or numbers, like MYTKN.');
  const decimals = /^\d{1,2}$/.test(decimalsText) ? Number(decimalsText) : NaN;
  if (!(decimals >= 0 && decimals <= 18)) problems.push('Decimals: a whole number from 0 to 18 (8 is usual on Koinos).');
  let supply = 0n;
  if (Number.isInteger(decimals)) {
    try {
      supply = parseAmount(form.supply, decimals);
      if (supply === 0n) problems.push('Total supply must be more than 0.');
    } catch (e) {
      problems.push(`Total supply: ${e.message}`);
    }
  }
  const owner = String(form.owner ?? '').trim();
  if (!ADDRESS.test(owner)) problems.push('Owner: pick or paste the wallet that receives every token and manages the taxes.');
  let buy = 0;
  let sell = 0;
  try {
    buy = percentToBps(form.buyTax);
  } catch (e) {
    problems.push(`Buy tax: ${e.message}`);
  }
  try {
    sell = percentToBps(form.sellTax);
  } catch (e) {
    problems.push(`Sell tax: ${e.message}`);
  }
  const taxTo = form.burnTax ? '' : String(form.taxTo ?? '').trim();
  if ((buy > 0 || sell > 0) && !form.burnTax && isAddressTypo(taxTo)) problems.push('Tax wallet: that address has a typo (its checksum does not match). Copy it again.');
  else if ((buy > 0 || sell > 0) && !form.burnTax && !isKoinosAddress(taxTo)) problems.push('Tax wallet: paste the wallet that receives the tax, or tick "burn the tax".');
  if (form.token && owner === form.token) problems.push('The owner must be another wallet, not the new token address.');
  if (form.token && taxTo && taxTo === form.token) problems.push('The tax wallet must be another wallet, not the new token address.');
  const dec = Number.isInteger(decimals) ? decimals : 0;
  const amountOf = (field, label) => {
    try {
      return parseAmount(form[field], dec);
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      return 0n;
    }
  };

  // Team share: extra tokens, held by the token and unlocked bit by bit to the team wallet.
  let team = 0n;
  let teamWallet = '';
  let teamEnd = 0;
  let teamCliff = 0;
  if (form.team) {
    team = amountOf('teamAmount', 'Team share');
    if (team === 0n) problems.push('Team share: type how many tokens the team gets, or untick the team share.');
    teamWallet = String(form.teamWallet ?? '').trim();
    if (isAddressTypo(teamWallet)) problems.push('Team wallet: that address has a typo (its checksum does not match). Copy it again.');
    else if (!isKoinosAddress(teamWallet)) problems.push('Team wallet: paste the wallet that receives the team share as it unlocks.');
    if (form.token && teamWallet === form.token) problems.push('The team wallet must be another wallet, not the new token address.');
    const days = wholeNumber(form.teamDays, MIN_TEAM_VEST_DAYS, MAX_FUTURE_DAYS);
    const cliffDays = wholeNumber(form.teamCliffDays || '0', 0, MAX_FUTURE_DAYS);
    if (Number.isNaN(days)) problems.push(`Team unlock time: ${MIN_TEAM_VEST_DAYS} to ${MAX_FUTURE_DAYS} days (a team share must unlock over at least ${MIN_TEAM_VEST_DAYS} days).`);
    else if (Number.isNaN(cliffDays) || cliffDays > days) problems.push('Team cliff: 0 days up to the unlock time.');
    else {
      // The end gets an hour of room (minimum 30 days at the block's time); the cliff never passes the end.
      // An hour of room past the minimum, but never past the contract's 10-year limit.
      teamEnd = Math.min(nowMs + days * DAY_MS + HOUR_MS, nowMs + MAX_FUTURE_DAYS * DAY_MS - HOUR_MS);
      teamCliff = cliffDays > 0 ? Math.min(nowMs + cliffDays * DAY_MS + HOUR_MS, teamEnd) : 0;
    }
  }
  if (supply > 2n ** 64n - 1n - team) problems.push('Supply plus team share is more than a Koinos token can hold.');
  const total = supply + team;

  // Mintable: a hard cap and an end date.
  let mintCap = 0n;
  let mintEnd = 0;
  if (form.mintable) {
    mintCap = amountOf('mintCap', 'Mint cap');
    if (mintCap < total) problems.push('Mint cap: at least the supply made at launch (team share included).');
    const days = wholeNumber(form.mintDays, 1, MAX_FUTURE_DAYS);
    if (Number.isNaN(days)) problems.push(`Minting ends after: 1 to ${MAX_FUTURE_DAYS} days.`);
    else mintEnd = Math.min(nowMs + days * DAY_MS, nowMs + MAX_FUTURE_DAYS * DAY_MS - HOUR_MS);
  }

  // Launch limits, as a percent of everything made at launch.
  let maxWallet = 0n;
  let maxTx = 0n;
  let limitsEnd = 0;
  if (form.limits) {
    const pctOf = (field, label) => {
      try {
        const bps = sharePercentToBps(form[field]);
        if (bps === 0) return 0n;
        if (bps < 10) throw new Error('at least 0.1%.');
        return (total * BigInt(bps)) / 10_000n;
      } catch (e) {
        problems.push(`${label}: ${e.message}`);
        return 0n;
      }
    };
    maxWallet = pctOf('maxWalletPercent', 'Max per wallet');
    maxTx = pctOf('maxTxPercent', 'Max per buy or sell');
    // Integer division can land a hair under 0.1%: lift it to the contract's minimum.
    const min = total / 1000n;
    if (maxWallet > 0n && maxWallet < min) maxWallet = min;
    if (maxTx > 0n && maxTx < min) maxTx = min;
    if (maxWallet === 0n && maxTx === 0n) problems.push('Launch limits: type a max per wallet or per trade, or untick the limits.');
    const days = wholeNumber(form.limitsDays, 1, MAX_LAUNCH_RULE_DAYS);
    if (Number.isNaN(days)) problems.push(`Limits end after: 1 to ${MAX_LAUNCH_RULE_DAYS} days.`);
    else limitsEnd = nowMs + days * DAY_MS;
  }

  let tradingStart = 0;
  if (form.tradingDelay) {
    const hours = wholeNumber(form.tradingHours, 1, MAX_LAUNCH_RULE_DAYS * 24);
    if (Number.isNaN(hours)) problems.push(`Trading opens after: 1 to ${MAX_LAUNCH_RULE_DAYS * 24} hours.`);
    else tradingStart = nowMs + hours * HOUR_MS;
  }

  let burnShare = 0;
  if ((buy > 0 || sell > 0) && !form.burnTax) {
    try {
      burnShare = sharePercentToBps(form.taxBurnPercent);
    } catch (e) {
      problems.push(`Burned share of the tax: ${e.message}`);
    }
  }

  const logo = String(form.logoUrl ?? '').trim();
  const website = String(form.website ?? '').trim();
  const description = String(form.description ?? '').trim();
  for (const [label, link] of [['Logo link', logo], ['Website', website]]) {
    if (link && (!LINK.test(link) || BAD_LINK_SIGN.test(link))) problems.push(`${label}: a link that starts with https://, with no spaces or quotes (at most 200 signs).`);
  }
  if (!/^[\x20-\x7e]{0,280}$/.test(description)) problems.push('Description: at most 280 plain letters, numbers, spaces or signs (no emoji or accents).');

  const args = {
    name,
    symbol,
    decimals: dec,
    supply: supply.toString(),
    owner,
    buy_tax_bps: buy,
    sell_tax_bps: sell,
    tax_to: buy > 0 || sell > 0 ? taxTo : '',
    lock_code: form.lockCode !== false,
    mint_cap: mintCap.toString(),
    mint_end_ms: String(mintEnd),
    tax_burn_bps: burnShare,
    max_wallet: maxWallet.toString(),
    max_tx: maxTx.toString(),
    limits_end_ms: String(limitsEnd),
    trading_start_ms: String(tradingStart),
    team_wallet: teamWallet,
    team_amount: team.toString(),
    team_cliff_ms: String(teamCliff),
    team_end_ms: String(teamEnd),
    logo_url: logo,
    website,
    description,
  };
  return { args, problems };
}

/** Why these arguments can't be launched on mainnet yet: a list of plain sentences, empty when they can. */
export function mainnetProblems(args, network, allOptions = ALL_OPTIONS_ON_MAINNET) {
  if (network !== 'mainnet' || allOptions) return [];
  const paused = BigInt(args.mint_cap ?? 0) > 0n || BigInt(args.team_amount ?? 0) > 0n || args.lock_code !== true;
  return paused ? [PAUSED_NOTE] : [];
}

// Plain-word summary of what will be launched, shown before the wallet opens.
export function launchSummary(args) {
  const amount = (v) => `${formatAmount(v, args.decimals)} ${args.symbol}`;
  const team = BigInt(args.team_amount ?? 0);
  const lines = [
    `${args.name} (${args.symbol}), ${args.decimals} decimals.`,
    `Total supply: ${amount(BigInt(args.supply) + team)}.`,
    `${team > 0n ? amount(args.supply) : 'Every token'} goes to the owner wallet ${args.owner}.${BigInt(args.mint_cap ?? 0) > 0n ? '' : ' No more can ever be made.'}`,
  ];
  if (team > 0n) {
    lines.push(`Team share: ${amount(team)} stays locked in the token and unlocks bit by bit to ${args.team_wallet}${Number(args.team_cliff_ms) ? `, starting ${dateText(args.team_cliff_ms)}` : ''}, all of it by ${dateText(args.team_end_ms)}. Nobody can release it sooner, not even you${args.lock_code ? '' : ' (once the code is locked; until then the token address\'s key could change the code)'}.`);
  }
  if (BigInt(args.mint_cap ?? 0) > 0n) {
    lines.push(`Mintable: you can make new tokens up to a total of ${amount(args.mint_cap)}, until ${dateText(args.mint_end_ms)}. Everyone sees this. You can lower the cap or end minting early, never raise or extend it.`);
  }
  if (args.buy_tax_bps || args.sell_tax_bps) {
    const where = !args.tax_to ? 'The tax is burned.' : args.tax_burn_bps ? `${bpsToPercent(args.tax_burn_bps)} of the tax is burned, the rest goes to ${args.tax_to}.` : `The tax goes to ${args.tax_to}.`;
    lines.push(`Buy tax ${bpsToPercent(args.buy_tax_bps)}, sell tax ${bpsToPercent(args.sell_tax_bps)}. ${where} You can lower them later, never raise them.`);
  } else {
    lines.push('No taxes. (They can never be added later: taxes only go down.)');
  }
  if (BigInt(args.max_wallet ?? 0) > 0n || BigInt(args.max_tx ?? 0) > 0n) {
    const parts = [];
    if (BigInt(args.max_wallet) > 0n) parts.push(`at most ${amount(args.max_wallet)} per wallet`);
    if (BigInt(args.max_tx) > 0n) parts.push(`at most ${amount(args.max_tx)} per buy or sell`);
    lines.push(`Launch limits: ${parts.join(' and ')}, until ${dateText(args.limits_end_ms)}. Then they switch off by themselves. You can only loosen them.`);
  }
  if (Number(args.trading_start_ms ?? 0) > 0) {
    lines.push(`Trading with pools opens ${dateText(args.trading_start_ms)}. Before that you can only add liquidity: nobody can buy, not even you. You can only open it sooner.`);
  }
  if (args.logo_url || args.website || args.description) lines.push('Logo link, website and description are saved on chain. Every change you make later is counted and public.');
  lines.push(args.lock_code ? 'The code is locked forever: nobody can ever change it, not even you.' : 'The code is not locked yet: the token address\'s key can upload new code until you lock it.');
  return lines;
}

// ---------- building and checking ----------

function tokenContract(token) {
  return new Contract({ id: token, abi: LAUNCH_TOKEN_ABI });
}

/** The two launch operations. Pure: nothing is signed or sent. */
export async function buildLaunchOperations({ token, bytecode, args }) {
  if (!ADDRESS.test(String(token))) throw new Error('Pick the new token address.');
  const upload = {
    upload_contract: {
      contract_id: token,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(LAUNCH_TOKEN_ABI),
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await tokenContract(token).functions.initialize(args, { onlyOperation: true });
  return [upload, operation];
}

function checkHeader(h, payer, expect, refuse) {
  if (h.payer !== payer) refuse('another account pays for it');
  if (h.payee && h.payee !== payer) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      if (String(h[field] ?? '') !== String(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
}

// Operations compared exactly, after a JSON round trip (the wallet sends plain JSON back).
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Throws unless tx is exactly the launch that was built: these operations, paid by the token address. */
export function verifyLaunchTransaction(tx, { token, operations }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  checkHeader(tx?.header ?? {}, token, expect, refuse);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuse('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuse('the first operation is not the upload');
  if (up.contract_id !== token) refuse('it uploads to another address');
  if (up.authorizes_call_contract || up.authorizes_transaction_application) refuse('it hands the token\'s other permissions to the code');
  if (up.authorizes_upload_contract !== true) refuse('the code lock switch is off');
  if (!same(ops, operations)) refuse('the operations were changed');
}

/** Throws unless tx is exactly one owner action on `token`, paid by `owner`. */
export function verifyOwnerTransaction(tx, { owner, token, operation }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  checkHeader(tx?.header ?? {}, owner, expect, refuse);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) refuse('it must have exactly one operation');
  const call = ops[0]?.call_contract;
  if (!call || Object.keys(ops[0]).length !== 1) refuse('the operation is not a contract call');
  if (call.contract_id !== token) refuse('it calls another contract');
  if (!same(ops[0], operation)) refuse('the operation was changed');
}

async function checkNetwork(provider, network) {
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  return chainId;
}

// The head block's time in ms (falls back to this computer's clock if the node does not say).
export async function chainTime(provider) {
  try {
    const head = await provider.getHeadInfo();
    const t = Number(head?.head_block_time);
    return Number.isSafeInteger(t) && t > 0 ? t : Date.now();
  } catch {
    return Date.now();
  }
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Signs with the wallet, then checks what came back before anything else uses it.
function checkedSigner(signer, check) {
  return {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const signed = await signer.signTransaction(tx);
      check(signed ?? tx);
      return signed;
    },
  };
}

// Dry run, real signature, checks, send, wait. Returns { transactionId, blockNumber, rcUsed, rcLimit }.
async function signAndSend(transaction, verify, onStep, waitMs) {
  onStep('estimate');
  const estimate = await estimateMana(transaction);
  verify(transaction.transaction, {});
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  verify(transaction.transaction, { header });
  if (transaction.transaction.id !== id) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);
  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The contract refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  await assertNotRevertedInBlock(transaction.provider, transaction.transaction.id, blockNumber);
  const usage = { disk: BigInt(receipt?.disk_storage_used ?? 0), network: BigInt(receipt?.network_bandwidth_used ?? 0), compute: BigInt(receipt?.compute_bandwidth_used ?? 0) };
  return { transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed), rcLimit: estimate.rcLimit, usage };
}

/**
 * Launches a token. signer is the NEW token address's wallet account (it signs and pays the Mana);
 * provider a koilib Provider and nodeUrl the same node for plain reads; bytecode the template code.
 * Returns { token, transactionId, blockNumber, rcUsed, info } (info = readLaunchToken after launch).
 */
export async function launchToken({ provider, nodeUrl, signer, bytecode, form, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const token = signer.getAddress();
  // A first check before any request, so a mistake never reaches the node.
  const first = readLaunchForm({ ...form, token });
  if (first.problems.length) throw new Error(first.problems.join(' '));
  const paused = mainnetProblems(first.args, network);
  if (paused.length) throw new Error(`${paused[0]} Nothing was sent.`);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  // Dates count from the chain's own time, which the contract checks them against.
  const { args, problems } = readLaunchForm({ ...form, token }, await chainTime(provider));
  if (problems.length) throw new Error(problems.join(' '));
  const sha = await sha256Hex(bytecode);
  if (sha !== TEMPLATE_SHA256) throw new Error(`The token code is not the current build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const state = await readContractState(nodeUrl, token);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the token, and pick it. Nothing was sent.');

  const operations = JSON.parse(JSON.stringify(await buildLaunchOperations({ token, bytecode, args })));
  const target = { token, operations };
  const expect = { chainId, network };
  const verify = (tx, extra) => verifyLaunchTransaction(tx, target, { ...expect, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: token } });
  for (const op of operations) await transaction.pushOperation(op);
  verify(transaction.transaction, {});

  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const info = await readLaunchToken(nodeUrl, token);
  const s = info.settings ?? {};
  if (!info.isLaunchToken || !info.knownTemplate || !info.uploadNeedsContract || s.name !== args.name || s.symbol !== args.symbol
    || s.decimals !== args.decimals || s.owner !== args.owner || s.buy_tax_bps !== args.buy_tax_bps || s.sell_tax_bps !== args.sell_tax_bps
    || s.tax_to !== args.tax_to || s.code_locked !== args.lock_code || String(s.initial_supply) !== args.supply
    || String(s.mint_cap) !== args.mint_cap || String(s.team_amount) !== args.team_amount || s.team_wallet !== args.team_wallet
    || String(s.max_wallet) !== args.max_wallet || String(s.max_tx) !== args.max_tx || s.tax_burn_bps !== args.tax_burn_bps
    || s.website !== args.website || s.logo_url !== args.logo_url || s.description !== args.description) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the token does not read back as expected yet. Open it below in a minute.`);
  }
  return { token, ...sent, info };
}

// ---------- owner actions ----------

export const ACTIONS = Object.freeze({
  set_taxes: 'Lower the taxes',
  set_pool: 'Mark or unmark a pool',
  set_tax_exempt: 'Add or remove a tax-free address',
  set_tax_to: 'Change where the tax goes',
  lock_code: 'Lock the code forever',
  transfer_ownership: 'Hand over or give up ownership',
  mint: 'Make new tokens (mintable tokens only)',
  limit_minting: 'Lower the mint cap or end minting sooner',
  set_tax_burn: 'Burn a bigger share of the tax',
  loosen_limits: 'Loosen or end the launch limits',
  set_trading_start: 'Open trading sooner',
  set_metadata: 'Change the logo link, website or description',
});

// Actions that can never be undone: the page asks for a tick first.
export const ONE_WAY = Object.freeze(['lock_code', 'transfer_ownership', 'limit_minting', 'set_tax_burn', 'loosen_limits', 'set_trading_start']);

/** The code fingerprint of a would-be pool (for the mainnet pool rule), or undefined when it can't be read. */
export async function poolCode(nodeUrl, address) {
  if (!ADDRESS.test(String(address ?? '').trim())) return undefined;
  try {
    return (await readContractState(nodeUrl, String(address).trim())).codeSha256;
  } catch {
    return undefined;
  }
}

/**
 * Checks an owner action against the token's settings as they are now, and builds it.
 * params: set_taxes { buyTax, sellTax } (percent text); set_pool / set_tax_exempt { address, enabled };
 * set_tax_to { address } ('' = burn); lock_code {}; transfer_ownership { address } ('' = give up).
 * Returns { operation, args, words }.
 */
export async function buildOwnerAction(token, action, params, settings) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  const nowMs = Number(params?.nowMs ?? Date.now());
  let args = {};
  let words;
  const address = String(params?.address ?? '').trim();
  switch (action) {
    case 'set_taxes': {
      const buy = percentToBps(params.buyTax);
      const sell = percentToBps(params.sellTax);
      if (settings && (buy > settings.buy_tax_bps || sell > settings.sell_tax_bps)) {
        throw new Error(`Taxes can only go down. Now: buy ${bpsToPercent(settings.buy_tax_bps)}, sell ${bpsToPercent(settings.sell_tax_bps)}.`);
      }
      args = { buy_tax_bps: buy, sell_tax_bps: sell };
      words = `Set the buy tax to ${bpsToPercent(buy)} and the sell tax to ${bpsToPercent(sell)}.`;
      break;
    }
    case 'set_pool':
    case 'set_tax_exempt': {
      if (!ADDRESS.test(address)) throw new Error('Paste the address first.');
      if (address === token) throw new Error('The token address itself can\'t be listed.');
      const enabled = params.enabled !== false;
      // AB-031: on mainnet only the A Few Pools pool contract may be marked (build 5 refuses anything else, and the
      // page says no for older builds too, so no owner taxes or blocks a shared contract or a smart wallet).
      if (action === 'set_pool' && enabled && params.network === 'mainnet' && address !== AFP_POOL && !KOINDX_PAIR_CODES.includes(params.poolCodeSha256)) {
        throw new Error(`On mainnet only the A Few Pools pool contract (${AFP_POOL}) or a KoinDX pair can be marked as a pool.`);
      }
      args = { address, enabled };
      words = action === 'set_pool'
        ? `${enabled ? 'Mark' : 'Unmark'} ${address} as a pool: sends to and from it (buys, sells, liquidity) ${enabled ? 'pay' : 'stop paying'} the tax. Only an address with contract code can be a pool.`
        : `${enabled ? 'Add' : 'Remove'} ${address} ${enabled ? 'to' : 'from'} the tax-free list.`;
      break;
    }
    case 'set_tax_to': {
      if (address && isAddressTypo(address)) throw new Error('That address has a typo (its checksum does not match). Copy it again.');
      if (address && !isKoinosAddress(address)) throw new Error('Paste a wallet address, or leave it empty to burn the tax.');
      if (address === token) throw new Error('The tax wallet must be another wallet, not the token address.');
      args = { address };
      words = address ? `Send the tax to ${address} from now on.` : 'Burn the tax from now on (it is destroyed and the supply shrinks).';
      break;
    }
    case 'lock_code': {
      if (settings?.code_locked) throw new Error('The code is already locked.');
      words = 'Lock the code forever. Nobody, not even you, can ever change it again.';
      break;
    }
    case 'transfer_ownership': {
      if (address && isAddressTypo(address)) throw new Error('That address has a typo (its checksum does not match). Copy it again.');
      if (address && !isKoinosAddress(address)) throw new Error('Paste the new owner\'s address, or leave it empty to give up ownership.');
      if (address === token) throw new Error('The owner must be another wallet, not the token address.');
      if (!address && settings && !settings.code_locked) throw new Error('Lock the code first: without an owner, nobody could ever lock it.');
      args = { address };
      words = address
        ? `Make ${address} the owner. You will no longer be able to change anything, and your wallet stops being tax-free.`
        : 'Give up ownership forever. Nobody will ever be able to change the taxes or lists again, and your wallet stops being tax-free.';
      break;
    }
    case 'mint': {
      if (!settings || BigInt(settings.mint_cap ?? 0) === 0n) throw new Error('This token has a fixed supply: no new tokens can ever be made.');
      if (nowMs >= settings.mint_end_ms) throw new Error('Minting has ended for good.');
      if (isAddressTypo(address)) throw new Error('That address has a typo (its checksum does not match). Copy it again.');
      if (!isKoinosAddress(address)) throw new Error('Paste the wallet that receives the new tokens.');
      if (address === token) throw new Error('Tokens can\'t be made for the token\'s own address.');
      const value = parseAmount(params.amount, settings.decimals);
      if (value === 0n) throw new Error('Type an amount more than 0.');
      if (value > settings.mint_cap - settings.minted) throw new Error(`That passes the mint cap: at most ${formatAmount(settings.mint_cap - settings.minted, settings.decimals)} more can be made.`);
      args = { to: address, value: value.toString() };
      words = `Make ${formatAmount(value, settings.decimals)} ${settings.symbol} for ${address}. Everyone can see it.`;
      break;
    }
    case 'limit_minting': {
      if (!settings || BigInt(settings.mint_cap ?? 0) === 0n) throw new Error('This token has a fixed supply already.');
      const cap = params.close ? settings.minted : parseAmount(params.cap, settings.decimals);
      if (cap > settings.mint_cap || cap < settings.minted) throw new Error(`The cap can only go down, and not below what was already made (${formatAmount(settings.minted, settings.decimals)}).`);
      let end = settings.mint_end_ms;
      if (!params.close && String(params.days ?? '').trim()) {
        const days = wholeNumber(params.days, 0, MAX_FUTURE_DAYS);
        if (Number.isNaN(days)) throw new Error('Days: a whole number.');
        end = Math.min(settings.mint_end_ms, nowMs + days * DAY_MS);
      }
      args = { mint_cap: cap.toString(), mint_end_ms: String(end) };
      words = cap === settings.minted
        ? 'End minting forever: no more tokens can ever be made.'
        : `Lower the mint cap to ${formatAmount(cap, settings.decimals)} ${settings.symbol}, minting until ${dateText(end)}. This can never be raised or extended again.`;
      break;
    }
    case 'set_tax_burn': {
      const bps = sharePercentToBps(params.percent);
      if (settings && bps < settings.tax_burn_bps) throw new Error(`The burned share can only go up. Now: ${bpsToPercent(settings.tax_burn_bps)}.`);
      args = { tax_burn_bps: bps };
      words = `Burn ${bpsToPercent(bps)} of every tax from now on. This can never go back down.`;
      break;
    }
    case 'loosen_limits': {
      if (!settings) throw new Error('Read the token first.');
      const total = settings.minted > 0n ? settings.minted : settings.initial_supply;
      const pick = (field, now) => {
        if (params.removeAll) return 0n;
        const t = String(params[field] ?? '').trim();
        if (!t) return now;
        const bps = sharePercentToBps(t);
        return bps === 0 ? 0n : (total * BigInt(bps)) / 10_000n;
      };
      const w = pick('maxWalletPercent', settings.max_wallet);
      const x = pick('maxTxPercent', settings.max_tx);
      const looser = (now, v) => (now === 0n ? v === 0n : v === 0n || v >= now);
      if (!looser(settings.max_wallet, w) || !looser(settings.max_tx, x)) throw new Error('Limits can only go up or be removed, never tighter.');
      args = { max_wallet: w.toString(), max_tx: x.toString(), limits_end_ms: String(settings.limits_end_ms) };
      words = w === 0n && x === 0n ? 'Remove the launch limits for good.' : 'Raise the launch limits. They can never be made tighter again.';
      break;
    }
    case 'set_trading_start': {
      if (!settings || !(settings.trading_start_ms > nowMs)) throw new Error('Trading is already open.');
      args = { time_ms: '0' };
      words = 'Open trading now. This can never be undone.';
      break;
    }
    case 'set_metadata': {
      const check = readLaunchForm({ name: 'x', symbol: 'X', decimals: '0', supply: '1', owner: token, logoUrl: params.logoUrl, website: params.website, description: params.description });
      const bad = check.problems.filter((p) => /^(Logo link|Website|Description)/.test(p));
      if (bad.length) throw new Error(bad.join(' '));
      args = { logo_url: check.args.logo_url, website: check.args.website, description: check.args.description };
      words = 'Change the logo link, website and description. The change is counted and public.';
      break;
    }
    default:
      break;
  }
  const { operation } = await tokenContract(token).functions[action](args, { onlyOperation: true });
  return { operation: JSON.parse(JSON.stringify(operation)), args, words };
}

/**
 * Sends one owner action, signed by the owner's wallet. Reads the token first: it must be a launch
 * template token whose owner is the signer. Returns { transactionId, blockNumber, info }.
 */
export async function sendOwnerAction({ provider, nodeUrl, signer, token, action, params, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const before = await readLaunchToken(nodeUrl, token);
  if (!before.isLaunchToken || before.notSetUp) throw new Error(`${before.reason ?? 'This token is not set up.'} Nothing was sent.`);
  if (!before.knownTemplate) throw new Error('This token\'s code is not a build published by Koinos Tools. Nothing was sent.');
  const owner = signer.getAddress();
  if (!before.settings.owner) throw new Error('This token has no owner any more: nothing can be changed. Nothing was sent.');
  if (before.settings.owner !== owner) throw new Error(`Only the owner (${before.settings.owner}) can do this. Pick that account in Kondor. Nothing was sent.`);
  const poolCodeSha256 = action === 'set_pool' ? await poolCode(nodeUrl, params?.address) : undefined;
  const { operation } = await buildOwnerAction(token, action, { ...params, network, poolCodeSha256, nowMs: await chainTime(provider) }, before.settings);
  const target = { owner, token, operation };
  const verify = (tx, extra) => verifyOwnerTransaction(tx, target, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: owner } });
  await transaction.pushOperation(operation);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  return { ...sent, info: await readLaunchToken(nodeUrl, token) };
}

// Plain words for an error. step is the last onStep() value.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (error?.name === 'SubmitUnknownError') return message;
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if (error?.name === 'ManaError' || /out_of_mana|not enough mana/i.test(message)) {
    return 'The paying account does not have enough Mana. For a launch, send some KOIN to the NEW token account in Kondor first (Mana comes from the KOIN an account holds), wait a minute, and try again. Nothing was sent.';
  }
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted|does not read back/i.test(message)) {
    return 'It was sent, but the node did not confirm it in time. Look the token up below in a minute before trying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}

export { ENTRY, LAUNCH_TOKEN_ABI, MAX_TAX_BPS };
