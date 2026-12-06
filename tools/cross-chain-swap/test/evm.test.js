// The EVM side: keccak, selectors, addresses, the transactions built, reads only, and the wallet checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keccak_256 as nobleKeccak } from '@noble/hashes/sha3';
import { keccak256 } from '../src/keccak.js';
import { CHAINS } from '../src/chains.js';
import {
  NATIVE, SEL, buildEvmApprove, buildEvmClaim, buildEvmLock, buildEvmRefund, checkEvmAddress, checkEvmChain,
  lockIdFromReceipt, LOCKED_TOPIC, rpc, sendEvmTx, toChecksum,
} from '../src/evm.js';

const hex = (b) => Buffer.from(b).toString('hex');
const SEPOLIA = CHAINS['evm-11155111'];
const A = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // EIP-55 example address
const B = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const HTLC = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB';
const H = 'aa'.repeat(32);

test('keccak256 matches @noble/hashes for many lengths (around the 136-byte block size too)', () => {
  for (const n of [0, 1, 31, 32, 55, 135, 136, 137, 271, 272, 273, 1000]) {
    const data = Uint8Array.from({ length: n }, (_, i) => (i * 7 + n) & 255);
    assert.equal(hex(keccak256(data)), hex(nobleKeccak(data)), `length ${n}`);
  }
  assert.equal(hex(keccak256('')), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
});

test('function selectors match what solc printed for HtlcSwap.sol', () => {
  assert.equal(SEL.lock, '0x34e1fd00');
  assert.equal(SEL.claim, '0x31d14457');
  assert.equal(SEL.refund, '0x278ecde1');
  assert.equal(SEL.getLock, '0xd68f4dd1');
  assert.equal(SEL.lockCount, '0x9b10b6f5');
  assert.equal(SEL.template, '0x8bfd9174');
  assert.equal(SEL.approve, '0x095ea7b3');
  assert.equal(SEL.balanceOf, '0x70a08231');
  assert.equal(LOCKED_TOPIC.length, 66);
});

test('addresses: checksum form, typos caught, zero address refused', () => {
  for (const a of [A, B, HTLC]) {
    assert.equal(toChecksum(a.toLowerCase()), a);
    assert.equal(checkEvmAddress(a.toLowerCase()), a);
  }
  assert.throws(() => checkEvmAddress(A.replace('aAeb', 'aaEb')), /typo/);
  assert.throws(() => checkEvmAddress('0x123'), /40 characters/);
  assert.throws(() => checkEvmAddress('1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS'), /0x/);
  assert.throws(() => checkEvmAddress(NATIVE), /zero address/);
});

test('lock, approve, claim and refund calls are encoded word by word', () => {
  const coin = buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 10n ** 18n, hashlock: H, deadlineMs: 1_700_000_000_999 });
  assert.equal(coin.to, HTLC);
  assert.equal(coin.value, '0xde0b6b3a7640000');
  const w = coin.data.slice(10).match(/.{64}/g);
  assert.equal(coin.data.slice(0, 10), SEL.lock);
  assert.equal(w.length, 5);
  assert.equal(w[0], B.slice(2).toLowerCase().padStart(64, '0'));
  assert.equal(BigInt(`0x${w[1]}`), 0n);
  assert.equal(BigInt(`0x${w[2]}`), 10n ** 18n);
  assert.equal(w[3], H);
  assert.equal(BigInt(`0x${w[4]}`), 1_700_000_000n); // seconds, rounded down
  const token = buildEvmLock(HTLC, { receiver: B, token: A, amount: 5, hashlock: `0x${H}`, deadlineMs: 2_000_000_000_000 });
  assert.equal(token.value, '0x0'); // token locks never send coins along
  assert.throws(() => buildEvmLock(HTLC, { receiver: B, token: A, amount: -1, hashlock: H, deadlineMs: 1 }), /range/);
  assert.throws(() => buildEvmLock(HTLC, { receiver: B, token: A, amount: 1, hashlock: 'ab', deadlineMs: 1 }), /64 hex/);
  assert.equal(buildEvmApprove(A, HTLC, 7).data, `${SEL.approve}${HTLC.slice(2).toLowerCase().padStart(64, '0')}${'7'.padStart(64, '0')}`);
  assert.equal(buildEvmClaim(HTLC, 3, H).data, `${SEL.claim}${'3'.padStart(64, '0')}${H}`);
  assert.equal(buildEvmRefund(HTLC, 3).data, `${SEL.refund}${'3'.padStart(64, '0')}`);
});

