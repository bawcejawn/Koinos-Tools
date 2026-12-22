// Code cookbook (item 102): tiny copy-paste recipes for everyday Koinos code, with koilib 10.0.0.
//
// Each recipe is one small function below, with a comment block that names it:
//   @recipe <id>   @group <read|tokens|send|events|wallet|tools>   @title <plain title>
// The page shows each function exactly as written here (site/code-cookbook/recipes.json, made by
// `npm run code-cookbook`; a test fails when it is out of date), so what people copy is what the tests run.
// Every chain recipe runs on a real local test chain in tools/code-cookbook/e2e/ (never mainnet).
//
// Recipes never ask for a key. Sends take a `signer`: in a browser, the person's wallet
// (window.kondor.getSigner(address)); in a script, a koilib Signer made from your own key, kept in an
// environment variable, never written in your code.

import { Contract, Provider, Signer, Transaction, utils } from 'koilib';

// ---------- read the chain ----------

/**
 * @recipe connect
 * @group read
 * @title Connect to a node
 * One Provider for all reads and sends. When a call fails, koilib throws and the NEXT call uses the next node:
 * wrap reads in "Retry a read when the node is busy".
 */
export function connectToNode(nodes = ['https://api.koinos.io', 'https://api.koinosblocks.com']) {
  return new Provider(nodes);
}

/**
 * @recipe head
 * @group read
 * @title Latest block and its time
 * The newest block's number and time, and the last irreversible block (the one that can never change).
 */
export async function latestBlock(provider) {
  const head = await provider.getHeadInfo();
  return {
    height: Number(head.head_topology.height),
    time: new Date(Number(head.head_block_time)),
    irreversible: Number(head.last_irreversible_block ?? 0), // a field that is 0 is left out of the answer
  };
}

/**
 * @recipe is-mainnet
 * @group read
 * @title Is this node on mainnet?
 * Compare the node's chain id with Koinos mainnet's before showing "real coins". Nodes may spell the same id two
 * ways (- or +, _ or /), so compare one spelling.
 */
export async function isMainnet(provider) {
  const MAINNET = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA';
  const id = String(await provider.getChainId());
  return id.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') === MAINNET;
}

/**
 * @recipe mana
 * @group read
 * @title Mana of an account
 * How much Mana an account can spend now, in KOIN (Mana always uses KOIN's 8 decimals).
 */
export async function manaOf(provider, address) {
  const rc = await provider.getAccountRc(address);
  return utils.formatUnits(rc, 8);
}

/**
 * @recipe nonce
 * @group read
 * @title Next nonce of an account
 * The count of transactions this account has sent. koilib fills it in for you; read it to debug "nonce" errors.
 */
export async function nonceOf(provider, address) {
  return Number(await provider.getNonce(address));
}

/**
 * @recipe block
 * @group read
 * @title Read one block
 * A block by number, with its transactions.
 */
export async function readBlock(provider, height) {
  const [entry] = await provider.getBlocks(height, 1);
  const block = entry?.block;
  return { id: entry?.block_id, height: Number(entry?.block_height ?? height), transactions: block?.transactions?.length ?? 0, producer: block?.header?.signer };
}

/**
 * @recipe tx-by-id
 * @group read
 * @title Find a transaction by id
 * Where a transaction landed (its block), or null when the node has not seen it.
 */
export async function findTransaction(provider, id) {
  const { transactions } = await provider.getTransactionsById([id]);
  const found = transactions?.[0];
  if (!found) return null;
  return { id: found.transaction.id, blocks: found.containing_blocks ?? [], operations: found.transaction.operations?.length ?? 0 };
}

/**
 * @recipe history
 * @group read
 * @title Latest transactions of an account
 * The newest entries of an account's history (needs a node with account history, like api.koinos.io).
 */
export async function recentHistory(provider, address, limit = 10) {
  const { values = [] } = await provider.call('account_history.get_account_history', { address, limit, ascending: false, irreversible: false });
  return values.map((v) => ({ seq: Number(v.seq_num ?? 0), transaction: v.trx?.transaction?.id ?? null, block: v.block?.header?.height ?? null }));
}

