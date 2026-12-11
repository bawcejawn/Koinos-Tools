// Big moves of a token, from the command line (read only):
//   npm run big-holder-moves -- <token address> [--min 1] [--entries 2000] [--network mainnet|local]
// --min is the smallest move in percent of all the coins (default 0.5). Prints newest first.

import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createReader, formatUnits } from '../../kit/src/chain-read.js';
import { KIND_WORDS, addTimes, bigMoves, kindOf, newState, poolsOf, readMoves, readToken, shareOf } from './big-holder-moves.js';

export async function run({ token, min = 0.5, entries = 2000, network = 'mainnet', log = console.log, reader = createReader({ network }), koindxPairs = null } = {}) {
  if (!(min > 0 && min <= 100)) throw new Error('--min is a percent between 0 and 100');
  if (!(Number.isInteger(entries) && entries > 0 && entries <= 100_000)) throw new Error('--entries must be 1 to 100000');
  const info = await readToken(reader, token);
  const state = await readMoves(reader, newState(token), { step: entries });
  const big = bigMoves(state.moves, info.supply, min / 100);
  await addTimes(reader, big);
  const pools = poolsOf(token, koindxPairs);
  log(`${info.symbol ?? token}: ${big.length} moves of ${min}% or more in the last ${state.read} history entries.`);
  for (const m of big) {
    const when = m.time ? new Date(m.time).toISOString().slice(0, 16).replace('T', ' ') : '?';
    log(`${when}  ${KIND_WORDS[kindOf(m, pools)].padEnd(34)} ${formatUnits(m.value, info.decimals)} (${(shareOf(m.value, info.supply) * 100).toFixed(2)}%)  ${m.from ?? '-'} -> ${m.to ?? '-'}  ${m.tx ?? ''}`);
  }
  return big;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { min: { type: 'string', default: '0.5' }, entries: { type: 'string', default: '2000' }, network: { type: 'string', default: 'mainnet' } } });
  const { readFileSync } = await import('node:fs');
  let pairs = null;
  try {
    pairs = JSON.parse(readFileSync(new URL('../../../site/known-contracts/koindx-pairs.json', import.meta.url), 'utf8'));
  } catch { /* AFP only */ }
  run({ token: positionals[0], min: Number(values.min), entries: Number(values.entries), network: values.network, koindxPairs: values.network === 'mainnet' ? pairs : null })
    .catch((e) => {
      console.error(`Could not read the moves: ${e.message}`);
      process.exit(1);
    });
}