test('the lock number comes only from this contract\'s Locked event', () => {
  const log = (address, t0, id) => ({ address, topics: [t0, `0x${id.toString(16).padStart(64, '0')}`] });
  assert.equal(lockIdFromReceipt({ logs: [log(A, LOCKED_TOPIC, 9n), log(HTLC.toLowerCase(), LOCKED_TOPIC, 4n)] }, HTLC), 4n);
  assert.throws(() => lockIdFromReceipt({ logs: [log(A, LOCKED_TOPIC, 9n)] }, HTLC), /no Locked event/);
});

function fakeNode(answers) {
  const calls = [];
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.method);
    const result = typeof answers[body.method] === 'function' ? answers[body.method](body.params) : answers[body.method];
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  return { calls, fetchFn };
}

test('rpc refuses anything that is not a read, before touching the network', async () => {
  const { calls, fetchFn } = fakeNode({});
  for (const m of ['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_sign', 'personal_sign', 'eth_accounts']) {
    await assert.rejects(rpc('http://x', m, [], { fetchFn }), /not a read method/);
  }
  assert.deepEqual(calls, []);
});

test('a mainnet node, or a node on another chain, is refused', async () => {
  await assert.rejects(checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: '0x1' })), /MAINNET/);
  await assert.rejects(checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: '0x38' })), /MAINNET/);
  await assert.rejects(checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: '0x61' })), /not Ethereum Sepolia/);
  assert.equal(await checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: '0xaa36a7' })), 11155111);
});

async function withNode(answers, fn) {
  const saved = globalThis.fetch;
  const node = fakeNode(answers);
  globalThis.fetch = node.fetchFn;
  try {
    return await fn(node);
  } finally {
    globalThis.fetch = saved;
  }
}

function fakeWallet({ chainId = '0xaa36a7', accounts = [A.toLowerCase()], switchTo = null, hash = `0x${'11'.repeat(32)}` } = {}) {
  const asked = [];
  let chain = chainId;
  return {
    asked,
    request: async ({ method, params }) => {
      asked.push(method);
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { chain = switchTo ?? chain; return null; }
      if (method === 'eth_accounts') return accounts;
      if (method === 'eth_sendTransaction') { asked.push(params[0]); return hash; }
      throw new Error(`unexpected ${method}`);
    },
  };
}

const tx = buildEvmRefund(HTLC, 1);
const okReceipt = { status: '0x1', to: HTLC.toLowerCase(), logs: [] };

test('the wallet sends only after the node and the wallet are both on the chain picked, from the connected account', async () => {
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: okReceipt }, async () => {
    const w = fakeWallet();
    const r = await sendEvmTx({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, tx, sleep: async () => {} });
    assert.equal(r.receipt, okReceipt);
    assert.deepEqual(w.asked.at(-1), { from: A, to: HTLC, data: tx.data, value: '0x0', chainId: '0xaa36a7' }); // a wallet on another chain refuses to sign

    const wrong = fakeWallet({ chainId: '0x1', switchTo: '0x1' });
    await assert.rejects(sendEvmTx({ wallet: wrong, url: 'http://x', chain: SEPOLIA, from: A, tx }), /not on Ethereum Sepolia/);
    assert.ok(!wrong.asked.includes('eth_sendTransaction'));

    const switched = fakeWallet({ chainId: '0x1', switchTo: '0xaa36a7' });
    await sendEvmTx({ wallet: switched, url: 'http://x', chain: SEPOLIA, from: A, tx, sleep: async () => {} });
    assert.ok(switched.asked.includes('wallet_switchEthereumChain'));

    const other = fakeWallet({ accounts: [B] });
    await assert.rejects(sendEvmTx({ wallet: other, url: 'http://x', chain: SEPOLIA, from: A, tx }), /account changed/);
    assert.ok(!other.asked.includes('eth_sendTransaction'));
  });
  await withNode({ eth_chainId: '0x1' }, async () => {
    const w = fakeWallet({ chainId: '0x1' });
    await assert.rejects(sendEvmTx({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, tx }), /MAINNET/);
    assert.deepEqual(w.asked, []);
  });
});

