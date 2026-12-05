// A small made-up scan and repo knowledge, for the chain memory tests and the page test.
import { MAINNET_CHAIN_ID } from '../../src/build.js';

export const A = '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ';
export const B = '1HpqHhCQPqeJf15MwAGF6RmhJ9aet8Hd5k';
export const C = '12wVw9WSJhEUueBGLCRDBgLkNzmrRwrB36';
export const D = '15twURbNdh6S7GVXhqVs6MoZAhCfDSdoyd';
export const T = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';
export const V = 'c665d3ec2d9a30de4237e302a4fd7a60ca73b9ef20055c394a63b3fa466d2cbe';
export const X = '1'.repeat(64);
const up = (height, codeSha256, overrides = []) => ({ height, tx: `0x${height}`, codeSha256, abi: false, overrides });

export function sample() {
  return {
    standard: 'koinos-contract-index/1', chainId: MAINNET_CHAIN_ID, scannedTo: 3_000_000, headId: '0x1', generatedAt: '2026-12-05T10:00:00.000Z',
    contracts: [
      { address: A, firstUpload: { height: 100, tx: '0x100' }, uploads: 2, codeSha256: T, token: { symbol: 'AAA', name: '=HYPERLINK("x")', decimals: 8 }, history: [up(100, X), up(2_500_000, T, ['upload_contract'])] },
      { address: C, firstUpload: { height: 200, tx: '0x200' }, uploads: 1, codeSha256: T, token: { symbol: 'PAIR', name: 'PAIR', decimals: 8 }, history: [up(200, T)] },
      { address: B, firstUpload: { height: 1_200_000, tx: '0x1200000' }, uploads: 1, codeSha256: V, token: null, history: [up(1_200_000, V)] },
      { address: D, firstUpload: { height: 300, tx: '0x300' }, uploads: 1, codeSha256: X, token: { symbol: 'ETH', name: 'Ether', decimals: 8 } },
    ],
  };
}

export const knowledge = {
  tokenList: {
    codeTemplates: [{ codeSha256: T, name: 'KoinCity token template' }],
    tokens: [{ address: C, symbol: 'PAIR', name: 'PAIR', tier: 'known-code' }],
    lookalikes: [{ chain: 'koinos', address: D, symbol: 'ETH', looksLike: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', reason: 'copy' }],
  },
  records: [{ codeSha256: V, name: 'A Few Pools roadmap votes contract' }],
};