// ---------- tokens ----------

/**
 * @recipe token
 * @group tokens
 * @title Open a token contract
 * Any Koinos token (KOIN too) with koilib's built-in token ABI. Never use an ABI read from the chain or typed by a person in a browser.
 */
export function openToken(provider, address, signer) {
  return new Contract({ id: address, abi: utils.tokenAbi, provider, signer });
}

/**
 * @recipe token-info
 * @group tokens
 * @title Name, symbol, decimals and supply
 * What a token says about itself. Names can be copied: check the address too.
 */
export async function tokenInfo(token) {
  const read = async (name) => (await token.functions[name]()).result?.value;
  const [name, symbol, decimals, supply] = await Promise.all([read('name'), read('symbol'), read('decimals'), read('totalSupply')]);
  return { name, symbol, decimals: Number(decimals), supply: utils.formatUnits(supply ?? '0', Number(decimals)) };
}

/**
 * @recipe balance
 * @group tokens
 * @title Balance of an account
 * A token balance as text ("12.5"). Pass the token's own decimals: KOIN has 8, other tokens differ (see tokenInfo).
 */
export async function balanceOf(token, owner, decimals) {
  if (!Number.isInteger(decimals)) throw new Error('Pass the token\'s decimals (KOIN: 8; others: see tokenInfo)');
  const { result } = await token.functions.balanceOf({ owner });
  return utils.formatUnits(result?.value ?? '0', decimals);
}

/**
 * @recipe allowance
 * @group tokens
 * @title How much a spender may take
 * What `spender` may move from `owner` with transferFrom (an approval). "0" means none.
 */
export async function allowanceOf(token, owner, spender, decimals) {
  if (!Number.isInteger(decimals)) throw new Error('Pass the token\'s decimals');
  const { result } = await token.functions.allowance({ owner, spender });
  return utils.formatUnits(result?.value ?? '0', decimals);
}

/**
 * @recipe parse-amount
 * @group tokens
 * @title Typed amount to whole units
 * "2.5" KOIN becomes "250000000". Exact: never use floating point for coins.
 */
export function toUnits(text, decimals = 8) {
  const s = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('Type a plain number, like 2.5');
  const units = utils.parseUnits(s, decimals);
  if (BigInt(units) <= 0n) throw new Error('The amount must be more than 0');
  return units;
}

/**
 * @recipe format-amount
 * @group tokens
 * @title Whole units to a readable amount
 * "250000000" with 8 decimals becomes "2.5".
 */
export function fromUnits(units, decimals = 8) {
  return utils.formatUnits(String(units), decimals);
}

/**
 * @recipe check-address
 * @group tokens
 * @title Check an address for typos
 * Koinos addresses carry a checksum: a one-letter typo fails this check.
 */
export function isGoodAddress(text) {
  const a = String(text).trim();
  return /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a) && utils.isChecksumAddress(a);
}

// ---------- send ----------

/**
 * @recipe reverted
 * @group send
 * @title Check a send really worked
 * A transaction can land in a block REVERTED: Mana is spent, nothing moves, and koilib does not throw. Check the block's receipt.
 */
export function checkReceipt(receipt) {
  if (!receipt) throw new Error('No receipt: the node did not take the transaction');
  if (receipt.reverted) throw new Error(`The transaction failed: ${(receipt.logs ?? []).join('; ') || 'reverted'}`);
  return receipt;
}

/**
 * @recipe confirmed
 * @group send
 * @title Wait for the block, and check it worked
 * Only the block's own receipt says a send worked. An error with sentId means "maybe sent": look it up before sending again.
 */
