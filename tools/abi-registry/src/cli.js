// Command line for the contract ABI registry. Every command only reads; nothing is signed or sent.
//
//   npm run abi-registry -- check                      check the registry files (no network)
//   npm run abi-registry -- show <address> [--node URL] the ABI for one contract, as a table
//   npm run abi-registry -- normalize <file>           print an ABI file in the registry's clean form
//   npm run abi-registry -- from-index --index <contract-index.json[.gz]> --node URL [--out folder]
//   npm run abi-registry:recheck                       compare the registry with mainnet

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lookup, methodList } from './abi.js';
import { readChainAbi, readOnlyRpc } from './chain.js';
import { buildAbiIndex, readContractIndex } from './from-index.js';
import { DEFAULT_NODES, SITE_DIR, checkFiles, loadRegistry, normalizeFile, recheck } from './registry.js';

const TOKEN_LIST = fileURLToPath(new URL('../../../site/token-list/mainnet.json', import.meta.url));
export const DEFAULT_OUT = fileURLToPath(new URL('../abi-data/', import.meta.url));

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { command, positional: [], node: null, index: null, out: DEFAULT_OUT, parallel: 2 };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (!flag.startsWith('--')) { args.positional.push(flag); continue; }
    const value = rest[i + 1];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--node') args.node = value;
    else if (flag === '--index') args.index = value;
    else if (flag === '--out') args.out = value;
    else if (flag === '--parallel') args.parallel = Number(value);
    else throw new Error(`unknown option ${flag}`);
    i += 1;
  }
  if (args.node !== null && !/^https?:\/\/[^\s]+$/.test(args.node)) throw new Error('--node must be a web address like http://127.0.0.1:8080');
  if (!Number.isInteger(args.parallel) || args.parallel < 1 || args.parallel > 16) throw new Error('--parallel must be a whole number from 1 to 16');
  return args;
}

function printMethods(abi, log) {
  for (const m of methodList(abi)) {
    log(`  ${m.entryHex}  ${m.readOnly ? 'read ' : 'WRITE'}  ${m.name}(${m.argument || ''})${m.description ? `  ${m.description}` : ''}`);
  }
}

export async function main(argv, log = console.log) {
  const args = parseArgs(argv);
  if (args.command === 'check') {
    const problems = checkFiles(loadRegistry());
    for (const p of problems) log(`PROBLEM: ${p}`);
    if (!problems.length) log(`Registry files are fine (${SITE_DIR}).`);
    return problems.length ? 1 : 0;
  }
  if (args.command === 'normalize') {
    if (!args.positional[0]) throw new Error('give the ABI file to clean up');
    log(JSON.stringify(normalizeFile(args.positional[0]), null, 1));
    return 0;
  }
  if (args.command === 'show') {
    const address = args.positional[0];
    const { registry, abiFiles } = loadRegistry();
    const tokens = JSON.parse(readFileSync(TOKEN_LIST, 'utf8')).tokens;
    const known = lookup(address, { registry, tokens });
    if (known) {
      const entry = registry.abis.find((a) => a.id === known.abiId);
      log(`${known.name}: ABI "${entry.name}" from the ${known.from} (${entry.source.url ?? `copied from the chain on ${entry.source.copied}`})`);
      printMethods(abiFiles[entry.file], log);
    } else log('Not in the registry or the token list.');
    const found = await readChainAbi(readOnlyRpc(args.node ?? DEFAULT_NODES[0]), address);
    if (!found.published) log('No ABI on chain.');
    else if (found.error) log(`On chain: an ABI that is not usable (${found.error}).`);
    else {
      log('On chain (attached by the uploader, unchecked):');
      printMethods(found.abi, log);
    }
    return 0;
  }
  if (args.command === 'from-index') {
    if (!args.index || !args.node) throw new Error('from-index needs --index <contract-index.json.gz> and --node <your node>');
    const { registry } = loadRegistry();
    const tokens = JSON.parse(readFileSync(TOKEN_LIST, 'utf8')).tokens;
    await buildAbiIndex({ index: readContractIndex(args.index), call: readOnlyRpc(args.node), out: args.out, registry, tokens, parallel: args.parallel, log });
    log(`Saved: ${args.out}abi-index.json`);
    return 0;
  }
  if (args.command === 'recheck') {
    const nodes = args.node ? [args.node] : DEFAULT_NODES;
    const { ok, problems, notes } = await recheck({ ...loadRegistry(), nodes, log });
    for (const n of notes) log(`note: ${n}`);
    for (const p of problems) log(`PROBLEM: ${p}`);
    log(ok ? 'Every registry contract answers as its ABI says.' : 'Something needs a look (see PROBLEM lines).');
    return ok ? 0 : 1;
  }
  throw new Error('commands: check, show <address>, normalize <file>, from-index, recheck');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
