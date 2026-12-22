#!/usr/bin/env node
// One command for the local Koinos test chain.
//   npm run chain                       start a fresh chain; press Ctrl+C to stop it
//   npm run chain:fund -- <address>     send test KOIN and test tokens to an address
//   npm run chain:stop                  clean up if a chain window was closed without Ctrl+C
// Options for start: --port <rpc port> (default 8280), --faucet-port <port> (default 8281),
//                    --block-time <seconds> (empty blocks when idle; default 3, like mainnet)

import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, DEFAULTS } from './local-chain.js';
import { composeDown, DEFAULT_PROJECT } from './docker.js';
import { createFaucet, listen } from './faucet.js';

export const DEFAULT_FAUCET_PORT = 8281;
export const RUN_DIR = fileURLToPath(new URL('../local-chain-data/', import.meta.url));

const USAGE = `Usage:
  npm run chain [-- --port 8280 --faucet-port 8281 --block-time 3]
  npm run chain:fund -- <address> [--koin 1000] [--token 1000]
  npm run chain:stop`;

function port(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error(`${name} must be a whole number from 1024 to 65535`);
  return n;
}

export function parseCli(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      'faucet-port': { type: 'string' },
      'block-time': { type: 'string' },
      koin: { type: 'string' },
      token: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command = 'start', ...rest] = positionals;
  if (values.help) return { command: 'help' };
  if (!['start', 'fund', 'stop'].includes(command)) throw new Error(`unknown command "${command}"`);
  const options = {
    command,
    rpcPort: values.port ? port(values.port, '--port') : DEFAULTS.rpcPort,
    faucetPort: values['faucet-port'] ? port(values['faucet-port'], '--faucet-port') : DEFAULT_FAUCET_PORT,
  };
  if (values['block-time'] !== undefined) {
    const seconds = Number(values['block-time']);
    if (!(seconds >= 0.5 && seconds <= 600)) throw new Error('--block-time must be between 0.5 and 600 seconds');
    options.blockMs = Math.round(seconds * 1000);
  }
  if (command === 'fund') {
    if (rest.length !== 1) throw new Error('fund needs exactly one address');
    options.address = rest[0];
    options.grant = {};
    if (values.koin !== undefined) options.grant.koin = values.koin;
    if (values.token !== undefined) options.grant.token = values.token;
  }
  return options;
}

const say = (text) => console.log(text);

async function start(options) {
  const chain = new LocalChain({ ...options, runDir: RUN_DIR, log: (t) => say(`  ${t}`) });
  let faucet;
  let starting;
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    say('\nStopping the local chain and deleting its data...');
    faucet?.close();
    // If Ctrl+C comes while starting, let start() notice and clean up by itself first.
    chain.running = false;
    await starting?.catch(() => {});
    await chain.stop().catch((error) => say(error.message));
    say('Stopped.');
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);

  say('Local Koinos test chain (a private chain on this computer, never mainnet)\n');
  starting = chain.start();
  let info;
  try {
    info = await starting;
  } catch (error) {
    if (stopping) return new Promise(() => {}); // the signal handler finishes and exits
    throw error;
  }
  // Name KOIN "koin" in the chain's name service, as on mainnet: contracts that look KOIN up that way (Mana Station's
  // set-up fee, for one) refuse a chain without it. A failure here only loses those contracts; the chain still runs.
  let nameService = '';
  try {
    nameService = await chain.installNameService();
  } catch (error) {
    if (stopping) return new Promise(() => {});
    say(`(Could not add the name service: ${error.message}. Contracts that look up "koin" by name will refuse to set up.)\n`);
  }
  if (stopping) return new Promise(() => {});
  faucet = createFaucet(chain);
  let faucetPort;
  try {
    faucetPort = await listen(faucet, options.faucetPort);
  } catch (error) {
    await chain.stop().catch(() => {}); // never leave its containers running
    throw error;
  }
  say(`
Ready.
  Node (JSON-RPC):  ${info.rpcUrl}
  Chain ID:         ${info.chainId}
  Test KOIN:        ${info.koin.address}  (${info.koin.symbol}, ${info.koin.decimals} decimals)
  Test token:       ${info.testToken.address}  (${info.testToken.symbol}, ${info.testToken.decimals} decimals)
  Name service:     ${nameService || 'not added'}  (names Test KOIN "koin", as on mainnet)
  Faucet:           http://127.0.0.1:${faucetPort}  (POST /fund {"address": "..."})
  Details saved in: ${join(RUN_DIR, 'chain-info.json')}

Get test tokens:  npm run chain:fund -- <your address>
Keep this window open while you use the chain. Press Ctrl+C to stop it.
`);
}

async function fund(options) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${options.faucetPort}/fund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: options.address, ...options.grant }),
    });
  } catch {
    throw new Error('The local chain is not running. Start it first with "npm run chain" in another window.');
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `faucet error (HTTP ${response.status})`);
  say(`Sent test tokens to ${body.address}:`);
  for (const mint of body.mints) say(`  ${mint.amount} ${mint.symbol ?? ''}  (token contract ${mint.contract})`);
}

async function main(argv) {
  const options = parseCli(argv);
  if (options.command === 'help') return say(USAGE);
  if (options.command === 'start') return start(options);
  if (options.command === 'fund') return fund(options);
  say('Stopping any local chain left running...');
  await composeDown({ project: DEFAULT_PROJECT, rpcPort: options.rpcPort });
  say('Stopped.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`\nError: ${error.message}\n`);
    if (/unknown|needs|must be|amount|address/.test(error.message)) console.error(USAGE);
    process.exit(1);
  });
}