export async function confirmed(provider, id) {
  let receipt;
  let block;
  try {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), 90_000); });
    const look = async () => {
      ({ blockNumber: block } = await provider.wait(id, 'byBlock', 60_000));
      const [entry] = await provider.getBlocks(block, 1, undefined, { returnReceipt: true });
      receipt = entry?.receipt?.transaction_receipts?.find((r) => r.id === id);
    };
    await Promise.race([look(), late]).finally(() => clearTimeout(timer));
  } catch { /* told below */ }
  if (!receipt) throw Object.assign(new Error(`Maybe sent: look up transaction ${id} before you send again`), { sentId: id });
  checkReceipt(receipt);
  return { id, block: Number(block), manaUsed: utils.formatUnits(receipt.rc_used ?? '0', 8) };
}

/**
 * @recipe submit
 * @group send
 * @title Send a signed transaction, once
 * Tells the chain's own "no" (an error) from no clear answer ("maybe sent", an error with sentId), so nobody sends twice.
 */
export async function submit(provider, signedTransaction) {
  const { id } = signedTransaction;
  try {
    await provider.sendTransaction(signedTransaction);
  } catch (error) {
    let code; // the chain answers with its own error code; a lost connection or a busy gateway does not
    try { ({ code } = JSON.parse(error.message)); } catch { /* not the chain's answer */ }
    if (Number.isInteger(code) && code !== 429 && !(code >= 500 && code < 600)) throw error;
    throw Object.assign(new Error(`Maybe sent: look up transaction ${id} before you send again`), { sentId: id });
  }
  return confirmed(provider, id);
}

/**
 * @recipe sign-exactly
 * @group wallet
 * @title Get signatures for exactly this transaction
 * The wallet gets a copy, and its signatures count only if it signed the same transaction (same id). abis: { [contract
 * address]: abi }, so the wallet shows the calls in words.
 */
export async function signExactly(signer, transaction, abis) {
  const signed = await signer.signTransaction(JSON.parse(JSON.stringify(transaction)), abis);
  if (signed.id !== transaction.id || !signed.signatures?.length) throw new Error('The wallet changed the transaction. Nothing was sent.');
  return signed.signatures;
}

/**
 * @recipe send
 * @group send
 * @title Send a token (or KOIN)
 * Signs and sends a transfer, then waits for its block. token: opened with a signer. value: whole units.
 * Always set rcLimit: koilib's default is ALL your Mana, which makes a second quick send fail.
 */
export async function sendToken(token, to, value) {
  const from = token.signer.getAddress();
  const rcLimit = await manaLimit(token.provider, from);
  const { transaction } = await token.functions.transfer({ from, to, value }, { rcLimit, sendTransaction: false });
  return submit(token.provider, transaction);
}

/**
 * @recipe mana-limit
 * @group send
 * @title Cap the Mana a send may use
 * rc_limit is the most Mana a transaction may burn: the account's Mana, never more than your cap. Below the cap
 * it is all the Mana left, so wait for one send's block before the next.
 */
export async function manaLimit(provider, address, capKoin = '1') {
  const rc = BigInt(await provider.getAccountRc(address));
  const cap = BigInt(utils.parseUnits(capKoin, 8));
  if (rc === 0n) throw new Error('No Mana: this account needs some KOIN');
  return (rc < cap ? rc : cap).toString();
}

/**
 * @recipe send-capped
 * @group send
 * @title Send with your own Mana limit
 * The same transfer with rcLimit set, so one send can never use more Mana than you allow.
 */
export async function sendWithLimit(token, to, value, rcLimit) {
  const { transaction } = await token.functions.transfer({ from: token.signer.getAddress(), to, value }, { rcLimit, sendTransaction: false });
  return (await submit(token.provider, transaction)).id;
}

/**
 * @recipe approve
 * @group send
 * @title Approve a spender
 * Lets a contract (an app, like a pool) take up to `value` of your tokens. On Koinos only contracts can spend
 * approvals, not wallets. Approve only what is needed.
 */
export async function approve(token, spender, value) {
  const owner = token.signer.getAddress();
  const rcLimit = await manaLimit(token.provider, owner);
  const { transaction } = await token.functions.approve({ owner, spender, value }, { rcLimit, sendTransaction: false });
  return (await submit(token.provider, transaction)).id;
}

/**
 * @recipe revoke
 * @group send
 * @title Cancel an approval
 * Sets the allowance back to 0. Removing a site in your wallet does not do this: approvals live on the chain.
 */