test('a failed or redirected transaction is reported, never shown as done', async () => {
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { status: '0x0', to: HTLC } }, async () => {
    await assert.rejects(sendEvmTx({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, tx, sleep: async () => {} }), /failed on the chain/);
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { status: '0x1', to: B } }, async () => {
    await assert.rejects(sendEvmTx({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, tx, sleep: async () => {} }), /another address/);
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: null }, async () => {
    await assert.rejects(sendEvmTx({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, tx, waitMs: -1, sleep: async () => {} }), /not confirmed in time/);
  });
  await withNode({ eth_chainId: '0xaa36a7' }, async () => {
    await assert.rejects(sendEvmTx({ wallet: fakeWallet({ hash: 'nope' }), url: 'http://x', chain: SEPOLIA, from: A, tx }), /did not send/);
  });
});

test('deploy: refused on a mainnet before the wallet is asked; a contract with other code is reported', async () => {
  const { deployEvmHtlc } = await import('../src/evm.js');
  await withNode({ eth_chainId: '0x1' }, async () => {
    const w = fakeWallet({ chainId: '0x1' });
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, bytecode: '0x6000' }), /MAINNET/);
    assert.deepEqual(w.asked, []);
  });
  await assert.rejects(deployEvmHtlc({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, bytecode: '' }), /did not load/);
  const made = { status: '0x1', to: null, contractAddress: HTLC.toLowerCase(), logs: [] };
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: made, eth_getCode: '0x6001' }, async () => {
    const w = fakeWallet();
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, bytecode: '0x6000', sleep: async () => {} }), /not a swap contract published by Koinos Tools/);
    assert.deepEqual(w.asked.at(-1), { from: A, data: `0x6000${(await import('../src/evm.js')).encodeFeeConfig({})}`, value: '0x0', chainId: '0xaa36a7' }); // a create: no `to`
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { ...made, to: B, contractAddress: null } }, async () => {
    await assert.rejects(deployEvmHtlc({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, bytecode: '0x6000', sleep: async () => {} }), /did not create a contract/);
  });
});

// ---------- version 2 of the contract, mainnet chains, and the payment checks (fix 3) ----------

const ETHEREUM = CHAINS['evm-1'];
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const lockWords = (payout) => `0x${[
  word(`0x${A.slice(2)}`), word(`0x${B.slice(2)}`), word(0), word(5), H, word(1_900_000_000), word(1_800_000_000), word(1_800_000_100), word(2), '01'.repeat(32), word(payout), word(7),
].join('')}`;

test('v2: payOut is encoded, and a lock reads back with its payout (paid, or waiting for a frozen or paused token)', async () => {
  const { SEL: S, buildEvmPayOut, readEvmLock } = await import('../src/evm.js');
  assert.equal(S.payOut, '0xda333ca6');
  assert.equal(buildEvmPayOut(HTLC, 9).data, `0xda333ca6${'9'.padStart(64, '0')}`);
  assert.equal(buildEvmPayOut(HTLC, 9).value, '0x0');
  for (const [p, want] of [[1, 1], [2, 2]]) {
    const l = await readEvmLock('http://x', HTLC, 1, fakeNode({ eth_call: lockWords(p) }));
    assert.equal(l.payout, want);
    assert.equal(l.state, 2);
    assert.equal(l.secret, '01'.repeat(32));
    assert.equal(l.deadline, 1_900_000_000_000);
    assert.equal(l.fee, 7n, 'version 3: the fee fixed when locked');
  }
  // older layouts (version 2: 11 words) are refused: the page only works with version 3 contracts
  await assert.rejects(readEvmLock('http://x', HTLC, 1, fakeNode({ eth_call: lockWords(1).slice(0, -64) })), /No lock/);
});

test('v2 only: the pages accept the version 2 code and nothing else', async () => {
  const { RUNTIME_CODE: R } = await import('../src/evm.js');
  assert.deepEqual(Object.values(R), ['koinos-tools-htlc/3']);
});

test('mainnet chains: the node must be that mainnet; a test network picked never talks to a mainnet node', async () => {
  assert.equal(await checkEvmChain('http://x', ETHEREUM, fakeNode({ eth_chainId: '0x1' })), 1);
  await assert.rejects(checkEvmChain('http://x', ETHEREUM, fakeNode({ eth_chainId: '0xaa36a7' })), /not Ethereum \(1\)/);
  await assert.rejects(checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: '0x1' })), /MAINNET/);
  await assert.rejects(checkEvmChain('http://x', { ...SEPOLIA, network: undefined }, fakeNode({ eth_chainId: '0xaa36a7' })), /Unknown network/);
});

