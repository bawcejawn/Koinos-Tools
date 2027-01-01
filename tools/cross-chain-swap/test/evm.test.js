// The EVM side: keccak, selectors, addresses, the transactions built, reads only, and the wallet checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { keccak_256 as nobleKeccak } from '@noble/hashes/sha3';
import { keccak256 } from '../src/keccak.js';
import { CHAINS } from '../src/chains.js';
import {
  NATIVE, SEL, buildEvmApprove, buildEvmClaim, buildEvmLock, buildEvmRefund, buildEvmRefundTo, checkEvmAddress, checkEvmChain,
  lockIdFromReceipt, LOCKED_TOPIC, rpc, selector, sendEvmTx, toChecksum,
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
  assert.equal(buildEvmApprove(A, HTLC, 7n).data, `${SEL.approve}${HTLC.slice(2).toLowerCase().padStart(64, '0')}${'7'.padStart(64, '0')}`);
  assert.equal(buildEvmClaim(HTLC, 3, H).data, `${SEL.claim}${'3'.padStart(64, '0')}${H}`);
  assert.equal(buildEvmRefund(HTLC, 3).data, `${SEL.refund}${'3'.padStart(64, '0')}`);
  // AB-115: the sender's refund to another wallet of theirs; never to nobody or to the swap contract itself
  const OTHER = '0x00000000000000000000000000000000000000ab';
  assert.equal(SEL.refundTo, selector('refundTo(uint256,address)'));
  assert.equal(buildEvmRefundTo(HTLC, 3, OTHER).data, `${SEL.refundTo}${'3'.padStart(64, '0')}${OTHER.slice(2).padStart(64, '0')}`);
  for (const bad of ['', 'nope', `0x${'0'.repeat(40)}`, HTLC, HTLC.toUpperCase().replace('0X', '0x')]) assert.throws(() => buildEvmRefundTo(HTLC, 3, bad), /Nothing was sent/);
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
    await assert.rejects(sendEvmTx({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, tx, sleep: async () => {} }), (e) => e.revertedInBlock === true && /failed on the chain/.test(e.message));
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

test('deploy: refused on a mainnet before the wallet is asked; a contract with other code is reported', async (t) => {
  const { deployEvmHtlc } = await import('../src/evm.js');
  await assert.rejects(deployEvmHtlc({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, bytecode: '' }), /did not load/);
  // AB-151: creation code that is not the published build is refused before the wallet is asked, on every chain
  for (const chain of [SEPOLIA, CHAINS['evm-8453']]) {
    const w = fakeWallet({ chainId: `0x${chain.chainId.toString(16)}` });
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain, from: A, bytecode: '0x6000', network: chain.network }), /not the swap contract build published/);
    assert.deepEqual(w.asked, []);
  }
  const build = new URL('../evm/build/HtlcSwap.json', import.meta.url);
  if (!existsSync(build)) { t.skip('build the EVM contract first (npm run build:htlc-evm)'); return; }
  const { bytecode } = JSON.parse(readFileSync(build, 'utf8'));
  // AB-151: a mainnet chain (not on the test list) only as the mainnet step, even with the published build
  for (const chain of [CHAINS['evm-8453'], { ...SEPOLIA, chainId: 8453 }, { ...SEPOLIA, chainId: 999999 }]) {
    const w = fakeWallet({ chainId: `0x${chain.chainId.toString(16)}` });
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain, from: A, bytecode }), /This is a mainnet/);
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain, from: A, bytecode, network: 'test' }), /This is a mainnet/);
    assert.deepEqual(w.asked, []);
  }
  await withNode({ eth_chainId: '0x1' }, async () => {
    const w = fakeWallet({ chainId: '0x1' });
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, bytecode }), /MAINNET/);
    assert.deepEqual(w.asked, []);
  });
  const made = { status: '0x1', to: null, contractAddress: HTLC.toLowerCase(), logs: [] };
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: made, eth_getCode: '0x6001' }, async () => {
    const w = fakeWallet();
    await assert.rejects(deployEvmHtlc({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, bytecode, sleep: async () => {} }), /not a swap contract published by Koinos Tools/);
    assert.deepEqual(w.asked.at(-1), { from: A, data: bytecode, value: '0x0', chainId: '0xaa36a7' }); // a create: no `to`
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { ...made, to: B, contractAddress: null } }, async () => {
    await assert.rejects(deployEvmHtlc({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, bytecode, sleep: async () => {} }), /did not create a contract/);
  });
});

