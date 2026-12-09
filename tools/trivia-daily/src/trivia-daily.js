// Koinos trivia daily (item 120): five quick questions about Koinos a day. Runs in Node.js 22+ and the browser.
//
// Every question has one right answer, three wrong ones, a one-line "why", and a source: the file in this
// repo (or the public page) that shows the fact, so a test can check every source exists and a reader can
// look it up. Nothing is read from a node, nothing is signed or saved: today's five come from today's date,
// so everyone answers the same five, and a seed replays any set.

import { seeded, daySeed } from '../../spot-the-fake/src/spot-the-fake.js';

export { daySeed };
export const DAILY = 5;
export const TOPICS = Object.freeze(['basics', 'mana', 'safety', 'tokens', 'chain']);

const q = (id, topic, question, right, wrong, why, source) => Object.freeze({ id, topic, question, right, wrong: Object.freeze(wrong), why, source });

// Facts only, each one checked against its source. Add new ones at the end (ids must stay unique).
export const QUESTIONS = Object.freeze([
  q('mana-is', 'mana', 'What pays for a transaction on Koinos?', 'Mana, the fuel your KOIN gives you',
    ['A gas fee paid in ETH', 'A monthly subscription', 'Nothing, and nothing is ever limited'],
    'Your KOIN gives you Mana. Sending uses Mana, not the KOIN itself, so your balance stays the same.', 'tools/mana-calculator/src/mana.js'),
  q('mana-refill', 'mana', 'How long does an empty account take to fill up with Mana again?', 'About 5 days',
    ['About 5 minutes', 'Exactly 1 year', 'It never comes back'],
    'Used Mana comes back at a steady rate: an empty account is full again after about 5 days.', 'tools/mana-calculator/src/mana.js'),
  q('mana-more-koin', 'mana', 'You keep running out of Mana. What gives you more?', 'Holding more KOIN in that account',
    ['Holding more VHP', 'Restarting your browser', 'Sending KOIN to yourself'],
    'Mana comes from the KOIN in the account: more KOIN means more Mana, and it refills by itself.', 'tools/mana-calculator/src/mana.js'),
  q('mana-held', 'mana', 'You send twice in a row and the second one says "not enough Mana". Why?', 'The first send still holds its Mana for about 60 blocks',
    ['Koinos allows one send a day', 'Your KOIN was spent', 'The second address is wrong'],
    'A waiting transaction holds its whole Mana limit for a while. Wait a minute or send with a lower limit.', 'docs/research/fast-back-to-back-transactions.md'),
  q('mana-sponsor', 'mana', 'Can someone else pay the Mana for your transaction?', 'Yes, a payer or sponsor contract can pay it',
    ['No, never', 'Only block producers', 'Only on test chains'],
    'Koinos lets a transaction name a payer. The picture book uses a sponsor contract so new readers can claim with no KOIN.', 'tools/book-sponsor/README.md'),
  q('decimals', 'tokens', 'How many decimals does KOIN have?', '8', ['2', '18', '0'],
    '1 KOIN is 100,000,000 of its smallest unit. Apps should still read each token\'s own decimals.', 'tools/chain-memory/facts/gotchas.json'),
  q('vhp-what', 'basics', 'What does VHP stand for?', 'Virtual Hash Power', ['Very High Price', 'Verified Holder Points', 'Value Held in Pools'],
    'You get VHP by burning KOIN. Block producers use VHP to make blocks.', 'tools/burn-rewards/src/rewards.js'),
  q('vhp-how', 'basics', 'How do you get VHP?', 'By burning KOIN', ['By mining with a graphics card', 'By buying it with a credit card', 'By signing in daily'],
    'Burning KOIN turns it into VHP. Producing blocks turns VHP back into KOIN, plus rewards.', 'tools/burn-rewards/src/rewards.js'),
  q('consensus', 'basics', 'Which way does Koinos pick who makes the next block?', 'Proof of Burn', ['Proof of Work', 'A coin flip by the team', 'Whoever pays the biggest fee'],
    'Producers burn KOIN for VHP and use it to make blocks: Proof of Burn.', 'tools/burn-rewards/src/rewards.js'),
  q('fund', 'chain', 'Where does half of each new block\'s KOIN go while the Koinos Fund is on?', 'The Koinos Fund', ['The team\'s wallet', 'It is burned', 'Every holder equally'],
    'With the Koinos Fund on, half of the new KOIN goes to the producer and half to the fund.', 'tools/burn-rewards/src/rewards.js'),
  q('address-start', 'basics', 'What does a normal Koinos address start with?', '1', ['0x', 'koin:', 'K'],
    'Koinos addresses look like 1ABC... An address starting with 0x is for another chain.', 'tools/spot-the-fake/src/spot-the-fake.js'),
  q('live-koin', 'tokens', 'Two contracts both call themselves KOIN. How do you know the real one?', 'Check its address against the token list',
    ['The one with the nicer logo', 'The one with more decimals', 'The one a stranger sent you'],
    'There is an old genesis KOIN that still answers with the same name. Only the address tells them apart.', 'site/token-list/mainnet.json'),
  q('same-name', 'safety', 'Anyone can make a token called "BTC" on Koinos. True or false?', 'True', ['False', 'Only with a licence', 'Only the Koinos team can'],
    'Names are not unique: there are several "BTC" and "ETH" tokens on chain. Check the address.', 'site/token-list/same-names.json'),
  q('poisoning', 'safety', 'A fake address starts and ends like yours. What should you check?', 'The middle of the address too',
    ['Only the first 4 letters', 'Only the last 4 letters', 'Nothing, short checks are enough'],
    'Scammers make look-alike addresses and send you dust so they show up in your history. Copy from your address book.', 'tools/address-book/README.md'),
  q('seed-ask', 'safety', 'A support agent asks for your seed phrase to fix your wallet. What do you do?', 'Never share it: real support never asks',
    ['Send it in a private message', 'Send only half of it', 'Type it on their website'],
    'Your seed phrase is your wallet. No Koinos Tools page ever asks for it.', 'CLAUDE.md'),
  q('approval', 'safety', 'What does giving a contract an "approval" (allowance) let it do?', 'Move some of your tokens without asking again',
    ['Nothing until you sign again', 'Read your email', 'Change your address'],
    'An allowance lets a contract spend up to that amount for you. Remove old ones you no longer use.', 'tools/allowances/README.md'),
  q('revoke', 'safety', 'How do you stop an old approval from being used?', 'Set it back to 0 (revoke it)', ['Delete your browser history', 'Send the contract 1 KOIN', 'You cannot'],
    'Revoking sets the allowance to 0. The allowance checker shows every approval and has a Revoke button.', 'tools/allowances/README.md'),
  q('sign-check', 'safety', 'Before you press Sign in your wallet, what should you check?', 'Which contract, which action and how much',
    ['Only the colour of the button', 'Nothing, wallets are always right', 'The time of day'],
    'A signature covers every call in the transaction. Read what it does before you sign.', 'tools/chain-memory/facts/gotchas.json'),
  q('cancel', 'chain', 'Can you cancel a Koinos transaction that is stuck waiting?', 'No, but nodes drop it after about 2 minutes',
    ['Yes, with a cancel button', 'Yes, by paying double', 'No, it waits forever'],
    'There is no cancel. A waiting transaction that does not make it into a block is dropped after about 2 minutes.', 'https://github.com/koinos/koinos-mempool'),
  q('pending-limit', 'chain', 'At most how many transactions can wait at once for one account?', '10', ['1', '1,000', 'No limit'],
    'A node keeps at most 10 waiting transactions per account. More are refused until some finish.', 'docs/research/fast-back-to-back-transactions.md'),
  q('block-time', 'chain', 'About how often does Koinos make a new block?', 'Every few seconds', ['Every 10 minutes', 'Once an hour', 'Once a day'],
    'Koinos makes a block every few seconds, so most sends are in a block very quickly.', 'tools/health-board/src/health.js'),
  q('wasm', 'basics', 'What kind of code do Koinos smart contracts upload as?', 'WebAssembly (wasm)', ['Excel macros', 'Plain HTML', 'Python scripts'],
    'Contracts are written in a language like AssemblyScript or C++ and uploaded as WebAssembly.', 'tools/contract-audit/README.md'),
  q('upload-cost', 'mana', 'What decides the Mana it costs to upload a contract?', 'Mostly the size of its code', ['The contract\'s name', 'The day of the week', 'How many people will use it'],
    'Each byte of code costs disk and network Mana: the 64 KB BUN token took about 47 KOIN of Mana.', 'tools/chain-memory/facts/gotchas.json'),
  q('stuck-koin', 'safety', 'KOIN sent to an account that later became a sealed contract is...', 'Stuck there for good',
    ['Sent back after a day', 'Moved to the Koinos Fund', 'Turned into VHP'],
    'A sealed contract has no key to move KOIN out. Send only what the set-up needs.', 'tools/chain-memory/facts/gotchas.json'),
  q('kondor', 'basics', 'What is Kondor?', 'A browser wallet for Koinos', ['A Koinos block producer', 'A token on Koinos', 'A Koinos exchange'],
    'Kondor is a wallet in your browser. Koinos Tools pages connect to it to read your address and ask you to sign.', 'site/assets/wallet.js'),
  q('names', 'basics', 'What is an @name on Koinos?', 'A short name that points to an address', ['A new token', 'A password', 'A block producer'],
    'Names like @sam point to an address, so you can send to a name. Still check the address before big sends.', 'tools/names/README.md'),
  q('upgrade', 'safety', 'Can some Koinos contracts change their code after you start using them?', 'Yes, if their owner can upgrade them',
    ['No, never', 'Only on test chains', 'Only on Sundays'],
    'Some contracts can be upgraded. The upgrade watcher shows when a contract\'s code changed and who did it.', 'tools/upgrade-transparency/README.md'),
  q('lp-share', 'tokens', 'Adding coins to a pool on A Few Pools gives you...', 'A share of the pool\'s swap fees', ['A fixed salary', 'Free KOIN forever', 'Nothing at all'],
    'You get pool shares and a share of swap fees. Prices can move, so you may get back a different mix.', 'CLAUDE.md'),
  q('price-impact', 'tokens', 'You swap a lot of coins in a small pool. What happens to the price you get?', 'It gets worse the more you swap',
    ['It gets better', 'It stays exactly the same', 'The swap is free'],
    'A small pool moves a lot when you trade a lot. Check the pool depth before a big swap.', 'tools/pool-depth/README.md'),
  q('contracts-count', 'chain', 'About how many contracts had been uploaded to Koinos mainnet by December 2026?', 'About 1,700',
    ['About 17', 'About 1.7 million', 'Exactly 100'],
    'Chain memory counted 1,739 contracts and 3,062 uploads up to block 41,649,700.', 'docs/chain-memory/next-100.md'),
  q('lp-tokens', 'chain', 'Most "token-like" contracts on Koinos are actually...', 'Pool share tokens from KoinDX',
    ['Games', 'Copies of KOIN', 'Empty contracts'],
    'Of 973 token-like contracts, 664 are KoinDX pool share tokens.', 'docs/chain-memory/next-100.md'),
  q('public-data', 'basics', 'Who can see your Koinos balance and sends?', 'Anyone: the chain is public', ['Only you', 'Only the Koinos team', 'Nobody'],
    'Every balance and transaction is public. That is how these tools can read any address.', 'tools/wallet-history/README.md'),
  q('dry-run', 'chain', 'What does an app\'s "dry run" of a transaction do?', 'Tries it without sending, to see if it would work and its cost',
    ['Sends it twice', 'Deletes it', 'Sends it to a test chain'],
    'A dry run (broadcast false) shows the Mana a transaction would use and whether it would fail.', 'tools/chain-memory/facts/gotchas.json'),
  q('koincity', 'tokens', 'KoinCity closed. Can old stakes still be taken out?', 'Yes, on chain, with the KoinCity stakes page',
    ['No, they are lost', 'Only by emailing KoinCity', 'Only after 10 years'],
    'The contracts are still on chain, so leftover stakes can be viewed and withdrawn there.', 'tools/koincity-stakes/README.md'),
  q('free-tools', 'basics', 'What do Koinos Tools pages charge to use?', 'Nothing: they are free', ['1 KOIN per page', 'A monthly plan', 'A share of your swaps'],
    'Every tool is free and open source. You only pay your own Mana when you sign something.', 'README.md'),
  q('backup', 'safety', 'Where should your seed phrase backup live?', 'Offline, somewhere only you can reach', ['In a group chat', 'In a public GitHub repo', 'In an email to yourself with the subject "seed"'],
    'Keep it offline and private. Anyone who has it owns your coins.', 'CLAUDE.md'),
]);

