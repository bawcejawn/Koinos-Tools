// Real coins on Koinos mainnet for the book's guest wallet (Carl, 2026-12-07). After a practice claim, the
// reader can claim the same airdrop for real: BUN and FLOUR are reward tokens on mainnet, made only by claims,
// once per wallet per airdrop, and the book's sponsor contract pays the Mana, so the reader needs no KOIN.
//
// What is sent: ONE transaction, payer = the sponsor, payee = the reader, ONE operation = claim(reader, drop)
// on BUN or FLOUR, Mana limit = the sponsor's own min_rc. The guest key signs it in this browser; the key is
// never sent anywhere (only the signed transaction is). Checked before signing (checkClaim): a transaction that
// is not exactly that is refused.
//
// koilib is passed in (window's bundle on the page, the npm package in tests). The ABIs are built in below,
// only the parts the book uses, and tests check them against the contracts' generated ABIs: never one read
// from the chain (CLAUDE.md, CVE-2026-41242).

// sponsor: the book's Mana sponsor; null would switch real claims OFF (no button). The first sponsor
// (1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir, 2026-12-07) pays at most 1 KOIN of Mana per claim, fixed forever, and a book
// claim costs about 1.4-1.6 KOIN of Mana on mainnet (the sponsor's own checks plus the claim, about 2.8-3.1 million
// compute units at 48 rc each), so it can never pay. The second (1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY, set up by Carl
// 2026-12-08 at block 41,742,201, checked proven: tokens BUN and FLOUR, 2.5 to 4 KOIN per claim) is the one used.
// minRc: the least Mana limit a sponsor must allow, so a claim never runs out of Mana halfway (which would cost the
// sponsor its Mana and claim nothing).
export const MAINNET = Object.freeze({
  nodeUrl: 'https://api.koinos.io',
  chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==',
  sponsor: '1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY',
  minRc: 250_000_000n, // = MAINNET_MIN_RC in tools/book-sponsor/src/sponsor.js (a test checks)
  tokens: Object.freeze({
    BUN: '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc',
    FLOUR: '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb',
  }),
});

export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const DROP_ID = /^[a-z0-9-]{1,24}$/;
export const CLAIM_ENTRY = 3709549617;
export const DECIMALS = 8;
// Never more Mana than this on one claim, whatever the sponsor says.
export const MAX_RC = 400_000_000n;

// The costliest book claim, measured on a local chain (tools/book-sponsor e2e, 2026-12-08: the holders claim on FLOUR,
// with the sponsor's own checks), rounded up. Priced with the chain's live resource costs before each claim.
export const CLAIM_USAGE = Object.freeze({ disk: 220n, network: 360n, compute: 3_300_000n });

/** The Mana limit for one claim: 1.5 x the costliest claim at today's prices, within the sponsor's min..max. */
export function pickRcLimit(limits, { minRc, maxRc }) {
  const d = limits?.resource_limit_data ?? limits ?? {};
  const cost = (k) => {
    let v;
    try { v = BigInt(d[k] ?? 0); } catch { v = 0n; }
    if (v <= 0n) fail('Could not read the price of Mana. Nothing was sent.');
    return v;
  };
  const est = CLAIM_USAGE.disk * cost('disk_storage_cost') + CLAIM_USAGE.network * cost('network_bandwidth_cost') + CLAIM_USAGE.compute * cost('compute_bandwidth_cost');
  if (est * 11n > maxRc * 10n) fail('Mana is very expensive on Koinos right now, more than the book\'s sponsor allows. Try again later. Nothing was sent.');
  const want = (est * 3n + 1n) / 2n;
  return want < minRc ? minRc : want > maxRc ? maxRc : want;
}

