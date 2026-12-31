// The whole game on this computer: a local test chain in Docker, the token, five checkers and the shared world.
//   npm run dig-game            then open the address it prints
// Every key is made at random when it starts and is gone when it stops. Test tokens only, never mainnet.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Signer } from 'koilib';
import { LocalChain } from '../../local-chain/src/index.js';
import { Checker } from './checker.js';
import { Sender, chainReader, deployOperations, readToken } from './chain.js';
import { GameServer } from './server.js';
import { History } from './history.js';
import { World } from './world.js';

const WASM = new URL('../contract/build/dig-token.wasm', import.meta.url);

/** Puts a new sealed token on a local chain. Returns { token, info, checkerKeys }. */
export async function deployToken(chain, { checkers = 5, threshold = 3 } = {}) {
  const key = await chain.newAccount({ koin: '2000', token: '0' });
  key.provider = chain.provider;
  const checkerKeys = Array.from({ length: checkers }, () => new Signer({ privateKey: randomBytes(32) }));
  const token = key.getAddress();
  const args = { name: 'Big Dig test', symbol: 'DIGTEST', checkers: checkerKeys.map((c) => c.getAddress()), threshold };
  await new Sender({ provider: chain.provider, signer: key }).send(await deployOperations(token, readFileSync(WASM), args), '100000000000');
  return { token, info: await readToken(chain.provider, token), checkerKeys };
}

export async function startLocal({ runDir, project = 'koinos-tools-dig-game', rpcPort = 8633, blockMs, port = 0, log = () => {}, worldLimits, ...options }) {
  const chain = new LocalChain({ runDir, project, rpcPort, log });
  await chain.start();
  try {
    const { provider } = chain;
    const { token, info, checkerKeys } = await deployToken(chain);
    const where = { chainId: await provider.getChainId(), contract: token };
    const [keeper, payer] = [await chain.newAccount({ koin: '50000', token: '0' }), await chain.newAccount({ koin: '50000', token: '0' })]; // locks rounds; sends players' moves and spends
    const checkers = checkerKeys.map((signer) => new Checker({ signer, chain: chainReader(provider, token), where, game: keeper.getAddress(), startMs: info.startMs }));
    if (blockMs) chain.options.blockMs = blockMs; // only now: the kit's own waiting needs normal blocks
    const sender = new Sender({ provider, signer: keeper });
    const world = new World({ startMs: info.startMs, limits: worldLimits });
    const history = new History(join(runDir, `rounds-${token}.jsonl`));
    const game = new GameServer({ world, history, provider, token, sender, payer: new Sender({ provider, signer: payer }), savePath: join(runDir, `world-${token}.json`), checkers, log, ...options });
    const at = await game.start({ port });
    return { chain, game, world, checkers, checkerKeys, token, sender, where, url: `http://127.0.0.1:${at}/`, stop: async () => { await game.stop(); await chain.stop(); } };
  } catch (e) {
    await chain.stop().catch(() => {});
    throw e;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const it = await startLocal({ runDir: join(fileURLToPath(new URL('../', import.meta.url)), 'local-data'), port: 8790, postMs: 60_000, log: (m) => console.log(m) });
  console.log(`\nThe Big Dig is open at ${it.url}  (test tokens, this computer only). Press Ctrl+C to stop.`);
  const end = () => it.stop().finally(() => process.exit(0));
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
}
