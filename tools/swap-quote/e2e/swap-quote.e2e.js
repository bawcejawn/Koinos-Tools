// The swap and quote library on a real local chain in Docker, against a real pool contract:
// quotes are made from what the chain says, then the swaps are really made, and what the
// trader receives must equal the quote to the last unit. Never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:swap-quote   (needs Docker and internet)
//
// The pool contract is A Few Pools' (github.com/bawcejawn/A-Few-Pools, contracts/pool), used with
// its owner's permission (2026-12-05) as a test fixture only: it is DOWNLOADED while the test runs,
// at a pinned commit, and checked against a SHA-256 fingerprint. It is not copied into this repo
// and stays under its own license (all rights reserved). It uses the 'fee-first' model.
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TOKEN_WASM, TOKEN_WASM_SHA256 } from '../../local-chain/src/assets.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import {
  amountIn as amountInFor, amountOut as amountOutFor, balanceOf, bestRoute, buildQuote, rpc, validateQuote,
} from '../src/index.js';

const PROJECT = 'koinos-tools-swap-quote-test';
const RPC_PORT = 8320;
const E8 = 100000000n;

// Pinned download of the pool contract (see above).
export const POOL_COMMIT = '2b9d1c6e88803aaf8133d4fa6c0a4e91c883412e';
export const POOL_FILES = {
  wasm: { path: 'contracts/pool/build/release/pool.wasm', sha256: '5ed4148ee5969bc1c0ecf4b1d7c2a99c09329a248e8798182e94ee815f7a0460' },
  abi: { path: 'contracts/pool/build/pool-abi.json', sha256: '2c0a24c1ad6c26ba278900611ede842c675e614c38c4952e04cebbd113e726f7' },
};
const CACHE = fileURLToPath(new URL('../e2e-cache/', import.meta.url)); // git-ignored

