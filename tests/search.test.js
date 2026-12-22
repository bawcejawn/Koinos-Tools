// Search in plain words (site/assets/search.js): what a person types must bring up the right tool near the top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../site/assets/site-map.js';
import { WORDS, oneTypo, queryWords, rankTools, stem } from '../site/assets/search.js';
import { browserSearch, searchTools } from '../site/assets/shell.js';

test('every live tool has its plain words, and every line is a live tool', () => {
  assert.deepEqual(TOOLS.map((t) => t.id).filter((id) => !WORDS[id]), [], 'add a line to WORDS in site/assets/search.js');
  assert.deepEqual(Object.keys(WORDS).filter((id) => !TOOLS.some((t) => t.id === id)), []);
});

// [what a person types, the tools that must be in the first three]
const ASKS = [
  ['revoke approval', 'allowances'], ['remove permission', 'allowances'], ['unapprove', 'allowances'],
  ['is this token a scam', 'token-report-card'], ['rug pull', 'token-report-card'], ['check a coin before I buy', 'token-report-card'],
  ['send money', 'pay-links'], ['get paid', 'pay-links'], ['qr code', 'pay-links'], ['request a payment', 'pay-links'],
  ['how do I buy koin', 'get-koin'], ['where to buy', 'get-koin'], ['price of koin', 'koin-usd-price'], ['koin chart', 'koin-usd-price'],
  ['swap', 'swap-links'], ['trade tokens', 'swap-links'], ['bridge', 'cross-chain-swap'], ['ethereum', 'cross-chain-swap'],
  ['create a token', 'token-launch'], ['make my own coin', 'token-launch'], ['meme coin', 'token-launch'],
  ['staking', 'burn-rewards'], ['staking', 'token-lock'], ['mining', 'burn-rewards'], ['vesting', 'token-lock'], ['lock liquidity', 'token-lock'],
  ['balance', 'portfolio'], ['how much do I have', 'portfolio'], ['my transactions', 'wallet-history'],
  ['transaction failed', 'why-wont-it-send'], ['stuck', 'why-wont-it-send'], ['error sending', 'why-wont-it-send'],
  ['I got scammed', 'got-hacked'], ['stolen coins', 'got-hacked'], ['hacked', 'got-hacked'], ['report a scammer', 'report-scam'],
  ['fake website', 'official-links'], ['telegram', 'official-links'], ['fees', 'mana-calculator'], ['gas', 'mana-calculator'],
  ['out of mana', 'mana-sponsor'], ['get mana', 'mana-sponsor'], ['mana station', 'mana-sponsor'], ['gasless', 'mana-sponsor'],
  ['is koinos down', 'health-board'], ['node', 'health-board'], ['rpc', 'health-board'],
  ['username', 'names'], ['nickname', 'names'], ['giveaway', 'raffle'], ['lottery', 'raffle'], ['voting', 'dao-voting'], ['vote', 'community-polls'],
  ['free tokens', 'airdrop-claims'], ['claim airdrop', 'airdrop-claims'], ['send to many wallets', 'airdrop'], ['bulk send', 'airdrop'],
  ['taxes', 'tax-report'], ['invoice', 'invoice-tracker'], ['donate button', 'tip-jar'], ['birthday present', 'gift-links'], ['dinner with friends', 'split-bill'],
  ['shared wallet', 'multisig'], ['multisig', 'multisig'], ['otc', 'escrow'], ['whales', 'big-holder-moves'], ['who owns this token', 'token-holders'], ['rich list', 'token-holders'],
  ['new coins', 'new-on-koinos'], ['trending', 'top-tokens'], ['impermanent loss', 'liquidity-positions'], ['wordle', 'word-of-the-block'],
  ['which wallet', 'which-wallet'], ['create a wallet', 'which-wallet'], ['kondor', 'which-wallet'], ['what is vhp', 'glossary'], ['install app', 'installable-app'],
  ['teach kids', 'classroom-pack'], ['advertise', 'sponsor-spots'], ['timestamp a file', 'proof-of-when'], ['example code', 'code-cookbook'], ['testnet', 'local-chain'],
  ['abi', 'abi-registry'], ['leaderboard', 'game-kit'], ['prove ownership', 'wallet-proof'], ['look up an address', 'wallet-profile'], ['beginner', 'site-tour'],
  // endings, half-typed words and one typo
  ['airdrops', 'airdrop'], ['aidrop', 'airdrop'], ['portfolo', 'portfolio'], ['allowence', 'allowances'], ['rafle', 'raffle'], ['gloss', 'glossary'], ['escro', 'escrow'],
];

test('plain words find the right tool in the first three results', () => {
  const wrong = [];
  for (const [ask, id] of ASKS) {
    for (const [where, found] of [['top bar', searchTools(ask)], ['Home', browserSearch(ask)]]) {
      const at = found.findIndex((t) => t.id === id);
      if (at < 0 || at > 2) wrong.push(`"${ask}" (${where}) should find ${id}; got ${found.slice(0, 3).map((t) => t.id).join(', ') || 'nothing'}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('a tool\'s own name always comes first', () => {
  for (const t of TOOLS) assert.equal(rankTools(t.name, TOOLS)[0]?.id, t.id, t.name);
});

test('nothing sensible typed: no results, never an error', () => {
  for (const q of ['', '   ', null, undefined, '!!!', 'zzzzqqqq', '<img src=x>', '(((', 'x'.repeat(5000)]) assert.ok(Array.isArray(rankTools(q, TOOLS)), String(q).slice(0, 20));
  assert.deepEqual(rankTools('', TOOLS), []);
  assert.deepEqual(rankTools('zzzzqqqq', TOOLS), []);
});

test('word endings, little words and typos', () => {
  assert.equal(new Set(['vote', 'votes', 'voting', 'voted'].map(stem)).size, 1);
  assert.equal(stem('swapping'), stem('swap'));
  assert.deepEqual(queryWords('How do I revoke my approval?'), ['revok', 'approval']);
  assert.deepEqual(queryWords('what is this'), ['what', 'is', 'thi'], 'only little words: kept');
  for (const [a, b, yes] of [['raffle', 'rafle', true], ['raffle', 'raflfe', true], ['raffle', 'rafflee', true], ['raffle', 'ruffle', true], ['raffle', 'rifles', false], ['gift', 'give', false]]) assert.equal(oneTypo(a, b), yes, `${a} ${b}`);
});

test('a word found only somewhere in a summary never stands in for the words nobody has', () => {
  const tools = [{ id: 'x', name: 'Mana calculator', tagline: 'What a send costs' }];
  const summary = () => 'Nothing is sent.';
  assert.deepEqual(rankTools('qqqq nothing', tools, summary), []);
  assert.equal(rankTools('qqqq mana', tools, summary).length, 1);
  assert.equal(rankTools('nothing sent', tools, summary).length, 1);
});
