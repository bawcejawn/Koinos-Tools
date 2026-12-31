// Copies the code the website's pages run into site/lib/ (git-ignored), so the pages load it from
// the same site instead of from a third-party server:
//  - koilib and kondor-js browser bundles, from node_modules (exact versions pinned in package.json
//    and package-lock.json, with their licenses);
//  - this repo's own browser-ready tool code (tools/<id>/src), keeping the same folder layout so
//    relative imports between tools work unchanged.
// Run by "npm run serve" and by the Pages workflow before publishing. Run alone: npm run build:site

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { factsFromRepo, writeFacts } from '../tools/chain-memory/src/ai-facts.js';
import { listOf } from '../tools/game-apps/src/files.js';
import { GAMES } from '../tools/game-apps/src/games.js';
import { build as buildStarterApp } from '../tools/starter-app/template/serve.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Browser bundles: [package, exact version, files to copy (from the package folder)].
// long (Apache-2.0) must load before koilib: without it, koilib's browser bundle reads and writes
// 64-bit numbers as floating point, so an "unlimited" allowance (2^64 - 1) is read as the wrong
// number and written as 0. With window.Long present, it uses exact 64-bit math.
export const BUNDLES = [
  ['long', '5.3.2', ['umd/index.js', 'LICENSE']],
  ['koilib', '10.0.0', ['dist/koinos.min.js', 'dist/koinos.min.js.LICENSE.txt', 'LICENSE']],
  ['kondor-js', '1.3.0', ['dist/kondor.min.js', 'dist/kondor.min.js.LICENSE.txt', 'LICENSE']],
  // The Koinos Nicknames contract's ABI (MIT), handed to Kondor so it shows a name's mint in words.
  ['@koinosbox/contracts', '3.0.0', ['assembly/nicknames/nicknames-abi.json', 'LICENSE']],
  // QR codes for Pay me links (MIT, Kazuhiko Arase). No dependencies. The package ships no LICENSE file:
  // its license is the comment block at the top of the file, copied to LICENSE by the build.
  ['qrcode-generator', '2.0.4', ['dist/qrcode.mjs'], { licenseFromHeader: 'dist/qrcode.mjs' }],
];

// Tool code the pages import (every .js file in these folders, nothing else).
// One folder per line, so tools built at the same time do not edit the same line.
export const TOOL_SOURCES = [
  'tools/koilib-fixes/src',
  'tools/allowances/src',
  'tools/wallet-scanner/src',
  'tools/tx-explainer/src',
  'tools/source-verification/src',
  'tools/token-list/src',
  'tools/swap-quote/src',
  'tools/twap-price/src',
  'tools/upgrade-transparency/src',
  'tools/health-board/src',
  'tools/mana-calculator/src',
  'tools/names/src',
  'tools/token-holders/src',
  'tools/abi-registry/src',
  'tools/governance/src',
  'tools/rpc-nodes/src',
  'tools/airdrop/src',
  'tools/fast-tx-research/src',
  'tools/wallet-history/src',
  'tools/burn-rewards/src',
  'tools/portfolio/src',
  'tools/koincity-stakes/src',
  'tools/liquidity-positions/src',
  'tools/known-contracts/src',
  'tools/contract-audit/src',
  'tools/koin-usd-price/src',
  'tools/pool-depth/src',
  'tools/swap-links/src',
  'tools/address-book/src',
  'tools/escrow/src',
  'tools/gift-links/src',
  'tools/contract-diff/src',
  'tools/token-launch/src',
  'tools/airdrop-claims/src',
  'tools/dao-voting/src',
  'tools/raffle/src',
  'tools/token-lock/src',
  'tools/cross-chain-swap/src',
  'tools/multisig/src',
  'tools/community-polls/src',
  'tools/book-rewards/src',
  'tools/book-sponsor/src',
  'tools/book-flour/src',
  'tools/token-report-card/src',
  'tools/pay-links/src',
  'tools/split-bill/src',
  'tools/tip-jar/src',
  'tools/wallet-proof/src',
  // The starter kit's shared browser code (read-only chain client) for tools made with npm run new-tool.
  'tools/kit/src',
  'tools/chain-memory/src',
  'tools/contract-finder/src',
  'tools/token-grades/src',
  'tools/new-on-koinos/src',
  'tools/this-week/src',
  'tools/contract-safety/src',
  'tools/official-links/src',
  'tools/predeploy-check/src',
  'tools/glossary/src',
  'tools/game-kit/src',
  'tools/why-wont-it-send/src',
  'tools/mana-budget/src',
  'tools/fair-game-helpers/src',
  'tools/koinos-card/src',
  'tools/which-wallet/src',
  'tools/get-koin/src',
  'tools/connect-button-kit/src',
  'tools/site-tour/src',
  'tools/spot-the-fake/src',
  'tools/trivia-daily/src',
  'tools/koin-clicker/src',
  'tools/streak-garden/src',
  'tools/egg-hunt/src',
  'tools/report-scam/src',
  'tools/starter-app/src',
  'tools/code-cookbook/src',
  'tools/boss-raid/src',
  'tools/word-of-the-block/src',
  'tools/scavenger-hunt/src',
  'tools/search-previews/src',
  'tools/partner-links/src',
  'tools/weekly-challenge/src',
  'tools/classroom-pack/src',
  'tools/sponsor-spots/src',
  'tools/got-hacked/src',
  'tools/proof-of-when/src',
  'tools/vortex-exploit/src',
  'tools/top-tokens/src',
  'tools/token-profile/src',
  'tools/tax-report/src',
  'tools/event-decoder/src',
  'tools/big-holder-moves/src',
  'tools/bug-bounty/src',
  'tools/contract-playground/src',
  'tools/invoice-tracker/src',
  'tools/mana-sponsor/src',
  'tools/wallet-profile/src',
  'tools/dao-wallet/src',
  'tools/dot-domino/src',
];