// ---------- version 2 of the contract, mainnet chains, and the payment checks (fix 3) ----------

const ETHEREUM = CHAINS['evm-1'];
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const lockWords = (payout) => `0x${[
  word(`0x${A.slice(2)}`), word(`0x${B.slice(2)}`), word(0), word(5), H, word(1_900_000_000), word(1_800_000_000), word(1_800_000_100), word(2), '01'.repeat(32), word(payout),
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
  }
  // the version 1 layout (10 words) is refused: the page only works with version 2 contracts
  await assert.rejects(readEvmLock('http://x', HTLC, 1, fakeNode({ eth_call: lockWords(1).slice(0, -64) })), /No lock/);
});

test('the pages accept the version 2 code and A Few Pools\' fee version, and nothing else', async () => {
  const { RUNTIME_CODE: R } = await import('../src/evm.js');
  const { readFileSync } = await import('node:fs');
  assert.deepEqual(Object.values(R), ['koinos-tools-htlc/4', 'afp-htlc-fee/3']);
  assert.equal(R[readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim()], 'afp-htlc-fee/3', 'the fee build in the repo');
});

test('fee version: lock carries the fee (at most 0.15%), claims get more gas, locks read 13 words, both Locked events count', async () => {
  const { SEL: S, LOCKED_FEE_TOPIC, CLAIM_GAS, CLAIM_GAS_FEE, buildEvmPayOutFee, maxEvmFee, readEvmLock: read } = await import('../src/evm.js');
  const { selector: sel } = await import('../src/evm.js');
  assert.equal(S.lockFee, sel('lock(address,address,uint256,bytes32,uint64,uint256)'));
  assert.equal(maxEvmFee(10000n), 15n);
  assert.equal(maxEvmFee(666n), 0n);
  const t = buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 10000n, hashlock: H, deadlineMs: 1_900_000_000_000, fee: 15n });
  assert.ok(t.data.startsWith(S.lockFee));
  assert.ok(t.data.endsWith(word(15)));
  assert.equal(t.data.length, 2 + 8 + 64 * 6);
  assert.equal(t.value, `0x${(10000).toString(16)}`, 'the coin sent is the whole amount: the fee is part of it');
  assert.throws(() => buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 10000n, hashlock: H, deadlineMs: 1_900_000_000_000, fee: 16n }), /at most 0\.15%/);
  assert.ok(buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 1n, hashlock: H, deadlineMs: 1_900_000_000_000 }).data.startsWith(S.lock), 'no fee given: the no-fee contract\'s lock');
  assert.equal(buildEvmClaim(HTLC, 1, H, ETHEREUM, { fee: true }).gas, CLAIM_GAS_FEE);
  assert.equal(buildEvmClaim(HTLC, 1, H, ETHEREUM).gas, CLAIM_GAS);
  assert.equal(BigInt(CLAIM_GAS_FEE), 1_300_000n);
  assert.equal(buildEvmPayOutFee(HTLC, 3).data, `${sel('payOutFee(uint256)')}${word(3)}`);
  const feeWords = `${lockWords(1)}${word(7)}${word(2)}`;
  const l = await read('http://x', HTLC, 1, fakeNode({ eth_call: feeWords }));
  assert.deepEqual([l.fee, l.feePayout, l.payout], [7n, 2, 1]);
  const v2 = await read('http://x', HTLC, 1, fakeNode({ eth_call: lockWords(1) }));
  assert.deepEqual([v2.fee, v2.feePayout], [0n, 0]);
  const log = { address: HTLC, topics: [LOCKED_FEE_TOPIC, `0x${word(5)}`] };
  assert.equal(lockIdFromReceipt({ logs: [log] }, HTLC), 5n);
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
    await assert.rejects(sendEvmTx({ wallet: w, url: 'http://x', chain: ETHEREUM, from: A, tx: buildEvmApprove(A, HTLC, 1n) }), /switched off/);
    assert.deepEqual(w.asked, []);
    for (const t of [buildEvmClaim(HTLC, 1, H), buildEvmRefund(HTLC, 1), buildEvmPayOut(HTLC, 1)]) {
      const ok = fakeWallet({ chainId: '0x1' });
      await sendEvmTx({ wallet: ok, url: 'http://x', chain: ETHEREUM, from: A, tx: t, sleep: async () => {} });
      assert.equal(ok.asked.at(-1).data, t.data);
    }
  });
});

test('sendWalletTx: a fee lock is gated like a plain lock (whoever sends it); an approval is not; a contract creation is checked', async () => {
  const { sendWalletTx } = await import('../src/evm.js');
  await withNode({ eth_chainId: '0x1', eth_getTransactionReceipt: okReceipt }, async () => {
    const w = fakeWallet({ chainId: '0x1' });
    const lockFee = buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 10000n, hashlock: H, deadlineMs: 2e12, fee: 15n });
    for (const send of [sendEvmTx, sendWalletTx]) {
      await assert.rejects(send({ wallet: w, url: 'http://x', chain: ETHEREUM, from: A, tx: lockFee }), /switched off/);
      await assert.rejects(send({ wallet: w, url: 'http://x', chain: ETHEREUM, from: A, tx: buildEvmLock(HTLC, { receiver: B, token: NATIVE, amount: 1n, hashlock: H, deadlineMs: 2e12 }) }), /switched off/);
    }
    assert.deepEqual(w.asked, []);
    const ok = fakeWallet({ chainId: '0x1' });
    const approve = buildEvmApprove(A, HTLC, 1n);
    await sendWalletTx({ wallet: ok, url: 'http://x', chain: ETHEREUM, from: A, tx: { ...approve, to: HTLC }, sleep: async () => {} });
    assert.equal(ok.asked.at(-1).data, approve.data, 'another tool\'s approval goes (it keeps its own switch)');
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { status: '0x1', to: null, contractAddress: HTLC } }, async () => {
    const w = fakeWallet();
    const r = await sendWalletTx({ wallet: w, url: 'http://x', chain: SEPOLIA, from: A, tx: { data: '0x6080', value: '0x0' }, sleep: async () => {} });
    assert.equal(r.receipt.contractAddress, HTLC);
    assert.equal('to' in w.asked.at(-1), false, 'a creation has no to');
  });
  await withNode({ eth_chainId: '0xaa36a7', eth_getTransactionReceipt: { status: '0x1', to: B } }, async () => {
    await assert.rejects(sendWalletTx({ wallet: fakeWallet(), url: 'http://x', chain: SEPOLIA, from: A, tx: { data: '0x6080', value: '0x0' }, sleep: async () => {} }), /did not create a contract/);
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

test('AB-110: token reads refuse odd decimals, strip markup from symbols; approvals are never unlimited', async () => {
  const { readEvmToken, buildEvmApprove, MAX_APPROVE, SEL: S } = await import('../src/evm.js');
  const { EVM } = await import('../src/chains.js');
  const LOCAL = EVM['evm-31337'];
  const TOKEN = '0x5555555555555555555555555555555555555555';
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const abiString = (s) => { const h = Buffer.from(s).toString('hex'); return `0x${word(32)}${word(h.length / 2)}${h.padEnd(Math.ceil(h.length / 64) * 64 || 64, '0')}`; };
  const tokenNode = ({ decimals, symbol }) => async (_u, init) => {
    const { method, params } = JSON.parse(init.body);
    const result = method === 'eth_getCode' ? '0x6000' : params[0].data === S.decimals ? decimals : params[0].data === S.symbol ? symbol : '0x';
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  for (const decimals of ['-1', -1, '', '0x', '12', `0x${word(37)}`, `0x${'f'.repeat(64)}`, `0x${word(6)}${word(6)}`]) {
    await assert.rejects(readEvmToken('http://n', LOCAL, TOKEN, { fetchFn: tokenNode({ decimals, symbol: abiString('X') }) }), /strange decimals/, JSON.stringify(decimals));
  }
  const t = await readEvmToken('http://n', LOCAL, TOKEN, { fetchFn: tokenNode({ decimals: `0x${word(6)}`, symbol: abiString('<b x="1">\'&') }) });
  assert.equal(t.decimals, 6);
  assert.ok(!/[<>"'&]/.test(t.symbol), t.symbol);
  for (const amount of [2n ** 256n - 1n, MAX_APPROVE + 1n, -1n, '100', 1.5, 100]) {
    assert.throws(() => buildEvmApprove(TOKEN, TOKEN, amount), /never unlimited/, String(amount));
  }
  assert.equal(buildEvmApprove(TOKEN, TOKEN, MAX_APPROVE).data.slice(-64), MAX_APPROVE.toString(16).padStart(64, '0'));
  assert.equal(buildEvmApprove(TOKEN, TOKEN, 0n).data.slice(-64), '0'.repeat(64), 'clearing an old allowance (USDT) is allowed');
});

test('AB-116: with a test network picked, a chain this page does not know as a test network is treated as a mainnet', async () => {
  for (const id of ['0x13e31', '0xa4ec', '0x1388']) await assert.rejects(checkEvmChain('http://x', SEPOLIA, fakeNode({ eth_chainId: id })), /MAINNET/, id);
});

test('AB-133: a refund wallet in mixed case whose capitals do not match its checksum is refused', async () => {
  const { toChecksum } = await import('../src/evm.js');
  const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // the EIP-55 example
  assert.equal(toChecksum(good), good);
  const bad = '0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // one capital wrong
  assert.ok(buildEvmRefundTo(HTLC, 3, good));
  assert.throws(() => buildEvmRefundTo(HTLC, 3, bad), /typo|checksum/);
});

test('AB-117: an EVM token\'s symbol is cut like a Koinos one: 12 safe characters, no spaces or brackets', async () => {
  const { readEvmToken, safeSymbol, SEL: S } = await import('../src/evm.js');
  const escrow = await import('../../escrow/src/escrow.js');
  const { EVM } = await import('../src/chains.js');
  const LOCAL = EVM['evm-31337'];
  const TOKEN = '0x5555555555555555555555555555555555555555';
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const abiString = (s) => { const h = Buffer.from(s).toString('hex'); return `0x${word(32)}${word(h.length / 2)}${h.padEnd(Math.ceil(h.length / 64) * 64 || 64, '0')}`; };
  const read = (symbol) => readEvmToken('http://n', LOCAL, TOKEN, { fetchFn: async (_u, init) => {
    const { method, params } = JSON.parse(init.body);
    const result = method === 'eth_getCode' ? '0x6000' : params[0].data === S.decimals ? `0x${word(6)}` : params[0].data === S.symbol ? symbol : '0x';
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  } });
  const cases = {
    'USDC (verified)': 'USDCverified', 'USDC': 'USDC', 'wETH.e_v-2': 'wETH.e_v-2', 'US\u200bDC': 'USDC', '\u202eCDSU': 'CDSU',
    'U\u0405DC': 'UDC', ' ': '?', '': '?', ['A'.repeat(5000)]: 'A'.repeat(12), '<b>USDC</b>': 'bUSDCb',
  };
  for (const [input, want] of Object.entries(cases)) {
    assert.equal((await read(abiString(input))).symbol, want, JSON.stringify(input));
    assert.equal(safeSymbol(input), escrow.safeSymbol(input), 'same rule as the Koinos escrow');
  }
  assert.equal((await read('0x')).symbol, '?', 'a token with no symbol');
});