const ADDR = { type: 'bytes', options: { '(btype)': 'ADDRESS' } };
const U64 = { type: 'uint64', options: { jstype: 'JS_STRING' } };
export const TOKEN_ABI = {
  methods: {
    claim: { argument: 'token.claim_args', return: 'token.empty_object', entry_point: CLAIM_ENTRY, read_only: false },
    has_claimed: { argument: 'token.claim_args', return: 'token.boole', entry_point: 2281854685, read_only: true },
    balance_of: { argument: 'token.balance_of_args', return: 'token.uint64', entry_point: 1550980247, read_only: true },
  },
  koilib_types: { nested: { token: { nested: {
    empty_object: { fields: {} },
    claim_args: { fields: { account: { ...ADDR, id: 1 }, drop: { type: 'string', id: 2 } } },
    balance_of_args: { fields: { owner: { ...ADDR, id: 1 } } },
    boole: { fields: { value: { type: 'bool', id: 1 } } },
    uint64: { fields: { value: { ...U64, id: 1 } } },
  } } } },
};
export const SPONSOR_ABI = {
  methods: {
    get_sponsor_info: { argument: 'sponsor.empty_object', return: 'sponsor.sponsor_info', entry_point: 643537368, read_only: true },
    would_sponsor: { argument: 'sponsor.check_args', return: 'sponsor.boole', entry_point: 1499121489, read_only: true },
  },
  koilib_types: { nested: { sponsor: { nested: {
    empty_object: { fields: {} },
    sponsor_info: { fields: {
      template: { type: 'string', id: 1 }, koin: { ...ADDR, id: 2 }, owner: { ...ADDR, id: 3 },
      tokens: { ...ADDR, id: 4, rule: 'repeated' }, min_rc: { ...U64, id: 5 }, max_rc: { ...U64, id: 6 },
      setup_transaction: { type: 'bytes', id: 7 }, setup_height: { ...U64, id: 8 },
    } },
    check_args: { fields: { token: { ...ADDR, id: 1 }, account: { ...ADDR, id: 2 }, drop: { type: 'string', id: 3 } } },
    boole: { fields: { value: { type: 'bool', id: 1 } } },
  } } } },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };

// Public nodes turn away bursts with no CORS header, so the browser sees only "Failed to fetch": try reads again.
export async function retry(read, { tries = 4, waitMs = 800 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await read();
    } catch (e) {
      if (i >= tries || !/fetch|network|timeout|429|50\d|ECONN|socket/i.test(String(e?.message ?? e))) throw e;
      await wait(waitMs * i);
    }
  }
}

// The airdrop's real token and drop, or null when this airdrop has no real version.
export function realDrop(airdrop, net = MAINNET) {
  if (!net?.sponsor || !ADDRESS.test(net.sponsor)) return null; // real claims are off
  const token = net?.tokens?.[airdrop?.token];
  if (!token || !ADDRESS.test(token) || !DROP_ID.test(String(airdrop?.drop ?? ''))) return null;
  return { token, drop: airdrop.drop, symbol: airdrop.token, amount: BigInt(airdrop.amount) };
}

function contracts(koilib, provider, net, token) {
  return {
    token: new koilib.Contract({ id: token, abi: TOKEN_ABI, provider }),
    sponsor: new koilib.Contract({ id: net.sponsor, abi: SPONSOR_ABI, provider }),
  };
}

/** What the chain says about this airdrop for this wallet: { claimed, wouldPay, balance (satoshi) }. */
export async function realStatus({ koilib, provider, net = MAINNET, account, airdrop }) {
  const d = realDrop(airdrop, net) ?? fail('This airdrop is practice only.');
  if (!ADDRESS.test(String(account))) fail('That wallet address does not look right.');
  const c = contracts(koilib, provider, net, d.token);
  const claimed = Boolean((await retry(() => c.token.functions.has_claimed({ account, drop: d.drop }))).result?.value);
  const wouldPay = claimed ? false : Boolean((await retry(() => c.sponsor.functions.would_sponsor({ token: d.token, account, drop: d.drop }))).result?.value);
  const balance = BigInt((await retry(() => c.token.functions.balance_of({ owner: account }))).result?.value ?? 0);
  return { claimed, wouldPay, balance };
}

/** The wallet's REAL BUN and FLOUR on Koinos (read only): { BUN, FLOUR } in 1/100000000, or null when real claims are off. */
export async function realBalances({ koilib, provider, net = MAINNET, account }) {
  if (!net?.sponsor || !ADDRESS.test(String(account))) return null;
  provider ??= new koilib.Provider([net.nodeUrl]);
  const out = {};
  for (const [symbol, token] of Object.entries(net.tokens)) {
    if (!ADDRESS.test(String(token))) continue;
    const c = new koilib.Contract({ id: token, abi: TOKEN_ABI, provider });
    out[symbol] = BigInt((await retry(() => c.functions.balance_of({ owner: account }))).result?.value ?? 0);
  }
  return out;
}