export async function revoke(token, spender) {
  return approve(token, spender, '0');
}

/**
 * @recipe batch
 * @group send
 * @title Two sends in one transaction
 * Both happen or neither does, and you sign once. Build each operation with onlyOperation, then send them together.
 */
export async function sendMany(provider, token, signer, payments) {
  const from = signer.getAddress();
  const tx = new Transaction({ signer, provider, options: { rcLimit: await manaLimit(provider, from) } });
  for (const { to, value } of payments) {
    const { operation } = await token.functions.transfer({ from, to, value }, { onlyOperation: true });
    await tx.pushOperation(operation);
  }
  await tx.sign();
  return { operations: payments.length, ...(await submit(provider, tx.transaction)) };
}

/**
 * @recipe sign-then-send
 * @group send
 * @title Sign first, send later
 * Prepare and sign without sending (to show it, or hand it to someone), then send exactly that.
 */
export async function signThenSend(provider, token, signer, to, value) {
  const { operation } = await token.functions.transfer({ from: signer.getAddress(), to, value }, { onlyOperation: true });
  const header = { rc_limit: await manaLimit(provider, signer.getAddress()) };
  const tx = await Transaction.prepareTransaction({ header, operations: [operation] }, provider, signer.getAddress());
  const signatures = await signExactly(signer, tx);
  return (await submit(provider, { ...tx, signatures })).id;
}

/**
 * @recipe another-payer
 * @group send
 * @title Let another account pay the Mana
 * A wallet with no KOIN can still send a token: the payer covers the Mana. Both sign. A sponsor must check the
 * operations before it signs.
 */
export async function sendPaidBy(provider, token, signer, payerSigner, to, value) {
  const { operation } = await token.functions.transfer({ from: signer.getAddress(), to, value }, { onlyOperation: true });
  const payer = payerSigner.getAddress();
  const tx = await Transaction.prepareTransaction({ header: { payer, rc_limit: await manaLimit(provider, payer) }, operations: [operation] }, provider, payer);
  const signatures = [...await signExactly(signer, tx), ...await signExactly(payerSigner, tx)];
  return (await submit(provider, { ...tx, signatures })).id;
}

/**
 * @recipe open-contract
 * @group send
 * @title Open your own contract
 * abi: the ABI file your contract build made, kept in your app. In a browser, never pass an ABI read from the chain or
 * typed by a person.
 */
export function openContract(provider, address, abi, signer) {
  return new Contract({ id: address, abi, provider, signer });
}

/**
 * @recipe call-contract
 * @group send
 * @title Call any contract
 * A read answers at once and costs nothing; a write is signed, sent and checked. method and args are named as in your ABI.
 */
export async function callContract(contract, method, args = {}) {
  if (!contract.abi?.methods?.[method]) throw new Error(`The ABI has no method "${method}"`);
  if (contract.abi.methods[method].read_only) return (await contract.functions[method](args)).result;
  if (!contract.signer) throw new Error('Open the contract with a signer to change something');
  const rcLimit = await manaLimit(contract.provider, contract.signer.getAddress());
  const { transaction } = await contract.functions[method](args, { rcLimit, sendTransaction: false });
  return (await submit(contract.provider, transaction)).id;
}

/**
 * @recipe station-pays
 * @group send
 * @title Would a Mana Station pay for this?
 * A Mana Station is a contract that pays other people's Mana for the calls its owner allows. Ask it first: free, read only.
 */