// Open data files the pages read, copied as they are: [folder in the repo, folder under site/lib].
export const DATA_FOLDERS = [
  ['tools/chain-memory/data/mainnet', 'chain-memory/mainnet'],
  ['tools/contract-audit/data/mainnet/abis', 'contract-audit/abis'], // every contract's functions (item 59)
];

// Built contract code the pages upload: [built file, where it goes under site/lib]. Copied only when it
// was built (npm run build:token-contract, build:escrow-contract, build:gift-contract, build:dao-contract, build:token-lock-contract, build:tax-splitter-contract, build:multisig-contract, build:polls-contract, build:book-sponsor-contract, build:mana-sponsor-contract, build:dao-wallet-contract; the Pages
// workflow builds them first). The page checks its SHA-256 against the fingerprint pinned in its code before using it.
export const BUILT_CODE = [
  ['tools/token-launch/contract/build/launch-token.wasm', 'token-launch/launch-token.wasm'],
  ['tools/token-launch/splitter-contract/build/tax-splitter.wasm', 'token-launch/tax-splitter.wasm'],
  ['tools/escrow/contract/build/escrow.wasm', 'escrow/escrow.wasm'],
  ['tools/gift-links/contract/build/gifts.wasm', 'gift-links/gifts.wasm'],
  ['tools/airdrop-claims/contract/build/airdrop-claims.wasm', 'airdrop-claims/airdrop-claims.wasm'],
  ['tools/dao-voting/contract/build/dao-voting.wasm', 'dao-voting/dao-voting.wasm'],
  ['tools/token-lock/contract/build/token-lock.wasm', 'token-lock/token-lock.wasm'],
  ['tools/cross-chain-swap/contract/build/htlc.wasm', 'cross-chain-swap/htlc.wasm'],
  ['tools/cross-chain-swap/evm/build/HtlcSwap.json', 'cross-chain-swap/HtlcSwap.json'],
  ['tools/multisig/contract/build/multisig.wasm', 'multisig/multisig.wasm'],
  ['tools/community-polls/contract/build/community-polls.wasm', 'community-polls/community-polls.wasm'],
  ['tools/book-rewards/contract/build/reward-token.wasm', 'book-rewards/reward-token.wasm'],
  ['tools/book-sponsor/contract/build/book-sponsor.wasm', 'book-sponsor/book-sponsor.wasm'],
  ['tools/book-flour/contract/build/flour-token.wasm', 'book-flour/flour-token.wasm'],
  ['tools/egg-hunt/contract/build/egg-hunt.wasm', 'egg-hunt/egg-hunt.wasm'],
  ['tools/mana-sponsor/contract/build/mana-sponsor.wasm', 'mana-sponsor/mana-sponsor.wasm'],
  ['tools/dao-wallet/contract/build/dao-wallet.wasm', 'dao-wallet/dao-wallet.wasm'],
];

