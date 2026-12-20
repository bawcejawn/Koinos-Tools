// The local test chain: starts the node, produces blocks, deploys test tokens and hands them out.
//
// Keys: every key here is made fresh with a secure random generator when the chain starts,
// lives only in this process's memory, and is never printed, logged or written to disk.
// Stopping the chain throws them away, which is why every start is a brand-new chain.

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Contract, Provider, Signer, Transaction, utils } from 'koilib';
import {
  KOIN_WASM, KOIN_WASM_SHA256, LOCAL_KOINOS_DIR, METADATA_CONTRACT, METADATA_ENTRY_POINT, TOKEN_WASM, TOKEN_WASM_SHA256,
  ensureDescriptors, ensureMetadataContract,
} from './assets.js';
import { buildGenesis } from './genesis.js';
import { addVotes } from './block-header.js';
import { assertAddress, isAddress } from './address.js';

export { assertAddress, isAddress };
import { DEFAULT_PROJECT, checkDocker, composeDown, composeUp, isPortFree } from './docker.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const DEFAULTS = {
  rpcPort: 8280,
  project: DEFAULT_PROJECT,
  blockMs: 3000, // an empty block this often even when idle, like mainnet's 3-second blocks
  pollMs: 200, // how often to look for new transactions (they go into a block right away)
  startTimeoutMs: 15 * 60_000,
};

// Koinos mainnet's chain id. The kit refuses to send anything to a node that reports it.
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

export const TOKEN_DECIMALS = 8;

// How long a block waits for the account history service to show its last transaction (see waitForHistory).
export const HISTORY_WAIT_MS = 20_000;

// How much fund() gives unless asked otherwise (whole tokens).
// The name service system contract shipped with local-koinos (pinned) and the entry points it is wired with.
const NAME_SERVICE = { wasm: 'name_service.wasm', sha256: '236f3c2f89febd7625d8a1f381bb2e0ca7b4e541cbbe6683a63869ccfb959fe8', setRecord: 0xe248c73a, getName: 0xe5070a16, getAddress: 0xa61ae5e8 };
export const DEFAULT_GRANT = { koin: '1000', token: '1000' };

// Largest grant allowed in one fund() call, in whole tokens, so typos cannot mint absurd amounts.
export const MAX_GRANT = 1_000_000n;

// KOIN for the genesis account, which pays the Mana for every start-up and faucet transaction.
export const GENESIS_KOIN = '10000000';

// System calls that make Mana come from KOIN balances, as on mainnet (koinos.chain.system_call_id),
// and the KOIN contract's entry points for them.
export const SYSCALL = { get_account_rc: 201, consume_account_rc: 202 };
export const KOIN_ENTRY = { get_account_rc: 0x2d464aab, consume_account_rc: 0x80e3f5c9 };
// System call get_contract_metadata (a contract's code fingerprint and permissions). A fresh chain
// does not have it ("thunk 112 is not enabled"). Mainnet added it by a governance vote (applied
// January 2024) as a system contract; the kit deploys that same contract (see assets.js).
export const GET_CONTRACT_METADATA = 112;

// Mana limit for each transaction the kit sends: 2,000 Mana, or 95% of what the payer has.
// The mempool reserves a pending transaction's whole limit until its block is irreversible
// (60 blocks later), so asking for all of an account's Mana would block its next transaction.
export const TX_RC_CAP = 200_000_000_000n;

