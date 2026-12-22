// Security rule (CLAUDE.md, "Audit before every merge"): in the browser, never hand an ABI or protobuf
// types that came from the chain or from a person to koilib's Serializer or Contract.
//
// Why: koilib 10.0.0's browser bundle (site/lib/koilib/koinos.min.js) carries a protobufjs older than
// 7.5.5, which can run code hidden in crafted type names (CVE-2026-41242, GHSA-xq3m-2v4x-88gg). Node
// uses a fixed protobufjs, but pages load the bundle. See docs/upstream/koilib-proposal.md.
//
// This test lists every file the website ships that builds koilib decoders, and each must be reviewed
// here with the ABI it uses. A new file, or a reviewed file that starts reading ABIs from the chain,
// fails until someone checks it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TOOL_SOURCES } from '../scripts/build-site.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// file -> which ABIs it decodes with (all built into this repo or koilib, never read at run time).
const REVIEWED = {
  'tools/kit/src/upgrade.js': 'a library: its callers pass the ABI generated in this repo for the contract they read (GIFTS_ABI, CLAIMS_ABI, EGG_HUNT_ABI, MANA_SPONSOR_ABI; site/assets/upgrade-panel.js gets the same from its page)',
  'tools/allowances/src/allowances.js': "koilib's built-in utils.tokenAbi",
  'tools/token-list/src/discover.js': 'KOINCITY_STAKING_ABI and utils.tokenAbi, both in the code (and only run in Node)',
  'tools/twap-price/src/read.js': 'PRICE_FEED_ABI and AFP_POOL_ABI, both in the code',
  'site/twap-price/app.js': "koilib's built-in utils.tokenAbi",
  'site/book/real.js': 'TOKEN_ABI and SPONSOR_ABI built into the file, checked against the generated ABIs by tests/book-real.test.js',
  'tools/abi-registry/src/decode.js': 'a library: callers pass the ABI; see the callers below',
  'tools/airdrop-claims/src/claims.js': "CLAIMS_ABI (generated in this repo from contract/messages.js) and koilib's built-in utils.tokenAbi",
  'tools/escrow/src/escrow.js': 'ESCROW_ABI (generated from tools/escrow/contract/messages.js), UPGRADEABLE_ESCROW_ABI (tools/escrow/src/upgradeable-abi.js: ESCROW_ABI plus fixed fields, checked by tools/escrow/test/upgradeable.test.js) and TOKEN_APPROVE_ABI, all in the code',
  'tools/airdrop/src/send.js': "koilib's built-in utils.tokenAbi (transfer events are decoded by hand, no ABI)",
  'tools/token-launch/src/launch.js': 'LAUNCH_TOKEN_ABI only, generated in this repo (tools/token-launch/src/abi.js, checked by its tests)',
  'site/token-launch/split.js': 'TAX_SPLITTER_ABI (generated in this repo) and koilib\'s own utils.tokenAbi only',
  'tools/token-launch/src/splitter.js': 'TAX_SPLITTER_ABI only, generated in this repo (tools/token-launch/src/splitter-abi.js, checked by its tests)',
  'tools/cross-chain-swap/src/koinos.js': 'HTLC_ABI (generated from tools/cross-chain-swap/contract/messages.js), FEE_HTLC_ABI (tools/cross-chain-swap/src/fee-abi.js: HTLC_ABI plus fixed fields, checked by test/fee-lock.test.js) and the escrow\'s TOKEN_APPROVE_ABI, all in the code',
  'tools/dao-voting/src/dao.js': 'DAO_VOTING_ABI (generated from tools/dao-voting/contract/messages.js) and the escrow\'s TOKEN_APPROVE_ABI, both in the code',
  'tools/dao-wallet/src/dao-wallet.js': 'DAO_WALLET_ABI (generated from tools/dao-wallet/contract/messages.js), the escrow\'s TOKEN_APPROVE_ABI and koilib\'s built-in token ABI, all in the code',
  'tools/token-lock/src/lock.js': 'TOKEN_LOCK_ABI (generated in this repo, tools/token-lock/src/abi.js, checked by its tests) and koilib\'s own utils.tokenAbi only',
  'tools/multisig/src/multisig.js': 'MULTISIG_ABI (generated in this repo, tools/multisig/src/abi.js, checked by its tests) and koilib\'s own utils.tokenAbi only; other calls in a proposal are shown as unknown, never decoded',
  'tools/community-polls/src/polls.js': 'POLLS_ABI only, generated in this repo (tools/community-polls/src/abi.js, checked by its tests)',
  'tools/game-kit/src/send.js': 'GAME_KIT_ABI only, generated in this repo (tools/game-kit/src/abi.js, checked by its tests)',
  'tools/egg-hunt/src/send.js': "EGG_HUNT_ABI only, generated in this repo (tools/egg-hunt/src/abi.js, checked by its tests), and koilib's built-in utils.tokenAbi for the refill transfer",
  'tools/boss-raid/src/send.js': 'BOSS_RAID_ABI only, generated in this repo (tools/boss-raid/src/abi.js, checked by its tests)',
  'tools/book-rewards/src/rewards.js': 'REWARD_TOKEN_ABI only, generated in this repo (tools/book-rewards/src/abi.js, checked by its tests)',
  'tools/book-flour/src/flour.js': 'FLOUR_TOKEN_ABI only, generated in this repo (tools/book-flour/src/abi.js, checked by its tests)',
  'tools/book-sponsor/src/sponsor.js': 'BOOK_SPONSOR_ABI and REWARD_TOKEN_ABI only, both generated in this repo and checked by their tests',
  'tools/mana-sponsor/src/sponsor.js': 'MANA_SPONSOR_ABI (generated in this repo, checked by its tests) and the built-in TOKEN_APPROVE_ABI only',
  'tools/gift-links/src/gifts.js': 'GIFTS_ABI (generated from tools/gift-links/contract/messages.js) and the escrow\'s TOKEN_APPROVE_ABI, both in the code',
  'tools/pay-links/src/pay.js': "koilib's built-in utils.tokenAbi only (payments in history are decoded by hand in request.js)",
  'tools/contract-playground/src/contract-playground.js': 'registry ABIs only (checked files on this site, picked by address with the registry and token list); never reads an ABI from the chain, and refuses contracts with no checked ABI (tested in tools/contract-playground/test)',
  'tools/tx-explainer/src/explain.js': 'registry ABIs (checked files on this site) and kcs4; chain ABIs only for names (tested in tools/tx-explainer/test)',
  'tools/pocket-signer/src/pocket.js': "koilib's built-in utils.tokenAbi only (the send and the balance read); requested transactions are checked by link.js without decoding any ABI",
};

