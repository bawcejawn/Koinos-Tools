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
import { assertNotRevertedInBlock, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { ENTRY, LAUNCH_TOKEN_ABI } from './abi.js';
import { MAX_TAX_BPS, TEMPLATE_SHA256, bpsToPercent, formatAmount, parseAmount, percentToBps, readLaunchToken } from './settings.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});

const REFUSE = 'The transaction is not the one that was built';

// ---------- the form ----------

/**
 * The launch form in plain text -> { args, problems }. args is initialize's arguments (numbers as
 * strings, the way koilib wants them); problems is a list of plain sentences (empty when all is well).
 */
export function readLaunchForm(form) {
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
  if ((buy > 0 || sell > 0) && !form.burnTax && !ADDRESS.test(taxTo)) problems.push('Tax wallet: paste the wallet that receives the tax, or tick "burn the tax".');
  if (form.token && owner === form.token) problems.push('The owner must be another wallet, not the new token address.');
  if (form.token && taxTo && taxTo === form.token) problems.push('The tax wallet must be another wallet, not the new token address.');
  const args = {
    name,
    symbol,
    decimals: Number.isInteger(decimals) ? decimals : 0,
    supply: supply.toString(),
    owner,
    buy_tax_bps: buy,
    sell_tax_bps: sell,
    tax_to: buy > 0 || sell > 0 ? taxTo : '',
    lock_code: form.lockCode !== false,
  };
  return { args, problems };
}

// Plain-word summary of what will be launched, shown before the wallet opens.
export function launchSummary(args) {
  const lines = [
    `${args.name} (${args.symbol}), ${args.decimals} decimals.`,
    `Total supply: ${formatAmount(args.supply, args.decimals)} ${args.symbol}.`,
    `Every token goes to the owner wallet ${args.owner}. No more can ever be made.`,
  ];
  if (args.buy_tax_bps || args.sell_tax_bps) {
    lines.push(`Buy tax ${bpsToPercent(args.buy_tax_bps)}, sell tax ${bpsToPercent(args.sell_tax_bps)}. ${args.tax_to ? `The tax goes to ${args.tax_to}.` : 'The tax is burned.'} You can lower them later, never raise them.`);
  } else {
    lines.push('No taxes. (They can never be added later: taxes only go down.)');
  }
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
  if (expect.network === 'test' && h.chain_id === MAINNET_CHAIN_ID) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && h.chain_id !== MAINNET_CHAIN_ID) refuse('it is not for mainnet');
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
  if (network === 'mainnet' && chainId !== MAINNET_CHAIN_ID) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && chainId === MAINNET_CHAIN_ID) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  return chainId;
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
  const { args, problems } = readLaunchForm({ ...form, token });
  if (problems.length) throw new Error(problems.join(' '));
  onStep('check');
  const chainId = await checkNetwork(provider, network);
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
    || s.tax_to !== args.tax_to || s.code_locked !== args.lock_code || String(s.initial_supply) !== args.supply) {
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
});

// Actions that can never be undone: the page asks for a tick first.
export const ONE_WAY = Object.freeze(['lock_code', 'transfer_ownership']);

/**
 * Checks an owner action against the token's settings as they are now, and builds it.
 * params: set_taxes { buyTax, sellTax } (percent text); set_pool / set_tax_exempt { address, enabled };
 * set_tax_to { address } ('' = burn); lock_code {}; transfer_ownership { address } ('' = give up).
 * Returns { operation, args, words }.
 */
export async function buildOwnerAction(token, action, params, settings) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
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
      args = { address, enabled };
      words = action === 'set_pool'
        ? `${enabled ? 'Mark' : 'Unmark'} ${address} as a pool: sends to and from it (buys, sells, liquidity) ${enabled ? 'pay' : 'stop paying'} the tax. Only an address with contract code can be a pool.`
        : `${enabled ? 'Add' : 'Remove'} ${address} ${enabled ? 'to' : 'from'} the tax-free list.`;
      break;
    }
    case 'set_tax_to': {
      if (address && !ADDRESS.test(address)) throw new Error('Paste a wallet address, or leave it empty to burn the tax.');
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
      if (address && !ADDRESS.test(address)) throw new Error('Paste the new owner\'s address, or leave it empty to give up ownership.');
      if (address === token) throw new Error('The owner must be another wallet, not the token address.');
      if (!address && settings && !settings.code_locked) throw new Error('Lock the code first: without an owner, nobody could ever lock it.');
      args = { address };
      words = address
        ? `Make ${address} the owner. You will no longer be able to change anything, and your wallet stops being tax-free.`
        : 'Give up ownership forever. Nobody will ever be able to change the taxes or lists again, and your wallet stops being tax-free.';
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
  const { operation } = await buildOwnerAction(token, action, params, before.settings);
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
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && /\b(reject(ed)?|denied|declined|cancell?ed by (the )?user|user (closed|cancell?ed))\b/i.test(message)) {
    return 'You said no in Kondor. Nothing was sent.';
  }
  return explainError(error)?.message ?? message;
}

export { ENTRY, LAUNCH_TOKEN_ABI, MAX_TAX_BPS };
