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
    assert.deepEqual(w.asked.at(-1), { from: A, data: '0x6000', value: '0x0', chainId: '0xaa36a7' }); // a create: no `to`
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { ...made, to: B, contractAddress: null } }, async () => {
    await assert.rejects(deployEvmHtlc({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, bytecode: '0x6000', sleep: async () => {} }), /did not create a contract/);
  });
});