// Files allowed to read ABIs from the chain AND decode: each must prove in its own tests that chain
// ABIs never reach the decoder.
const CHAIN_ABI_GUARDED = new Set(['tools/tx-explainer/src/explain.js']);

// Also catches koilib.Serializer / koilib.Contract and a space before the bracket.
const DECODERS = /new\s+(?:[\w$]+\.)?(?:Serializer|Contract)\s*\(|\bdecodeCall\(|\bdecodeEvent\(|\bencodeCall\(|\bdecodeResult\(|\bargumentFields\(/;
const CHAIN_ABI = /readChainAbi|get_contract_meta|contract_meta_store|fetchAbi|invokeGetContractMetadata/;

function shippedFiles() {
  const files = [];
  for (const dir of TOOL_SOURCES) for (const f of readdirSync(new URL(dir, root))) if (f.endsWith('.js')) files.push(`${dir}/${f}`);
  // Every script of every page, in any subfolder (site/lib/ holds the pinned third-party bundles only).
  const walk = (dir) => {
    for (const d of readdirSync(new URL(dir, root), { withFileTypes: true })) {
      if (d.isDirectory() && `${dir}${d.name}` !== 'site/lib') walk(`${dir}${d.name}/`);
      else if (d.isFile() && d.name.endsWith('.js') && dir !== 'site/') files.push(`${dir}${d.name}`);
    }
  };
  walk('site/');
  // Pocket Signer is its own site, built from these (audit AB-043 / RH-F2: it signs, so it is scanned too).
  for (const dir of ['tools/pocket-signer/app/', 'tools/pocket-signer/src/']) {
    for (const f of readdirSync(new URL(dir, root))) if (f.endsWith('.js') && f !== 'export.js') files.push(`${dir}${f}`);
  }
  return files;
}

// The code without comments and without the decoder functions' own definitions.
const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/export (?:async )?function (decodeCall|decodeEvent|encodeCall|decodeResult|argumentFields)\(/g, '');

test('every shipped file that builds koilib decoders has been reviewed', () => {
  const found = shippedFiles().filter((f) => DECODERS.test(code(f)));
  for (const f of found) assert.ok(REVIEWED[f], `${f} builds koilib decoders: check that its ABIs never come from the chain or a person, then add it to REVIEWED in this test`);
  for (const f of Object.keys(REVIEWED)) assert.ok(found.includes(f), `${f} is listed but no longer decodes: remove it`);
});

test('no shipped file both reads ABIs from the chain and decodes, unless it is guarded and tested', () => {
  for (const f of shippedFiles()) {
    const c = code(f);
    if (DECODERS.test(c) && CHAIN_ABI.test(c)) assert.ok(CHAIN_ABI_GUARDED.has(f), `${f} reads ABIs from the chain and decodes with koilib`);
  }
});

test('the guarded explainer keeps its guard', () => {
  const c = read('tools/tx-explainer/src/explain.js');
  assert.match(c, /if \(from === 'chain'\) \{[\s\S]*?return out;\s*\}\s*let decoded;/, 'explainCall must return before decoding when the ABI came from the chain');
  assert.match(c, /if \(from === 'chain'\) abi = null;/, 'explainEvent must not decode with a chain ABI');
});

test('the decoder check also finds namespaced and spaced constructors', () => {
  for (const sample of ['new koilib.Serializer(types)', 'new Contract ({ id })', 'new window.Contract({})', 'await decodeEvent(x)']) assert.match(sample, DECODERS, sample);
  assert.doesNotMatch('new ContractName()', DECODERS);
});

test('the scan covers every page script, not only app.js', () => {
  const files = shippedFiles();
  assert.ok(files.includes('tools/pocket-signer/app/app.js') && files.includes('tools/pocket-signer/src/pocket.js'), 'Pocket Signer is scanned');
  assert.ok(files.includes('site/local-chain/check.js'));
  assert.ok(files.includes('site/assets/hub.js'));
  assert.ok(files.includes('site/sign-preview/v1/frame.js'), 'scripts in subfolders are scanned too');
});

test('the rule is in CLAUDE.md and the upstream note', () => {
  assert.match(read('CLAUDE.md'), /CVE-2026-41242/);
  assert.match(read('docs/upstream/koilib-proposal.md'), /CVE-2026-41242/);
});