// Turns a whole-token amount like "12.5" into the smallest unit ("satoshi") string, with checks.
export function toSatoshi(amount, decimals = TOKEN_DECIMALS) {
  const text = String(amount).trim();
  if (!/^\d{1,16}(\.\d+)?$/.test(text)) throw new Error(`amount must be a plain positive number, got "${text}"`);
  const [, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new Error(`amount "${text}" has more than ${decimals} decimal places`);
  const value = BigInt(utils.parseUnits(text, decimals));
  if (value > MAX_GRANT * 10n ** BigInt(decimals)) throw new Error(`amount "${text}" is more than the limit of ${MAX_GRANT} per request`);
  return value.toString();
}

// The id of the transaction a refused block names ("transaction_id" in the node's answer), or null.
export function failedTransactionId(error) {
  try {
    const id = JSON.parse(String(error?.message ?? ''))?.transaction_id;
    return typeof id === 'string' && /^0x1220[0-9a-f]{64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function rcLimitFor(available) {
  const cap = (BigInt(available) * 95n) / 100n;
  return (cap < TX_RC_CAP ? cap : TX_RC_CAP).toString();
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readPinned(path, sha256) {
  const bytes = readFileSync(path);
  const actual = sha256Hex(bytes);
  if (actual !== sha256) throw new Error(`${path} is not the expected contract build (sha256 ${actual})`);
  return bytes;
}

function randomSigner(provider) {
  return new Signer({ privateKey: randomBytes(32), provider });
}

const STOP_WAIT_MS = 10_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class LocalChain {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.runDir = options.runDir ?? join(process.cwd(), 'local-chain-data');
    this.rpcUrl = `http://127.0.0.1:${this.options.rpcPort}`;
    this.provider = new Provider([this.rpcUrl]);
    this.log = options.log ?? (() => {});
    // Docker helpers; tests swap these for fakes.
    this.docker = { checkDocker, composeUp, composeDown, isPortFree, ensureDescriptors, ensureMetadataContract, ...options.docker };
    this.running = false;
    this.queue = Promise.resolve(); // blocks, one at a time
    this.txQueue = Promise.resolve(); // transactions sent by the kit, one at a time
    this.lastTimestamp = 0;
    // Block times are the real clock plus this (ms). The node refuses blocks from the future, so a test that
    // needs time to pass (skipTime) starts the chain in the past with a negative timeOffsetMs.
    this.timeOffsetMs = Number(options.timeOffsetMs ?? 0);
    if (!Number.isSafeInteger(this.timeOffsetMs) || this.timeOffsetMs > 0) throw new Error('timeOffsetMs must be 0 or less (the node refuses blocks from the future)');
    // Governance proposal ids (0x1220...) the kit's block producer votes yes on in every block it
    // makes, as a mainnet block producer does. Empty: no votes. Tests set it.
    this.approvedProposals = [];
    this.paused = false; // true: no automatic blocks (advanceBlocks still makes them)
    this.dropped = new Set(); // ids of transactions the chain refused at block time: never tried again
    this.lastDropped = [];
  }

  // Ids of transactions left out of blocks since the last call (tests check them).
  takeDropped() {
    const out = this.lastDropped;
    this.lastDropped = [];
    return out;
  }

  // Starts everything. Resolves once test tokens are deployed and blocks are being produced.
  async start() {
    const docker = await this.docker.checkDocker();
    if (!docker.ok) throw new Error(docker.problem);
    if (!(await this.docker.isPortFree(this.options.rpcPort))) {
      throw new Error(`Port ${this.options.rpcPort} is already in use. Stop whatever uses it ` +
        '(maybe a local chain that is still running: run "npm run chain:stop"), or pick another port with --port.');
    }
    const koinWasm = readPinned(KOIN_WASM, KOIN_WASM_SHA256);
    const tokenWasm = readPinned(TOKEN_WASM, TOKEN_WASM_SHA256);

    mkdirSync(this.runDir, { recursive: true });
    this.genesis = randomSigner(this.provider);
    writeFileSync(join(this.runDir, 'genesis_data.json'), JSON.stringify(buildGenesis(this.genesis.getAddress()), null, 2));
    this.log('Checking node files...');
    await this.docker.ensureDescriptors(this.runDir);
    const metadataPath = await this.docker.ensureMetadataContract(this.runDir);

    this.log('Starting the Koinos node in Docker (the first time downloads about 300 MB; please wait)...');
    this.running = true;
    try {
      await this.docker.composeUp(this.composeOptions());
      if (!this.running) throw new Error('stopped while starting');
      await this.waitForNode();
      this.chainId = await this.provider.getChainId();
      if (isMainnetChainId(this.chainId)) throw new Error(`${this.rpcUrl} is Koinos MAINNET, not the local chain. Nothing was sent.`);
      this.producer = this.produceLoop();

      this.log('Deploying test tokens...');
      this.koin = await this.deployToken(koinWasm);
      await this.send([{ set_system_contract: { contract_id: this.koin.getId(), system_contract: true } }], [this.genesis]);
      await this.mint(this.genesis.getAddress(), { koin: GENESIS_KOIN, token: '0' }, { limit: false });
      // From here on, Mana comes from KOIN balances, as on mainnet.
      await this.send(['get_account_rc', 'consume_account_rc'].map((name) => ({
        set_system_call: {
          call_id: SYSCALL[name],
          target: { system_call_bundle: { contract_id: this.koin.getId(), entry_point: KOIN_ENTRY[name] } },
        },
      })), [this.genesis]);
      // get_contract_metadata, set up the way mainnet has it.
      this.metadataContract = await this.deployContract(readPinned(metadataPath, METADATA_CONTRACT.sha256));
      await this.send([
        { set_system_contract: { contract_id: this.metadataContract.getId(), system_contract: true } },
        {
          set_system_call: {
            call_id: GET_CONTRACT_METADATA,
            target: { system_call_bundle: { contract_id: this.metadataContract.getId(), entry_point: METADATA_ENTRY_POINT } },
          },
        },
      ], [this.genesis]);
      this.token = await this.deployToken(tokenWasm);
      this.info = await this.describe();
      writeFileSync(join(this.runDir, 'chain-info.json'), JSON.stringify(this.info, null, 2));
    } catch (error) {
      await this.stop().catch(() => {});
      throw error;
    }
    return this.info;
  }

  composeOptions() {
    return { project: this.options.project, runDir: this.runDir, rpcPort: this.options.rpcPort };
  }

  async waitForNode() {
    const deadline = Date.now() + this.options.startTimeoutMs;
    for (;;) {
      try {
        await this.provider.getHeadInfo();
        // The account history service must answer before the first block: one that starts after the chain's
        // first blocks never indexes any later block (seen on busy CI runners, 2026-12-09), so every history
        // read in the tests would come back empty.
        await this.provider.call('account_history.get_account_history', { address: this.genesis.getAddress(), limit: 1, ascending: false, irreversible: false });
        return;
      } catch (error) {
        if (!this.running) throw new Error('stopped');
        if (Date.now() > deadline) throw new Error(`The node did not start in time (${error.message}).`);
        await sleep(1000);
      }
    }
  }

  // Produces one block holding the pending transactions, oldest first, as many as fit in the chain's
  // limits per block (like a real block producer: the rest wait for the next block). Calls are queued
  // so blocks never overlap.
  // auto: made by produceLoop, so skipped (resolves to null) while blocks are paused.
  produceBlock({ auto = false } = {}) {
    const next = this.queue.then(async () => {
      if (auto && this.paused) return null;
      const head = await this.provider.getHeadInfo();
      const { pending_transactions: all = [] } = await this.provider.call('mempool.get_pending_transactions', { limit: '500' });
      let pending = await this.fitInBlock(all.filter((p) => !this.dropped.has(p.transaction?.id)));
      const height = Number(head.head_topology.height ?? 0) + 1;
      // Timestamps must go up from block to block, even when two blocks are made in the same millisecond.
      this.lastTimestamp = Math.max(Date.now() + this.timeOffsetMs, this.lastTimestamp + 1, Number(head.head_block_time ?? 0) + 1);
      // A transaction the mempool took can still fail when its block is made (its payer says no now, or its
      // nonce was used by another one). A real block producer leaves it out and makes the block without it;
      // so does this one, and it never tries that transaction again.
      for (;;) {
        const block = await this.genesis.prepareBlock({
          header: { height: String(height), timestamp: String(this.lastTimestamp) },
          transactions: pending.map((p) => p.transaction),
        });
        addVotes(block, this.approvedProposals);
        try {
          await this.provider.submitBlock(await this.genesis.signBlock(block));
          await this.waitForHistory(pending.map((p) => p.transaction));
          return { height, transactions: pending.length };
        } catch (error) {
          const failed = failedTransactionId(error);
          if (!failed || !pending.some((p) => p.transaction?.id === failed)) throw error;
          this.dropped.add(failed);
          this.lastDropped.push(failed);
          this.log(`Left out transaction ${failed}: ${String(error.message).slice(0, 160)}`);
          pending = pending.filter((p) => p.transaction?.id !== failed);
        }
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }

  // The node's account history service indexes a block a moment after the chain takes it; on a busy
  // machine (CI) that moment can be many seconds. Like a block explorer that is caught up, wait until
  // the block's last transaction shows in its payer's history, so the next read sees it (at most 20 s;
  // a node without the service is skipped). Seen in CI: allowances, portfolio and escrow e2e read an
  // empty history right after their transaction's block.
  async waitForHistory(transactions) {
    const last = transactions[transactions.length - 1];
    const payer = last?.header?.payer;
    if (!last?.id || !payer) return;
    const deadline = Date.now() + HISTORY_WAIT_MS;
    for (;;) {
      let answer;
      try {
        answer = await this.provider.call('account_history.get_account_history', { address: payer, limit: 10, ascending: false, irreversible: false });
      } catch {
        return; // no account history service on this node
      }
      if ((answer?.values ?? []).some((v) => v?.trx?.transaction?.id === last.id)) return;
      if (Date.now() > deadline) {
        this.log(`Account history has not indexed transaction ${last.id} yet; going on.`);
        return;
      }
      await sleep(100);
    }
  }

  // The pending transactions, oldest first, that fit together in one block: the chain refuses a whole
  // block whose transactions use more compute, disk or network than its limits. Always at least one,
  // so a transaction too big for any block still gets its answer from the chain.
  async fitInBlock(pending) {
    if (pending.length <= 1) return pending;
    let limits;
    try {
      limits = (await this.provider.call('chain.get_resource_limits', {}))?.resource_limit_data;
    } catch {
      return pending;
    }
    const kinds = ['compute_bandwidth', 'disk_storage', 'network_bandwidth'];
    const used = Object.fromEntries(kinds.map((k) => [k, 0n]));
    const out = [];
    for (const p of pending) {
      const fits = kinds.every((k) => {
        const limit = BigInt(limits?.[`${k}_limit`] ?? 0);
        return limit === 0n || used[k] + BigInt(p[`${k}_used`] ?? 0) <= limit;
      });
      if (!fits && out.length > 0) break;
      for (const k of kinds) used[k] += BigInt(p[`${k}_used`] ?? 0);
      out.push(p);
    }
    return out;
  }

  // Makes n empty blocks right away. Useful in tests: after 60 blocks, Mana the mempool
  // reserved for earlier transactions is released, as happens on mainnet after about 3 minutes.
  async advanceBlocks(n = 1) {
    for (let i = 0; i < n; i++) await this.produceBlock();
  }

  // Stops automatic blocks, so a test can put several transactions in the mempool before the
  // next block (as happens on mainnet within one 3-second block). advanceBlocks() still works.
  // Returns once any block that was already being made is done. While paused, the kit's own send(),
  // mint(), fund() and deploy calls wait for a block that never comes (and fail after 60 seconds):
  // call advanceBlocks() or resumeBlocks() first.
  async pauseBlocks() {
    this.paused = true;
    await this.queue; // a block already being made finishes; queued automatic ones are skipped
  }

  resumeBlocks() {
    this.paused = false;
  }

  // Moves chain time forward by ms, for tests of things that happen after a date (an airdrop's end date)
  // without waiting days. Only works on a chain started in the past (options.timeOffsetMs < 0), and never
  // past the real clock, because the node refuses blocks from the future. Returns the next block's time.
  async skipTime(ms) {
    if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('skipTime: ms must be a positive whole number');
    if (this.timeOffsetMs + ms > 0) throw new Error('skipTime: start the chain further in the past (timeOffsetMs) to skip this much');
    this.timeOffsetMs += ms;
    await this.advanceBlocks(1);
    return Date.now() + this.timeOffsetMs;
  }

  // A block as soon as a transaction arrives, and an empty one every blockMs when idle.
  async produceLoop() {
    let lastBlock = 0;
    while (this.running) {
      if (this.paused) {
        await sleep(this.options.pollMs);
        continue;
      }
      try {
        const { pending_transactions: pending = [] } = await this.provider.call('mempool.get_pending_transactions', { limit: '1' });
        if (pending.length > 0 || Date.now() - lastBlock >= this.options.blockMs) {
          const made = await this.produceBlock({ auto: true });
          if (!made) continue; // paused meanwhile
          const { height, transactions } = made;
          lastBlock = Date.now();
          if (transactions > 0) this.log(`Block ${height}: ${transactions} transaction(s)`);
        }
      } catch (error) {
        if (this.running) this.log(`Block production problem: ${error.message}`);
      }
      await sleep(this.options.pollMs);
    }
  }

  // Signs a transaction with each signer (the last one pays), sends it and waits until it is in a block.
  // One at a time: the genesis account pays for most of them, and its nonce comes from chain state,
  // so two transactions prepared before the next block would get the same nonce.
  send(operations, signers) {
    const next = this.txQueue.then(() => this.sendNow(operations, signers));
    this.txQueue = next.catch(() => {});
    return next;
  }

  async sendNow(operations, signers) {
    const payer = signers[signers.length - 1].getAddress();
    const rc = await this.provider.getAccountRc(payer);
    let tx = await Transaction.prepareTransaction(
      { header: { payer, rc_limit: rcLimitFor(rc) }, operations },
      this.provider,
      payer,
    );
    for (const signer of signers) tx = await signer.signTransaction(tx);
    const { receipt, transaction } = await this.provider.sendTransaction(tx);
    if (receipt?.reverted) throw new Error(`transaction reverted: ${(receipt.logs ?? []).join('; ')}`);
    const { blockNumber } = await transaction.wait('byBlock', 60_000);
    return { id: transaction.id, blockNumber };
  }

  // Deploys a token contract under a fresh random address. That address's key is the mint authority.
  async deployToken(bytecode) {
    return this.deployContract(bytecode, utils.tokenAbi);
  }

  // Deploys any contract under a fresh random address (its key stays in memory, as contract.signer).
  async deployContract(bytecode, abi = { methods: {} }) {
    const owner = randomSigner(this.provider);
    const contract = new Contract({ id: owner.getAddress(), abi, provider: this.provider, signer: owner, bytecode });
    const { operation } = await contract.deploy({ onlyOperation: true });
    await this.send([operation], [owner, this.genesis]);
    return contract;
  }

  // Installs the chain's name service (the pinned system contract from local-koinos) and names KOIN "koin", as on
  // mainnet, so contracts that ask System.getContractAddress('koin') find it. Once per chain; returns its address.
  async installNameService() {
    if (this.nameService) return this.nameService;
    const bytes = readFileSync(join(LOCAL_KOINOS_DIR, 'system-contracts', NAME_SERVICE.wasm));
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== NAME_SERVICE.sha256) throw new Error(`name_service.wasm is not the pinned file (${sha})`);
    const ns = await this.deployContract(bytes);
    const g = this.genesis;
    await this.send([
      { set_system_contract: { contract_id: ns.getId(), system_contract: true } },
      { set_system_call: { call_id: 10000, target: { system_call_bundle: { contract_id: ns.getId(), entry_point: NAME_SERVICE.getName } } } },
      { set_system_call: { call_id: 10001, target: { system_call_bundle: { contract_id: ns.getId(), entry_point: NAME_SERVICE.getAddress } } } },
    ], [g]);
    // name_service.set_record_arguments { string name = 1; bytes address = 2; }
    const name = Buffer.from('koin');
    const address = Buffer.from(utils.decodeBase58(this.koin.getId()));
    const args = utils.encodeBase64url(Buffer.concat([Buffer.from([0x0a, name.length]), name, Buffer.from([0x12, address.length]), address]));
    await this.send([{ call_contract: { contract_id: ns.getId(), entry_point: NAME_SERVICE.setRecord, args } }], [g]);
    this.nameService = ns.getId();
    return this.nameService;
  }

  async describe() {
    const tokenInfo = async (contract) => {
      const read = async (name) => (await contract.functions[name]()).result?.value;
      return {
        address: contract.getId(),
        name: await read('name'),
        symbol: await read('symbol'),
        decimals: Number(await read('decimals')),
      };
    };
    return {
      network: 'local test chain (not mainnet)',
      rpcUrl: this.rpcUrl,
      chainId: this.chainId,
      genesisAddress: this.genesis.getAddress(),
      koin: await tokenInfo(this.koin),
      testToken: await tokenInfo(this.token),
      metadataContract: this.metadataContract.getId(),
    };
  }

  async mint(address, { koin, token }, { limit = true } = {}) {
    const operations = [];
    const signers = [];
    const mints = [];
    for (const [contract, amount] of [[this.koin, koin], [this.token, token]]) {
      if (!contract || amount === undefined) continue;
      const value = limit ? toSatoshi(amount) : BigInt(utils.parseUnits(String(amount), TOKEN_DECIMALS)).toString();
      if (value === '0') continue;
      const { operation } = await contract.functions.mint({ to: address, value }, { onlyOperation: true });
      operations.push(operation);
      signers.push(contract.signer);
      const symbol = contract === this.koin ? this.info?.koin.symbol : this.info?.testToken.symbol;
      mints.push({ contract: contract.getId(), symbol, amount: utils.formatUnits(value, TOKEN_DECIMALS), value });
    }
    // Each token's own key signs its mint; the genesis account pays the Mana.
    if (operations.length > 0) await this.send(operations, [...signers, this.genesis]);
    return { address, mints };
  }

  // Mints test KOIN and test tokens to an address. Amounts are whole tokens, as strings.
  async fund(address, { koin = DEFAULT_GRANT.koin, token = DEFAULT_GRANT.token } = {}) {
    if (!this.running || !this.token) throw new Error('the local chain is not running');
    assertAddress(address);
    const grant = { koin: String(koin), token: String(token) };
    toSatoshi(grant.koin);
    toSatoshi(grant.token);
    return this.mint(address, grant);
  }

  // A fresh random test account, funded and ready to sign on this chain. For tests: the key stays in memory.
  async newAccount(grant) {
    const signer = randomSigner(this.provider);
    await this.fund(signer.getAddress(), grant);
    return signer;
  }

  async balanceOf(contract, owner) {
    const { result } = await contract.functions.balanceOf({ owner });
    return BigInt(result?.value ?? '0');
  }

  async stop() {
    this.running = false;
    // Wait for the block producer to finish, but not forever if the node stopped answering.
    const settled = Promise.all([this.producer?.catch(() => {}), this.queue, this.txQueue]);
    await Promise.race([settled, sleep(STOP_WAIT_MS)]);
    await this.docker.composeDown(this.composeOptions());
    // Forget the keys.
    this.genesis = undefined;
    this.koin = undefined;
    this.token = undefined;
    this.metadataContract = undefined;
  }
}

export async function startLocalChain(options) {
  const chain = new LocalChain(options);
  await chain.start();
  return chain;
}