test('mainnet switch: a NEW lock on a mainnet is refused before the wallet opens; claim, refund and payOut still go', async () => {
  const { buildEvmPayOut } = await import('../src/evm.js');
  await withNode({ eth_chainId: '0x1', eth_getTransactionReceipt: okReceipt }, async () => {
    const w = fakeWallet({ chainId: '0x1' });
    await assert.rejects(sendEvmTx({ wallet: w, url: 'http://x', chain: ETHEREUM, from: A, tx: buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 1n, hashlock: H, deadlineMs: 2e12 }) }), /switched off/);
    await assert.rejects(sendEvmTx({ wallet: w, url: 'http://x', chain: ETHEREUM, from: A, tx: buildEvmApprove(A, HTLC, 1) }), /switched off/);
    assert.deepEqual(w.asked, []);
    for (const t of [buildEvmClaim(HTLC, 1, H), buildEvmRefund(HTLC, 1), buildEvmPayOut(HTLC, 1)]) {
      const ok = fakeWallet({ chainId: '0x1' });
      await sendEvmTx({ wallet: ok, url: 'http://x', chain: ETHEREUM, from: A, tx: t, sleep: async () => {} });
      assert.equal(ok.asked.at(-1).data, t.data);
    }
  });
});

test('fix 3: canReceive asks the token (eth_call, as the swap contract) whether it would pay this address now', async () => {
  const { canReceive } = await import('../src/evm.js');
  const seen = [];
  const node = (fail) => async (_url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.params[0]);
    return { ok: true, json: async () => (fail ? { jsonrpc: '2.0', id: 1, error: { message: 'execution reverted: Blacklistable: account is blacklisted' } } : { jsonrpc: '2.0', id: 1, result: `0x${word(1)}` }) };
  };
  const ok = await canReceive('http://x', { contract: HTLC, token: A, to: B, amount: 5n }, { fetchFn: node(false) });
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(seen.at(-1), { from: HTLC, to: A, data: `${SEL.transfer}${word(`0x${B.slice(2)}`)}${word(5)}` });
  const frozen = await canReceive('http://x', { contract: HTLC, token: A, to: B, amount: 5n }, { fetchFn: node(true) });
  assert.equal(frozen.ok, false);
  assert.match(frozen.reason, /would not pay .* right now.*frozen.*paused/);
  assert.match(frozen.reason, /blacklisted/);
  // a token that answers false is a refusal too
  const no = await canReceive('http://x', { contract: HTLC, token: A, to: B, amount: 5n }, fakeNode({ eth_call: `0x${word(0)}` }));
  assert.equal(no.ok, false);
  // the chain's own coin: a call that sends the coins from the swap contract to the address
  await canReceive('http://x', { contract: HTLC, token: NATIVE, to: B, amount: 7n }, { fetchFn: node(false) });
  assert.deepEqual(seen.at(-1), { from: HTLC, to: B, value: '0x7', data: '0x' });
});

test('v3 fees: the constructor arguments are the fee address and the caps, ABI-encoded and checked', async () => {
  const { encodeFeeConfig } = await import('../src/evm.js');
  const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const w = (hex) => hex.match(/.{64}/g);
  // no fee: address(0) and two empty lists
  assert.deepEqual(w(encodeFeeConfig({})), [word(0), word(0x60), word(0x80), word(0), word(0)]);
  const enc = w(encodeFeeConfig({ to: B, caps: [[NATIVE, 5n * 10n ** 15n], [USDC, 15_000_000n]] }));
  assert.deepEqual(enc, [word(`0x${B.slice(2)}`), word(0x60), word(0xc0), word(2), word(0), word(BigInt(USDC)), word(2), word(5n * 10n ** 15n), word(15_000_000n)]);
  assert.throws(() => encodeFeeConfig({ to: 'nope' }), /fee address/);
  assert.throws(() => encodeFeeConfig({ to: B, caps: [[USDC, 0n]] }), /more than 0/);
  assert.throws(() => encodeFeeConfig({ to: B, caps: [[USDC, 1n], [USDC.toLowerCase(), 2n]] }), /one fee cap/);
  assert.throws(() => encodeFeeConfig({ to: B, caps: Array.from({ length: 21 }, (_, i) => [`0x${String(i + 1).padStart(40, '0')}`, 1n]) }), /At most 20/);
});