async function pinnedDownload({ path, sha256 }) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${sha256}-${path.split('/').pop()}`);
  if (!existsSync(file)) {
    const res = await fetch(`https://raw.githubusercontent.com/bawcejawn/A-Few-Pools/${POOL_COMMIT}/${path}`);
    if (!res.ok) throw new Error(`could not download ${path}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) {
    rmSync(file, { force: true });
    throw new Error(`${path} does not match its pinned fingerprint (got ${got})`);
  }
  return bytes;
}

test('swap quotes on a local chain with a real pool contract', { timeout: 25 * 60_000 }, async (t) => {
  const poolWasm = await pinnedDownload(POOL_FILES.wasm);
  const poolAbi = JSON.parse((await pinnedDownload(POOL_FILES.abi)).toString('utf8'));

  const runDir = mkdtempSync(join(tmpdir(), 'swap-quote-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 10000 });
  const call = rpc(chain.rpcUrl);

  // Three Koinos Box tokens (they have approve, which the pool contract's pull needs): the kit's TKN
  // and two more deployed here, T3 and T4. (The kit's tKOIN is an older build without approve.)
  const TKN = info.testToken.address;
  const tokenWasm = readFileSync(TOKEN_WASM);
  assert.equal(createHash('sha256').update(tokenWasm).digest('hex'), TOKEN_WASM_SHA256);
  const t3 = await chain.deployToken(tokenWasm);
  const T3 = t3.getId();
  const t4 = await chain.deployToken(tokenWasm);
  const T4 = t4.getId();
  const tokens = { [T4]: t4, [TKN]: chain.token, [T3]: t3 };
  const mint = async (token, to, whole) => {
    const { operation } = await tokens[token].functions.mint({ to, value: (BigInt(whole) * E8).toString() }, { onlyOperation: true });
    await chain.send([operation], [tokens[token].signer, chain.genesis]);
  };

  // The pool contract, under a fresh random key (its address is the contract), owned by `owner`.
  const owner = await chain.newAccount({ koin: '1000', token: '0' });
  owner.provider = provider;
  const poolKey = new Signer({ privateKey: randomBytes(32), provider });
  const POOL = poolKey.getAddress();
  const deployer = new Contract({ id: POOL, abi: poolAbi, provider, signer: poolKey, bytecode: poolWasm });
  const { operation: upload } = await deployer.deploy({ abi: JSON.stringify(poolAbi), onlyOperation: true });
  await chain.send([upload], [poolKey, chain.genesis]);
  const { operation: init } = await deployer.functions.initialize({ owner: owner.getAddress() }, { onlyOperation: true });
  await chain.send([init], [poolKey, chain.genesis]);
  const poolAs = (signer) => new Contract({ id: POOL, abi: poolAbi, provider, signer }).functions;
  const tokenAs = (token, signer) => new Contract({ id: token, abi: utils.tokenAbi, provider, signer }).functions;

  // Sends operations signed by `who` (who pays its own Mana) and waits for the block.
  const send = async (who, ops) => {
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '2000000000' } });
    for (const [fn, args] of ops) await tx.pushOperation(fn, args);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };

  // Three pools with different fees and prices, so routing has real choices.
  const lp = await chain.newAccount({ koin: '100000', token: '100000' });
  lp.provider = provider;
  await mint(T3, lp.getAddress(), 100000);
  await mint(T4, lp.getAddress(), 100000);
  const POOLS = [[T4, TKN, 30, 20000n, 10000n], [TKN, T3, 100, 8000n, 16000n], [T4, T3, 50, 5000n, 10500n]];
  for (const [a, b, fee] of POOLS) await send(owner, [[poolAs(owner).create_pool, { token_a: a, token_b: b, fee_bps: fee }]]);
  await send(lp, POOLS.flatMap(([a, b, , ra, rb]) => [
    [tokenAs(a, lp).approve, { owner: lp.getAddress(), spender: POOL, value: (ra * E8).toString() }],
    [tokenAs(b, lp).approve, { owner: lp.getAddress(), spender: POOL, value: (rb * E8).toString() }],
    [poolAs(lp).add_liquidity, { from: lp.getAddress(), token_a: a, token_b: b, amount_a: (ra * E8).toString(), amount_b: (rb * E8).toString(), min_shares: '1' }],
  ]));

  // Venue snapshots, read from the chain the way any aggregator would.
  const readVenues = async () => Promise.all(POOLS.map(async ([a, b]) => {
    const { result: p } = await poolAs().get_pool({ token_a: a, token_b: b });
    return {
      id: `afp:${p.token_a}:${p.token_b}`, kind: 'cpmm', venue: 'local-pool', model: 'fee-first', address: POOL,
      feeBps: Number(p.fee_bps), ownerShareBps: Number(p.owner_share_bps || 0),
      tokenA: p.token_a, tokenB: p.token_b, reserveA: BigInt(p.reserve_a), reserveB: BigInt(p.reserve_b),
    };
  }));
  const tokenMeta = (address) => ({ address, decimals: 8, symbol: address === T4 ? 'T4' : address === TKN ? 'TKN' : 'T3' });
  const balances = async (who) => Object.fromEntries(await Promise.all([T4, TKN, T3].map(async (tk) => [tk, await balanceOf(call, tk, who)])));

  // Runs a quote the way the standard says a wallet does with one-hop-per-call pools: each route in
  // order, each leg as approve + swap of exactly the leg's amount; middle legs guarded by their own
  // amountOut, the last leg of each route by the route's minAmountOut.
  const execute = async (who, quote) => {
    const ops = [];
    for (const route of quote.routes) {
      route.legs.forEach((leg, i) => {
        const last = i === route.legs.length - 1;
        ops.push([tokenAs(leg.tokenIn, who).approve, { owner: who.getAddress(), spender: leg.contract, value: leg.amountIn }]);
        ops.push([poolAs(who).swap, {
          from: who.getAddress(), token_in: leg.tokenIn, token_out: leg.tokenOut, amount_in: leg.amountIn,
          min_out: last ? route.minAmountOut : leg.amountOut, receiver: who.getAddress(),
        }]);
      });
    }
    return send(who, ops);
  };

  const trader = await chain.newAccount({ koin: '50000', token: '50000' });
  trader.provider = provider;
  await mint(T4, trader.getAddress(), 50000);
  const quoteFor = async (tokenIn, tokenOut, amount, options) => {
    const venues = await readVenues();
    const r = bestRoute(venues, tokenIn, tokenOut, amount, options);
    const q = buildQuote(r, { tokenIn: tokenMeta(tokenIn), tokenOut: tokenMeta(tokenOut), network: 'local', slippageBps: 50 });
    assert.deepEqual(validateQuote(q), []);
    return q;
  };

  await t.test('our math equals the pool contract\'s own get_quote, for 300 random sizes', async () => {
    const venues = await readVenues();
    const rnd = () => BigInt(`0x${randomBytes(6).toString('hex')}`);
    for (let i = 0; i < 300; i++) {
      const v = venues[i % venues.length];
      const [tin, tout] = i % 2 ? [v.tokenA, v.tokenB] : [v.tokenB, v.tokenA];
      const [rin, rout] = tin === v.tokenA ? [v.reserveA, v.reserveB] : [v.reserveB, v.reserveA];
      const x = (rnd() % (rin / 2n)) + 1n;
      const ours = amountOutFor('fee-first', x, rin, rout, v.feeBps);
      const { result } = await poolAs().get_quote({ token_in: tin, token_out: tout, amount_in: x.toString() });
      assert.equal(ours, BigInt(result?.value || 0), `amount ${x}`);
      if (i % 10 === 0 && ours > 1n) {
        // and the least amount in for an exact amount out never asks more than the contract does
        const want = ours / 2n;
        const mine = amountInFor('fee-first', want, rin, rout, v.feeBps);
        const { result: theirs } = await poolAs().get_quote_in({ token_in: tin, token_out: tout, amount_out: want.toString() });
        assert.ok(mine <= BigInt(theirs.value), `in for ${want}`);
        assert.ok(amountOutFor('fee-first', mine, rin, rout, v.feeBps) >= want);
      }
    }
  });

  await t.test('a one-pool swap pays exactly the quote', async () => {
    const q = await quoteFor(T4, TKN, 10n * E8, { maxHops: 1, maxSplits: 1 });
    assert.equal(q.routes.length, 1);
    assert.equal(q.routes[0].legs.length, 1);
    const before = await balances(trader.getAddress());
    await execute(trader, q);
    const after = await balances(trader.getAddress());
    assert.equal(after[TKN] - before[TKN], BigInt(q.amountOut));
    assert.equal(before[T4] - after[T4], BigInt(q.amountIn)); // Mana is used, not burned: the balance only pays the swap
  });

  await t.test('a two-hop route (TKN to T3 to T4) pays exactly the quote', async () => {
    // Leave out the direct TKN/T4 pool so the only way is through T3.
    const venues = (await readVenues()).filter((v) => !(new Set([v.tokenA, v.tokenB]).has(T4) && new Set([v.tokenA, v.tokenB]).has(TKN)));
    const r = bestRoute(venues, TKN, T4, 50n * E8, { maxSplits: 1 });
    const q = buildQuote(r, { tokenIn: tokenMeta(TKN), tokenOut: tokenMeta(T4), network: 'local', slippageBps: 50 });
    assert.deepEqual(validateQuote(q), []);
    assert.deepEqual(q.routes[0].legs.map((l) => l.tokenOut), [T3, T4]);
    const before = await balances(trader.getAddress());
    await execute(trader, q);
    const after = await balances(trader.getAddress());
    assert.equal(after[T4] - before[T4], BigInt(q.amountOut));
    assert.equal(before[TKN] - after[TKN], BigInt(q.amountIn));
    assert.equal(after[T3], before[T3], 'nothing is left over in the middle token');
  });

  await t.test('a big trade split across routes pays exactly the quote, and more than one route alone', async () => {
    const amount = 3000n * E8;
    const single = await quoteFor(T4, TKN, amount, { maxSplits: 1 });
    const q = await quoteFor(T4, TKN, amount, { maxSplits: 3 });
    assert.ok(q.routes.length >= 2, `routes: ${q.routes.length}`);
    assert.ok(BigInt(q.amountOut) > BigInt(single.amountOut));
    t.diagnostic(`split gets ${q.amountOut} vs ${single.amountOut} on one route`);
    const before = await balances(trader.getAddress());
    await execute(trader, q);
    const after = await balances(trader.getAddress());
    assert.equal(after[TKN] - before[TKN], BigInt(q.amountOut));
    assert.equal(before[T4] - after[T4], BigInt(q.amountIn));
  });

  await t.test('if the price moves past the slippage limit, the swap is refused and nothing moves', async () => {
    const q = await quoteFor(T4, TKN, 100n * E8, { maxHops: 1, maxSplits: 1 });
    // Someone else trades first and moves the price well past 0.5%.
    const other = await chain.newAccount({ koin: '10000', token: '0' });
    other.provider = provider;
    await mint(T4, other.getAddress(), 10000);
    const front = await quoteFor(T4, TKN, 2000n * E8, { maxHops: 1, maxSplits: 1 });
    await execute(other, front);
    const before = await balances(trader.getAddress());
    await assert.rejects(execute(trader, q), /below min_out|reverted/);
    const after = await balances(trader.getAddress());
    assert.equal(after[TKN], before[TKN]);
    assert.equal(after[T4], before[T4]);
    // a fresh quote works again
    const fresh = await quoteFor(T4, TKN, 100n * E8, { maxHops: 1, maxSplits: 1 });
    await execute(trader, fresh);
    assert.equal((await balances(trader.getAddress()))[TKN] - after[TKN], BigInt(fresh.amountOut));
  });
});
