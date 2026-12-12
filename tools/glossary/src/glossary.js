// Plain-word glossary (roadmap item 106): every Koinos word a beginner meets, one short sentence each, with a
// picture (an emoji) and, where there is one, the tool on this site that shows it for real.
// No network, no dependencies: Node.js 22+ and browsers. Pages show every word with textContent only.

export const TOPICS = Object.freeze({
  basics: 'The basics',
  wallet: 'Your wallet',
  safety: 'Staying safe',
  tokens: 'Tokens and trading',
  chain: 'How the chain works',
  build: 'For builders',
});

// { id, word, also (other names), pic, topic, says (one sentence, at most 30 words), tool (a page on this site) }
export const WORDS = Object.freeze([
  // The basics
  { id: 'koinos', word: 'Koinos', pic: '🌐', topic: 'basics', says: 'A public blockchain where using apps costs no fees: you hold KOIN to get Mana instead of paying for each action.' },
  { id: 'koin', word: 'KOIN', pic: '🪙', topic: 'basics', says: 'The main coin of Koinos. Holding it gives you Mana, and it can be sent, swapped or burned for VHP.', tool: 'portfolio' },
  { id: 'mana', word: 'Mana', also: ['resource credits', 'RC'], pic: '⚡', topic: 'basics', says: 'The energy your KOIN gives you to make transactions. Using it costs no KOIN, and it refills by itself in about 5 days.', tool: 'mana-calculator' },
  { id: 'fee', word: 'Fees', pic: '🆓', topic: 'basics', says: 'Koinos has no transaction fees. Each action uses a little Mana instead, which comes back over time.', tool: 'mana-calculator' },
  { id: 'satoshi', word: 'Smallest unit', also: ['satoshi'], pic: '🔬', topic: 'basics', says: 'KOIN has 8 decimals: 1 KOIN is 100,000,000 of its smallest units. Apps count in these units behind the scenes.' },
  { id: 'mainnet', word: 'Mainnet', also: ['testnet', 'test chain'], pic: '🏙️', topic: 'basics', says: 'The real Koinos chain, where coins have value. A test chain is a practice copy where nothing is real.', tool: 'local-chain' },
  { id: 'explorer', word: 'Explorer', pic: '🔭', topic: 'basics', says: 'A website that shows every block, transaction and address on the chain, like KoinosScan.', tool: 'tx-explainer' },

  // Your wallet
  { id: 'wallet', word: 'Wallet', also: ['Kondor', 'Koin Vault'], pic: '👛', topic: 'wallet', says: 'The app that keeps your key and signs for you, like Kondor or Koin Vault. Your coins live on the chain, not in the app.', tool: 'portfolio' },
  { id: 'address', word: 'Address', pic: '🏷️', topic: 'wallet', says: 'Your public account number. It starts with 1 and is safe to share, like an email address for coins.', tool: 'address-book' },
  { id: 'private-key', word: 'Private key', pic: '🔑', topic: 'wallet', says: 'The secret that controls your address. Anyone who has it can take everything. Never type it into a website or share it.' },
  { id: 'seed-phrase', word: 'Seed phrase', also: ['recovery phrase'], pic: '📜', topic: 'wallet', says: 'Twelve or more words that rebuild your wallet and all its keys. Write it on paper, keep it offline, show it to nobody.' },
  { id: 'sign', word: 'Sign', also: ['signature'], pic: '✍️', topic: 'wallet', says: 'Your wallet uses your key to approve one exact transaction. Read what it does before you press Sign.', tool: 'sign-preview' },
  { id: 'name', word: '@name', also: ['nickname'], pic: '📛', topic: 'wallet', says: 'A short name that points to an address, like @sam. Anyone can make one, so always check the address it points to.', tool: 'names' },
  { id: 'history', word: 'Wallet history', pic: '🧾', topic: 'wallet', says: 'The list of everything an address sent, received and signed, read from the chain.', tool: 'wallet-history' },

  // Staying safe
  { id: 'allowance', word: 'Allowance', also: ['approval', 'approve'], pic: '🔓', topic: 'safety', says: 'Permission you give an app to move some of your tokens later without asking. It stays until you cancel it.', tool: 'allowances' },
  { id: 'unlimited', word: 'Unlimited allowance', pic: '♾️', topic: 'safety', says: 'An allowance with no limit: that app can take all of that token. Cancel it when you stop using the app.', tool: 'allowances' },
  { id: 'look-alike', word: 'Look-alike token', also: ['fake token', 'copycat'], pic: '🎭', topic: 'safety', says: 'A token with the same name or symbol as a real one but a different address. Trust the address, never the name.', tool: 'token-list' },
  { id: 'poisoning', word: 'Address poisoning', pic: '☠️', topic: 'safety', says: 'A scammer sends you a tiny amount from an address that starts and ends like a friend\'s, hoping you copy it from your history.', tool: 'address-book' },
  { id: 'drainer', word: 'Drainer', pic: '🕳️', topic: 'safety', says: 'A fake site or contract that tricks you into signing an approval, then takes your coins.', tool: 'wallet-scanner' },
  { id: 'phishing', word: 'Phishing', pic: '🎣', topic: 'safety', says: 'A fake website or message made to look real, to get your key, seed phrase or signature.', tool: 'wallet-scanner' },
  { id: 'verified', word: 'Verified', pic: '✅', topic: 'safety', says: 'Checked by us: for a token, that it is the real one; for a contract, that its code matches its published source.', tool: 'source-verification' },

  // Tokens and trading
  { id: 'token', word: 'Token', pic: '🎟️', topic: 'tokens', says: 'A coin made by a contract on Koinos. Anyone can make one, so check who made it and what its code can do.', tool: 'token-report-card' },
  { id: 'kcs4', word: 'KCS-4', pic: '📐', topic: 'tokens', says: 'The common rulebook for Koinos tokens: balances, sending and allowances work the same way in every wallet and app.', tool: 'token-list' },
  { id: 'pool', word: 'Liquidity pool', also: ['pool', 'pair'], pic: '🏊', topic: 'tokens', says: 'Two tokens held together by a contract so anyone can swap one for the other, like on A Few Pools.', tool: 'pool-depth' },
  { id: 'lp-share', word: 'Pool share', also: ['LP token'], pic: '🧩', topic: 'tokens', says: 'What you get for adding tokens to a pool: your part of it, which also gets a share of swap fees.', tool: 'liquidity-positions' },
  { id: 'swap', word: 'Swap', pic: '🔄', topic: 'tokens', says: 'Trading one token for another through a pool, in one transaction you sign.', tool: 'swap-links' },
  { id: 'slippage', word: 'Slippage', also: ['price impact'], pic: '🛝', topic: 'tokens', says: 'How much worse the price gets because your swap is big for the pool, or the price moved before it landed.', tool: 'swap-quote' },
  { id: 'airdrop', word: 'Airdrop', also: ['claim'], pic: '🪂', topic: 'tokens', says: 'Free tokens given to many wallets, sent directly or claimed by each person. Never pay or share a key to claim one.', tool: 'airdrop-claims' },
  { id: 'escrow', word: 'Escrow', pic: '🤝', topic: 'tokens', says: 'A contract that holds both sides of a trade and swaps them only when both are in, so neither side can cheat.', tool: 'escrow' },
  { id: 'multisig', word: 'Multisig', pic: '👥', topic: 'tokens', says: 'A shared wallet that needs more than one person to sign, like 2 of 3, before coins move.', tool: 'multisig' },
  { id: 'lock', word: 'Token lock', also: ['vesting', 'staking'], pic: '🔒', topic: 'tokens', says: 'A contract that holds tokens until a date, so holders can see a team cannot sell them early.', tool: 'token-lock' },

  // How the chain works
  { id: 'block', word: 'Block', pic: '🧱', topic: 'chain', says: 'A bundle of transactions added to the chain every few seconds. Each block points to the one before it.', tool: 'this-week' },
  { id: 'transaction', word: 'Transaction', pic: '📨', topic: 'chain', says: 'One signed message to the chain that does one or more actions, like sending KOIN and approving a swap.', tool: 'tx-explainer' },
  { id: 'operation', word: 'Operation', pic: '⚙️', topic: 'chain', says: 'One action inside a transaction. A transaction with several operations either does them all or none.', tool: 'tx-explainer' },
  { id: 'irreversible', word: 'Irreversible', pic: '🪨', topic: 'chain', says: 'A block old enough that it can never be undone. Big payments are safest to count once they are irreversible.' },
  { id: 'node', word: 'Node', also: ['RPC', 'API'], pic: '🖥️', topic: 'chain', says: 'A computer that keeps a copy of the chain and answers apps\' questions, like api.koinos.io.', tool: 'health-board' },
  { id: 'vhp', word: 'VHP', also: ['virtual hash power'], pic: '🔥', topic: 'chain', says: 'What you get by burning KOIN. Block producers use VHP to make blocks and get new KOIN as a reward.', tool: 'burn-rewards' },
  { id: 'burn', word: 'Burn', pic: '♨️', topic: 'chain', says: 'Turning KOIN into VHP to help produce blocks. It is one way: you cannot simply turn VHP back into KOIN.', tool: 'burn-rewards' },
  { id: 'producer', word: 'Block producer', pic: '🏭', topic: 'chain', says: 'Someone who holds VHP and runs a node that makes blocks, and gets new KOIN for each block.', tool: 'health-board' },
  { id: 'governance', word: 'Governance', also: ['proposal'], pic: '🗳️', topic: 'chain', says: 'How Koinos changes its own rules: a proposal passes when enough block producers vote for it in their blocks.', tool: 'governance' },
  { id: 'system-contract', word: 'System contract', pic: '🏛️', topic: 'chain', says: 'A contract that is part of Koinos itself, like KOIN, VHP, burning and governance.', tool: 'known-contracts' },

  // For builders
  { id: 'contract', word: 'Smart contract', also: ['contract'], pic: '📦', topic: 'build', says: 'A program stored on the chain that anyone can call. Tokens, pools and games are all contracts.', tool: 'contract-finder' },
  { id: 'upgrade', word: 'Upgrade', pic: '🛠️', topic: 'build', says: 'Replacing a contract\'s code at the same address. Unless it is locked, whoever holds its key can change what it does.', tool: 'upgrade-transparency' },
  { id: 'authority', word: 'Authority', also: ['authorize'], pic: '🛡️', topic: 'build', says: 'A contract\'s own rule for who may act for it. Smart wallets use it to add rules like spending limits.', tool: 'contract-diff' },
  { id: 'abi', word: 'ABI', pic: '🗺️', topic: 'build', says: 'The map of a contract\'s functions and their inputs, so apps know how to call it.', tool: 'abi-registry' },
  { id: 'event', word: 'Event', pic: '🔔', topic: 'build', says: 'A note a contract writes when something happens, like "transfer" or "approve". Apps and alerts read them.', tool: 'event-recipes' },
  { id: 'nonce', word: 'Nonce', pic: '🔢', topic: 'build', says: 'A counter in each transaction, so the same signed transaction can never be used twice.', tool: 'fast-tx-research' },
  { id: 'dry-run', word: 'Dry run', pic: '🧪', topic: 'build', says: 'Trying a transaction on a node without putting it in a block, to see what it would do and how much Mana it needs.', tool: 'koilib-fixes' },
]);