/** Throws unless tx is exactly the sponsored claim we mean to sign. */
export async function checkClaim(koilib, tx, { net, token, account, drop, rcLimit, signed = false }) {
  const h = tx?.header ?? {};
  const no = (why) => fail(`Not signed: ${why}.`);
  if (h.payer !== net.sponsor) no('someone other than the book sponsor would pay');
  if (h.payee !== account) no('it is for another wallet');
  if (h.chain_id !== net.chainId) no('it is for another chain');
  if (String(h.rc_limit) !== String(rcLimit) || BigInt(h.rc_limit) > MAX_RC) no('its Mana limit is wrong');
  const ops = tx?.operations ?? [];
  if (ops.length !== 1 || Object.keys(ops[0]).length !== 1) no('it must be exactly one claim');
  const call = ops[0].call_contract;
  if (!call || call.contract_id !== token || Number(call.entry_point) !== CLAIM_ENTRY) no('it is not a claim on this coin');
  let args;
  try {
    args = await new koilib.Serializer(TOKEN_ABI.koilib_types).deserialize(call.args, 'token.claim_args');
  } catch {
    no('its claim can not be read');
  }
  if (args?.account !== account || args?.drop !== drop) no('it claims something else');
  if (signed && (tx.signatures ?? []).length !== 1) no('it must carry only your signature');
}

/**
 * Claim an airdrop for real with the guest wallet; the sponsor pays the Mana.
 * wallet: the book's guest wallet ({ address, wif }). onStep(text) shows progress.
 * Returns { transactionId, already, pending, rcUsed } (already: claimed before, nothing sent; pending: sent, but
 * not seen in a block yet).
 */
export async function realClaim({ koilib, net = MAINNET, provider, wallet, airdrop, onStep = () => {}, waitMs = 120_000 }) {
  const d = realDrop(airdrop, net) ?? fail('This airdrop is practice only.');
  const signer = koilib.Signer.fromWif(String(wallet?.wif ?? ''));
  const account = signer.getAddress();
  if (account !== wallet.address) fail('Your wallet key does not match its address. Reload the book.');
  provider ??= new koilib.Provider([net.nodeUrl]);
  signer.provider = provider;
  onStep('Asking Koinos…');
  const status = await realStatus({ koilib, provider, net, account, airdrop });
  if (status.claimed) return { already: true, transactionId: null };
  if (!status.wouldPay) {
    fail(airdrop.onlyHolders
      ? `The sponsor can't pay for this one yet: you need real ${airdrop.onlyHolders} in your wallet first.`
      : 'The sponsor can\'t pay for this claim right now (it may be out of Mana, or the airdrop is all gone). Try again later.');
  }
  const c = contracts(koilib, provider, net, d.token);
  const info = (await retry(() => c.sponsor.functions.get_sponsor_info({}))).result ?? {};
  const minRc = BigInt(info.min_rc ?? 0);
  const maxRc = BigInt(info.max_rc ?? 0) < MAX_RC ? BigInt(info.max_rc ?? 0) : MAX_RC;
  if (minRc <= 0n || minRc > maxRc) fail('The sponsor\'s Mana limits look wrong. Nothing was sent.');
  if (minRc < BigInt(net.minRc ?? 0)) fail('The sponsor allows too little Mana for a claim. Nothing was sent.');
  if (!(info.tokens ?? []).includes(d.token)) fail('The sponsor does not pay for this coin. Nothing was sent.');
  const rcLimit = pickRcLimit(await retry(() => provider.call('chain.get_resource_limits', {})), { minRc, maxRc });

  const { operation } = await c.token.functions.claim({ account, drop: d.drop }, { onlyOperation: true });
  const tx = new koilib.Transaction({ provider, signer, options: { payer: net.sponsor, payee: account, rcLimit: String(rcLimit), chainId: net.chainId } });
  await tx.pushOperation(operation);
  await retry(() => tx.prepare());
  const expect = { net, token: d.token, account, drop: d.drop, rcLimit };
  await checkClaim(koilib, tx.transaction, expect);
  await tx.sign();
  await checkClaim(koilib, tx.transaction, { ...expect, signed: true });
  onStep('Sending…');
  const receipt = await tx.send();
  if (receipt?.reverted) fail(`Koinos refused it: ${(receipt.logs ?? []).join('; ') || 'reverted'}`);
  const transactionId = tx.transaction.id;
  onStep('Sent. Waiting for the next block…');
  try {
    await tx.wait('byBlock', waitMs);
  } catch {
    // It was sent: it may still land. Pressing again only gets "already claimed" or a refused copy (never paid twice).
    return { already: false, transactionId, pending: true, rcUsed: receipt?.rc_used ?? null, receipt };
  }
  return { already: false, transactionId, rcUsed: receipt?.rc_used ?? null, receipt };
}

/** "123.45" from satoshi, for the book's real balance line. */
export function coins(satoshi) {
  const v = BigInt(satoshi);
  const whole = v / 10n ** BigInt(DECIMALS);
  const part = (v % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return part ? `${whole}.${part}` : `${whole}`;
}
