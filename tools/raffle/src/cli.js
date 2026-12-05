// Provably fair raffle from the command line. READ ONLY: reads block ids from a node; no key, nothing is signed
// or sent. The same draw as the raffle page (and WinFairly v1).
//   npm run raffle -- lock --list entries.txt [--winners 3]         fingerprint, start block, what to publish
//   npm run raffle -- draw --list entries.txt --start 123456 [--hash <64 hex>] [--winners 3]
//   add --node http://127.0.0.1:8280 for another node (default: mainnet, https://api.koinos.io)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DECIDING_BLOCKS, MAX_WINNERS, announcementText, checkAnnouncement, draw, hashEntries, parseEntries, resultText, startHeight } from './draw.js';
import { BLOCK_MS, NETWORKS, readDecidingBlocks, readHead } from './chain.js';

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['lock', 'draw'].includes(command)) throw new Error('Say lock or draw first, like: npm run raffle -- lock --list entries.txt');
  const out = { command, node: NETWORKS.mainnet.rpc, winners: 1, list: '', start: null, hash: null };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    const v = rest[++i];
    if (v === undefined) throw new Error(`${a} needs a value`);
    if (a === '--list') out.list = v;
    else if (a === '--node') out.node = v;
    else if (a === '--winners') out.winners = Number(v);
    else if (a === '--start') out.start = Number(v);
    else if (a === '--hash') out.hash = v.toLowerCase();
    else throw new Error(`unknown option ${a}`);
  }
  if (!out.list) throw new Error('--list <file> is needed (one entry per line)');
  if (!/^https?:\/\/[^@\s]+$/.test(out.node)) throw new Error('--node needs a URL like http://127.0.0.1:8280');
  if (!Number.isSafeInteger(out.winners) || out.winners < 1 || out.winners > MAX_WINNERS) throw new Error(`--winners must be 1 to ${MAX_WINNERS}`);
  if (command === 'draw' && !Number.isSafeInteger(out.start)) throw new Error('--start <block height> is needed for draw (from the announcement)');
  return out;
}

const label = (node) => (node === NETWORKS.mainnet.rpc ? NETWORKS.mainnet.label : node);

export async function run(argv, { read = (f) => readFileSync(f, 'utf8'), fetchFn = globalThis.fetch, now = Date.now } = {}) {
  const o = parseArgs(argv);
  const ids = parseEntries(read(o.list));
  if (o.command === 'lock') {
    const { hashHex } = await hashEntries(ids);
    const head = await readHead(o.node, { fetchFn });
    const start = startHeight(head.height);
    const link = `https://bawcejawn.github.io/Koinos-Tools/raffle/?hash=${hashHex}&start=${start}&winners=${o.winners}${o.node === NETWORKS.mainnet.rpc ? '' : '&network=other'}`;
    return [
      'Publish this now, before the start block is made (about 10 minutes), and publish the entry list file too:',
      '',
      announcementText({ hash: hashHex, start, winners: o.winners, entries: ids.length, networkLabel: label(o.node), link, startTime: now() + (start - head.height) * BLOCK_MS }),
    ].join('\n');
  }
  const a = checkAnnouncement({ hash: o.hash ?? (await hashEntries(ids)).hashHex, start: o.start, winners: o.winners });
  const blocks = await readDecidingBlocks(o.node, a.start, { fetchFn });
  if (!blocks.ready) {
    return `Not yet: the ${DECIDING_BLOCKS} deciding blocks are final in about ${blocks.blocksLeft} blocks (${Math.ceil(blocks.msLeft / 60_000)} min). Run this again then.`;
  }
  const r = await draw({ ids, blockIds: blocks.blocks.map((b) => b.id), publishedHash: o.hash, winners: a.winners });
  return resultText(r, { start: a.start, heights: blocks.blocks.map((b) => b.height), networkLabel: label(o.node) });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).then((text) => console.log(text), (e) => {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  });
}