// Lower case, no accents or marks, for searching.
const fold = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9@ -]/g, '').trim();

/** Problems with the word list ([] when it is fine). livePages: the page ids that are live on this site. */
export function checkWords(words = WORDS, livePages = null) {
  const problems = [];
  const ids = new Set();
  const names = new Set();
  for (const w of words) {
    if (!/^[a-z0-9-]{2,30}$/.test(w.id ?? '')) problems.push(`bad id ${w.id}`);
    if (ids.has(w.id)) problems.push(`id twice: ${w.id}`);
    ids.add(w.id);
    if (names.has(fold(w.word))) problems.push(`word twice: ${w.word}`);
    names.add(fold(w.word));
    if (!TOPICS[w.topic]) problems.push(`${w.id}: unknown topic ${w.topic}`);
    if (!w.pic || [...w.pic].length > 3) problems.push(`${w.id}: one picture (emoji) please`);
    const n = String(w.says ?? '').split(/\s+/).filter(Boolean).length;
    if (n < 6 || n > 30) problems.push(`${w.id}: ${n} words (6 to 30)`);
    if (!/[.!?]$/.test(w.says ?? '')) problems.push(`${w.id}: end the sentence`);
    if (w.tool !== undefined && !/^[a-z0-9-]+$/.test(w.tool)) problems.push(`${w.id}: bad tool ${w.tool}`);
    if (w.tool !== undefined && livePages && !livePages.has(w.tool)) problems.push(`${w.id}: ${w.tool} is not a live page`);
  }
  return problems;
}