export async function stationPays(provider, station, sender, operations, rcLimit) {
  const address = { type: 'bytes', options: { '(btype)': 'ADDRESS' } };
  const abi = {
    methods: { would_pay: { argument: 'sponsor.check_args', return: 'sponsor.check_result', entry_point: 0xda1fd8f5, read_only: true } },
    koilib_types: { nested: { sponsor: { nested: {
      check_args: { fields: { sender: { ...address, id: 1 }, rc: { type: 'uint64', id: 2 }, contract: { ...address, id: 3 }, entry_point: { type: 'uint32', id: 4 } } },
      check_result: { fields: { ok: { type: 'bool', id: 1 }, reason: { type: 'string', id: 2 } } },
    } } } },
  };
  const contract = new Contract({ id: station, abi, provider });
  for (const { call_contract: call } of operations) {
    if (!call) return { ok: false, reason: 'only contract calls' };
    const { result } = await contract.functions.would_pay({ sender, rc: rcLimit, contract: call.contract_id, entry_point: call.entry_point });
    if (!result?.ok) return { ok: false, reason: result?.reason ?? 'it said no' };
  }
  return { ok: true };
}

/**
 * @recipe send-by-station
 * @group send
 * @title Pay the Mana with a Mana Station
 * The person needs no KOIN and signs once. usualMana: what the calls normally cost (the station's check adds 1.5).
 * abis: { [contract address]: abi }, so the wallet shows the calls in words.
 */
export async function sendPaidByStation(provider, signer, station, operations, { usualMana = '0.5', abis } = {}) {
  const sender = signer.getAddress();
  const rcLimit = (BigInt(utils.parseUnits(usualMana, 8)) + 150_000_000n).toString();
  const answer = await stationPays(provider, station, sender, operations, rcLimit);
  if (!answer.ok) throw new Error(`The Mana Station does not pay for this: ${answer.reason}`);
  const header = { payer: station, payee: sender, rc_limit: rcLimit };
  const tx = await Transaction.prepareTransaction({ header, operations }, provider, station);
  const signatures = await signExactly(signer, tx, abis);
  return (await submit(provider, { ...tx, signatures })).id;
}

/**
 * @recipe why-failed
 * @group send
 * @title Explain why a send failed
 * Turn a node error into one plain line for people.
 */
export function plainError(error) {
  if (error?.sentId) return `It may have gone through (transaction ${error.sentId}). Look it up before you send again.`;
  let m = String(error?.message ?? error);
  try { m = String(JSON.parse(m).error ?? m); } catch { /* plain text */ }
  if (/insufficient.*\b(rc|mana|resources)\b|\brc limit\b/i.test(m)) return 'Not enough Mana. Wait for it to refill, or hold more KOIN.';
  if (/insufficient|balance/i.test(m)) return 'Not enough coins for this send.';
  if (/\bnonce\b/i.test(m)) return 'Another send from this account is still pending. Wait a few seconds and try again.';
  if (/reject|denied|cancel/i.test(m)) return 'The wallet said no. Nothing was sent.';
  if (/fetch|network|timeout/i.test(m)) return 'Could not reach the node. Check your balance before you send again.';
  return `It did not go through: ${m.slice(0, 200)}`;
}

// ---------- events and receipts ----------

/**
 * @recipe receipt-events
 * @group events
 * @title Read what a transaction did
 * Decode a token's events in a receipt (transfers with from, to and value).
 */
export async function eventsOf(token, receipt) {
  // Token event names (newer tokens, then KOIN's). Only these are decoded: other names are skipped, never looked up.
  const TOKEN_EVENTS = ['token.transfer_event', 'token.mint_event', 'token.burn_event', 'token.approve_event',
    'koinos.contracts.token.transfer_event', 'koinos.contracts.token.mint_event', 'koinos.contracts.token.burn_event'];
  const events = (receipt.events ?? []).filter((e) => e.source === token.getId() && TOKEN_EVENTS.includes(e.name));
  return Promise.all(events.map(async (e) => {
    const d = await token.decodeEvent(e);
    return { name: d.name, ...d.args };
  }));
}

/**
 * @recipe block-transfers
 * @group events
 * @title Token transfers in a block
 * Every transfer event of one token in one block, read from the block's receipts.
 */
export async function transfersInBlock(provider, token, height) {
  const [entry] = await provider.getBlocks(height, 1, undefined, { returnReceipt: true });
  const out = [];
  for (const r of entry?.receipt?.transaction_receipts ?? []) {
    for (const e of r.events ?? []) {
      if (e.source !== token.getId() || !['token.transfer_event', 'koinos.contracts.token.transfer_event'].includes(e.name)) continue;
      const d = await token.decodeEvent(e);
      out.push({ transaction: r.id, from: d.args.from, to: d.args.to, value: d.args.value });
    }
  }
  return out;
}