export function buildSite({ root = ROOT, out = join(root, 'site', 'lib') } = {}) {
  rmSync(out, { recursive: true, force: true });
  const copied = [];
  for (const [name, version, files, extra = {}] of BUNDLES) {
    const dir = join(root, 'node_modules', name);
    const pkgFile = join(dir, 'package.json');
    if (!existsSync(pkgFile)) throw new Error(`${name} is not installed: run "npm ci" first`);
    const actual = JSON.parse(readFileSync(pkgFile, 'utf8')).version;
    if (actual !== version) throw new Error(`${name} is ${actual}, but the site is pinned to ${version}: run "npm ci"`);
    for (const file of files) {
      const target = join(out, name, file.split('/').pop());
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(dir, file), target);
      copied.push(`${name}/${file.split('/').pop()}`);
    }
    if (extra.licenseFromHeader) {
      const header = readFileSync(join(dir, extra.licenseFromHeader), 'utf8').split('\n');
      const end = header.findIndex((line) => !line.startsWith('//'));
      const text = header.slice(0, end).map((line) => line.replace(/^\/\/ ?/, '')).join('\n');
      if (!/MIT license/i.test(text)) throw new Error(`${name}: no MIT license in the header of ${extra.licenseFromHeader}`);
      writeFileSync(join(out, name, 'LICENSE'), `${text.trim()}\n`);
      copied.push(`${name}/LICENSE`);
    }
  }
  for (const source of TOOL_SOURCES) {
    for (const file of readdirSync(join(root, source))) {
      if (!file.endsWith('.js')) continue;
      const target = join(out, source, file);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(root, source, file), target);
      copied.push(`${source}/${file}`);
    }
  }
  for (const [from, to] of BUILT_CODE) {
    if (!existsSync(join(root, from))) continue;
    const target = join(out, to);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(root, from), target);
    copied.push(to);
  }
  for (const [from, to] of DATA_FOLDERS) {
    for (const file of readdirSync(join(root, from))) {
      if (!/\.(json|jsonl)$/.test(file)) continue;
      const target = join(out, to, file);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(root, from, file), target);
      copied.push(`${to}/${file}`);
    }
  }
  // The starter app (item 101), runnable as a demo at lib/starter-app/: the template's files plus the
  // same pinned bundles, exactly as `npm run build` in a builder's copy makes them.
  for (const name of buildStarterApp(join(out, 'starter-app'), join(root, 'tools', 'starter-app', 'template'), root)) copied.push(`starter-app/${name}`);
  // Koinos facts for AI helpers (item 66), made from the chain memory just copied and this site's lists.
  writeFacts(join(out, 'chain-memory/mainnet'), factsFromRepo({ root, memoryDir: join(out, 'chain-memory/mainnet') }));
  copied.push('chain-memory/mainnet/koinos-facts.json', 'chain-memory/mainnet/koinos-facts.md');
  // Which commit of this repo the site was built from (the event alert page pins workflows to it).
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'version.json'), `${JSON.stringify({ commit: siteCommit(root) })}\n`);
  copied.push('version.json');
  // What each game needs to run as a phone app, with fingerprints: installed games take a new version from this list.
  const site = pathToFileURL(join(root, 'site', '/'));
  for (const { id } of GAMES.filter((g) => existsSync(new URL(`${g.id}/play/index.html`, site)))) {
    mkdirSync(join(out, 'game-apps'), { recursive: true });
    writeFileSync(join(out, 'game-apps', `${id}.json`), JSON.stringify(listOf(site, id, pathToFileURL(join(out, '/')))));
    copied.push(`game-apps/${id}.json`);
  }
  return copied;
}

// GITHUB_SHA on GitHub (the Pages workflow), else the checked-out commit, else null.
export function siteCommit(root = ROOT, env = process.env) {
  if (/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? '')) return env.GITHUB_SHA;
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}



if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const copied = buildSite();
  console.log(`site/lib: ${copied.length} files copied.`);
}
