// Prints what burning KOIN and producing blocks earns on Koinos mainnet right now, from live chain
// numbers, and checks the math against what the newest blocks really paid. READ ONLY: no key,
// nothing is signed or sent.
//   npm run burn-rewards                       network numbers
//   npm run burn-rewards -- --vhp 10000        also what 10,000 VHP earns
//   npm run burn-rewards -- --check            exit 1 when real blocks don't match the math
//   npm run burn-rewards -- --node http://127.0.0.1:8080   your own node
import { fileURLToPath } from 'node:url';
import { formatAmount, formatWait, parseAmount } from '../../mana-calculator/src/mana.js';
import { DEFAULT_NODES, MAINNET_CHAIN_ID, readNetwork } from './chain.js';
import { checkBlocks, compoundedPpm, estimate, formatPpm, fundFromBlocks, networkNumbers } from './rewards.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export function parseArgs(argv) {
  const out = { nodes: DEFAULT_NODES, vhp: 0n, check: false, blocks: 600 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--node') out.nodes = [String(argv[++i] ?? '')];
    else if (a === '--vhp') out.vhp = parseAmount(argv[++i]);
    else if (a === '--blocks') out.blocks = Number(argv[++i]);
    else throw new Error(`unknown option ${a}`);
  }
  if (!out.nodes[0] || !/^https?:\/\//.test(out.nodes[0])) throw new Error('--node needs a URL like http://127.0.0.1:8080');
  if (!Number.isInteger(out.blocks) || out.blocks < 10 || out.blocks > 5000) throw new Error('--blocks must be 10 to 5000');
  return out;
}

const amt = (v, unit = 'KOIN') => `${formatAmount(v, { digits: 2 })}${unit ? ` ${unit}` : ''}`;

// The lines to print, and whether the check passed.
export function report(data, { vhp = 0n, mainnet = true } = {}) {
  const fund = fundFromBlocks(data.blocks) ?? data.fund;
  const net = networkNumbers({ ...data, fund });
  const check = checkBlocks(net, data.blocks);
  const lines = [
    `Network at block ${data.headHeight.toLocaleString('en-US')}${mainnet ? ' (mainnet)' : ''}:`,
    `  KOIN ${amt(data.koinSupply, '')}, VHP ${amt(data.vhpSupply, '')}; burned ${formatPpm(net.burnedPpm)} (target ${formatPpm(net.targetBurnPpm)})`,
    `  new KOIN a year: about ${formatPpm(compoundedPpm(data.params.inflationRate, net.blocksPerYear))} of KOIN+VHP${fund ? ', half to producers and half to the Koinos Fund' : ', all to producers'}`,
    `  per block: producer ${amt(net.producerPerBlock)} reward, plus ${amt(net.vhpBackPerBlock, 'VHP')} of their VHP turned back into KOIN${net.fundPerBlock ? `; fund ${amt(net.fundPerBlock)}` : ''}`,
    `  producing VHP: ${amt(net.producingVhp, 'VHP')} from ${data.producers.length} producers in the last ${data.blocks.length} blocks`,
    `  yearly reward on producing VHP: ${formatPpm(net.yieldPpm)}; VHP turned back into KOIN: ${formatPpm(net.vhpBackPpm)} a year`,
  ];
  if (vhp > 0n) {
    const e = estimate(net, { vhp });
    lines.push(`With ${amt(vhp, 'VHP')}: ${formatPpm(e.sharePpm, 4)} of producing VHP, about ${e.blocksPerDay.toFixed(1)} blocks a day (one every ${formatWait(e.msBetweenBlocks)}),`
      + ` ${amt(e.rewardPerDay)} a day now; over a year ${amt(e.rewardFirstYear)} if you never burn again, ${amt(e.rewardPerYear)} if you burn again what turns back`);
  }
  const ok = check.checked > 0 && check.matched >= Math.ceil(check.checked * 0.9);
  lines.push(check.checked
    ? `Check: ${check.matched} of ${check.checked} recent blocks paid their producer what the math says (within 1%).`
    : 'Check: no recent block minted KOIN to its producer, so the math could not be checked.');
  if (!ok && check.worst) lines.push(`  worst: block ${check.worst.height} paid ${amt(check.worst.got)}, the math says ${amt(check.worst.expected)}`);
  return { ok, lines };
}

export async function main(argv = process.argv.slice(2), log = console.log) {
  const args = parseArgs(argv);
  let data;
  let lastError;
  for (const url of args.nodes) {
    try {
      data = await readNetwork(url, { blocks: args.blocks });
      break;
    } catch (e) {
      lastError = e;
    }
  }
  if (!data) throw lastError;
  const mainnet = isMainnetChainId(data.chainId);
  if (args.check && !mainnet) throw new Error('--check is for mainnet: the node is not Koinos mainnet');
  const { ok, lines } = report(data, { vhp: args.vhp, mainnet });
  for (const l of lines) log(l);
  return args.check ? ok : true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((ok) => { process.exitCode = ok ? 0 : 1; }, (e) => { console.error(e.message); process.exitCode = 1; });
}