/**
 * @recipe decode-operation
 * @group events
 * @title Read the calls inside a transaction
 * What a transaction asks a token to do, in words (the method and its arguments).
 */
export async function callsIn(token, transaction) {
  const calls = (transaction.operations ?? []).filter((op) => op.call_contract?.contract_id === token.getId());
  return Promise.all(calls.map(async (op) => {
    const d = await token.decodeOperation(op);
    return { method: d.name, args: d.args };
  }));
}

/**
 * @recipe wait-tx
 * @group events
 * @title Wait until a transaction is in a block
 * byBlock works on every node; give up after a time limit instead of waiting forever.
 */
export async function waitFor(transaction, ms = 60_000) {
  const { blockNumber } = await transaction.wait('byBlock', ms);
  return blockNumber;
}

// ---------- wallets and signatures ----------

/**
 * @recipe kondor-signer
 * @group wallet
 * @title Use the person's Kondor wallet
 * Load kondor-js (npm: kondor-js) on the page first. Without the Kondor extension it never answers, so give up after a
 * while. Kondor asks the person before signing.
 */
export async function kondorSigner(kondor = globalThis.kondor, waitMs = 120_000) {
  if (!kondor) throw new Error('Load kondor-js first');
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('No answer from Kondor. Is it installed and unlocked?')), waitMs); });
  const [account] = await Promise.race([kondor.getAccounts(), late]).finally(() => clearTimeout(timer));
  if (!account) throw new Error('Kondor shared no account');
  return kondor.getSigner(account.address);
}

/**
 * @recipe sign-message
 * @group wallet
 * @title Sign a message
 * Shows you hold an address, sending nothing. A signature can be reused: put your site's name and a fresh random
 * challenge in the message.
 */
export async function signMessage(signer, message) {
  const signature = await signer.signMessage(message); // Kondor may answer base64url text, koilib bytes
  const bytes = typeof signature === 'string' ? utils.decodeBase64url(signature) : signature;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 65) throw new Error('The wallet did not return a signature');
  return utils.encodeBase64url(bytes);
}

/**
 * @recipe verify-message
 * @group wallet
 * @title Check a signed message
 * Which address signed this message? Compare it with the address the person claims.
 */
export async function signedBy(message, signatureBase64url) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message)));
  return Signer.recoverAddress(hash, utils.decodeBase64url(signatureBase64url));
}

/**
 * @recipe who-signed
 * @group wallet
 * @title Who signed a transaction
 * The addresses whose signatures are on a transaction.
 */
export async function signersOf(transaction) {
  return Signer.recoverAddresses(transaction);
}

// ---------- tools ----------

/**
 * @recipe retry
 * @group tools
 * @title Retry a read when the node is busy
 * Public nodes limit bursts. Try again with growing waits before showing an error.
 */
export async function withRetry(read, tries = 4) {
  for (let i = 1; ; i += 1) {
    try {
      return await read();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
  }
}

/**
 * @recipe many-balances
 * @group tools
 * @title Balances of many accounts
 * A few at a time, so the node does not refuse a burst.
 */
export async function balancesOf(token, owners, decimals, atOnce = 4) {
  const out = {};
  for (let i = 0; i < owners.length; i += atOnce) {
    const part = owners.slice(i, i + atOnce);
    const values = await Promise.all(part.map((o) => withRetry(() => balanceOf(token, o, decimals))));
    part.forEach((o, j) => { out[o] = values[j]; });
  }
  return out;
}

/**
 * @recipe short-address
 * @group tools
 * @title Show an address short
 * "1AbCd…xYz9" for buttons and lists. Always show the full address before a send.
 */
export function shortAddress(address) {
  const a = String(address);
  return a.length > 12 ? `${a.slice(0, 5)}…${a.slice(-4)}` : a;
}