const shuffle = (list, random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * The questions for one seed: `count` different questions, each with its 4 options shuffled.
 * Returns [{ id, topic, question, options: [{ text, right }], why, source }].
 */
export function dayQuestions(seed, { count = DAILY, bank = QUESTIONS } = {}) {
  if (!Number.isInteger(seed) || seed < 0) throw new TypeError('seed must be a whole number of at least 0');
  if (!Number.isInteger(count) || count < 1 || count > bank.length) throw new RangeError(`count must be 1 to ${bank.length}`);
  const random = seeded(seed);
  return shuffle(bank, random).slice(0, count).map((x) => ({
    id: x.id,
    topic: x.topic,
    question: x.question,
    options: shuffle([{ text: x.right, right: true }, ...x.wrong.map((text) => ({ text, right: false }))], random),
    why: x.why,
    source: x.source,
  }));
}

/** A link for a question's source: a repo file on GitHub, or the public page itself. */
export const sourceUrl = (source) => (/^https:\/\//.test(source) ? source : `https://github.com/bawcejawn/Koinos-Tools/blob/main/${source}`);

const dateOf = (seed) => {
  const s = String(seed);
  return /^20\d{6}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null;
};

/** The score: how many right, a plain line, and a share text with one square per question. */
export function result(answers, { seed } = {}) {
  const right = answers.filter(Boolean).length;
  const total = answers.length;
  const words = right === total ? 'Perfect! You know Koinos.'
    : right >= total - 1 ? 'Great! One more and it was perfect.'
      : right >= Math.ceil(total / 2) ? 'Good! Read the why lines and try again tomorrow.'
        : 'A start! Every why line teaches a habit. Come back tomorrow for five new ones.';
  const day = dateOf(seed);
  const title = day ? `Koinos trivia (${day})` : `Koinos trivia (set ${seed})`;
  const squares = answers.map((a) => (a ? '🟩' : '🟥')).join('');
  return { right, total, words, share: `${title}: ${right}/${total}\n${squares}\nhttps://bawcejawn.github.io/Koinos-Tools/trivia-daily/` };
}