/** The words that match what a person typed (word, other names or sentence), best first; and in a topic, if given. */
export function findWords(query, { topic = null, words = WORDS } = {}) {
  const q = fold(query);
  const inTopic = words.filter((w) => !topic || w.topic === topic);
  if (!q) return [...inTopic].sort((a, b) => a.word.localeCompare(b.word));
  const score = (w) => {
    const names = [w.word, ...(w.also ?? [])].map(fold);
    if (names.some((n) => n === q)) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (names.some((n) => n.includes(q))) return 2;
    if (fold(w.says).includes(q)) return 3;
    return 9;
  };
  return inTopic.map((w) => [score(w), w]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1].word.localeCompare(b[1].word)).map(([, w]) => w);
}

/** One word by its id (for links like glossary/#mana), or null. */
export function wordById(id, words = WORDS) {
  return words.find((w) => w.id === id) ?? null;
}

/**
 * Upgrade pass (2026-12-11): a word's sentence split into plain text and links to other words it mentions
 * (the first time each, whole words only, never itself). Returns [string | { id, text }].
 */
export function linkWords(text, selfId, words = WORDS) {
  const names = [];
  for (const w of words) {
    if (w.id === selfId) continue;
    for (const n of [w.word, ...(w.also ?? [])]) if (n && n.length > 2) names.push({ id: w.id, name: n });
  }
  names.sort((a, b) => b.name.length - a.name.length); // "Mana sponsor" before "Mana"
  const parts = [];
  const used = new Set();
  let rest = String(text ?? '');
  while (rest) {
    let best = null;
    for (const n of names) {
      if (used.has(n.id)) continue;
      const m = new RegExp(`(^|[^\\p{L}\\p{N}])(${n.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}\\p{N}])`, 'iu').exec(rest);
      if (m && (!best || m.index + m[1].length < best.at)) best = { at: m.index + m[1].length, len: m[2].length, id: n.id };
    }
    if (!best) { parts.push(rest); break; }
    if (best.at) parts.push(rest.slice(0, best.at));
    parts.push({ id: best.id, text: rest.slice(best.at, best.at + best.len) });
    used.add(best.id);
    rest = rest.slice(best.at + best.len);
  }
  return parts;
}
