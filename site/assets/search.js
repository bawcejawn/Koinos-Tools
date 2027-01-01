// Search in plain words, for the search box on every page, Home and the table of contents (site/assets/shell.js,
// contents.js). It used to look only for the exact letters in a tool's name and tagline, so "revoke approval", "send
// money" or "is this token a scam" found nothing. Now it knows the words people type (WORDS below), skips little words
// ("how do I"), forgives endings and one typo, and puts the best match first. Pure functions, no network.
// Commas are only for reading (and a dozen plain words in a row look like a seed phrase to our secret scan).
// A new live tool: add a line to WORDS (tests/search.test.js checks every live tool has one).

export const WORDS = Object.freeze({
  'local-chain': 'testnet test network docker practice chain fake coins devnet localhost simulator',
  'koilib-fixes': 'javascript library sdk timeout frozen stuck hang bug npm',
  allowances: 'approval approve unapprove permission revoke remove cancel access spend spender unlimited disconnect site app drain',
  'source-verification': 'verify verified code open source audit match bytecode trust github',
  'token-list': 'real fake token scam copy lookalike legit official coin list tokens address symbol logo',
  'twap-price': 'open price feed standard twap oracle average price manipulation fair feed',
  'swap-quote': 'shared swap and quote standard trade exchange dex best rate compare price quote koindx',
  'upgrade-transparency': 'upgrade transparency contract changed update owner admin upgradeable immutable locked sealed',
  'health-board': 'status down offline online outage is koinos working node nodes rpc api block producer producers public endpoint uptime',
  'fast-tx-research': 'nonce speed queue many transactions pending batch',
  'abi-registry': 'abi interface methods functions entry point',
  'tx-explainer': 'transaction id hash tx what happened explain decode receipt lookup',
  'wallet-scanner': 'safe safety check my wallet security risk risky scam drainer virus protect antivirus',
  'mana-calculator': 'fee fees gas cost how much rc free transaction recharge regenerate',
  'governance-tracker': 'vote voting proposal proposals dao upgrade protocol',
  'token-holders': 'holder rich list whale who owns supply distribution snapshot top wallets',
  names: 'nickname username domain ens kap handle register buy name @name',
  'wallet-history': 'my transactions activity past payments sent received statement log export csv',
  portfolio: 'balance balances my coins my tokens worth value net worth holdings money how much do i have dashboard',
  'address-book': 'contacts save friend poison poisoning wrong address check before sending recipient',
  airdrop: 'send many wallets bulk multisend mass distribute drop giveaway list csv multiple people',
  'token-launch': 'create make my own token coin, launch mint new meme memecoin, deploy tax build a coin',
  'sign-preview': 'simulate popup confirm before signing dapp warning snippet',
  'chain-memory': 'all contracts database index history explorer ai data dataset every contract',
  'burn-rewards': 'staking stake mining mine vhp vhc apr apy earn yield interest produce blocks proof of burn passive',
  'contract-diff': 'compare versions changed code difference upgrade',
  'token-lock': 'vesting vest stake staking pool lock liquidity team tokens timelock rewards locker',
  multisig: 'shared wallet two people joint account team safe treasury signers gnosis',
  escrow: 'otc p2p peer deal trade stranger safely person buy sell middleman',
  'dao-voting': 'vote voting governance proposal community token holders decide',
  raffle: 'giveaway lottery winner random draw pick prize contest secret santa bracket tournament',
  'airdrop-claims': 'claim free tokens airdrop my airdrops eligible unclaimed',
  'cross-chain-swap': 'bridge ethereum eth base bnb polygon bitcoin btc usdt usdc, other chain wrapped atomic metamask',
  'community-polls': 'poll vote voting survey question ask community',
  'koincity-stakes': 'koincity koin city old stake unstake withdraw leftover stuck claim',
  'liquidity-positions': 'lp pool share pools impermanent loss liquidity provider my pools fees earned',
  'known-contracts': 'official contract names identify who is this address label labels',
  'koin-usd-price': 'price chart dollar usd value koin worth market how much is koin cost exchange rate',
  'swap-links': 'swap trade buy sell exchange convert dex a few pools afp koindx token for koin',
  'pool-depth': 'liquidity tvl pools rug pull rugpull drain slippage volume deep',
  'token-report-card': 'is this token safe scam rug pull rugpull honeypot check legit grade score rating before i buy research audit coin good',
  'pay-links': 'payment request money invoice qr code pay someone get paid receive send money venmo paypal checkout donate merchant shop',
  'gift-links': 'gift present birthday send to someone with no wallet red packet surprise',
  'split-bill': 'share cost dinner friends group rent divide expense',
  'tip-jar': 'tip donate donation button support creator streamer website',
  'wallet-proof': 'prove ownership verify sign message signature proof my address',
  'contract-finder': 'search contract address find lookup id smart contract',
  'token-grades': 'all tokens ratings ranking best worst safest list scam tokens',
  'new-on-koinos': 'latest newest recent new tokens new coins just launched today',
  'contract-safety': 'mint pause freeze blacklist owner power rug contract safe audit',
  'official-links': 'website websites real site fake site phishing link url telegram discord twitter projects ecosystem',
  'report-scam': 'scammer fraud scammed warn phishing stole report thief',
  'predeploy-check': 'before upload deploy contract audit mistakes bugs lint checklist',
  'tax-report': 'taxes irs accounting capital gains csv spreadsheet export year accountant cost basis',
  'koinos-card': 'profile page business card bio linktree share my address link in bio',
  'which-wallet': 'wallet wallets which wallet kondor koin vault my koinos wallet choose best create new wallet get a wallet install download mobile app phone make account sign up start',
  'token-profile': 'logo picture my token info website update token image metadata list my token',
  'top-tokens': 'trending popular best tokens price market cap gainers losers movers ticker chart coins',
  'starter-app': 'template boilerplate example project build dapp begin new app react website',
  'code-cookbook': 'example code snippet snippets javascript transfer balance tutorial how to code koilib',
  'event-decoder': 'events logs decode protobuf',
  glossary: 'meaning define definition what is dictionary words terms explain beginner vhp mana nonce help, password seed phrase private key',
  'get-koin': 'buy koin purchase where to buy exchange bank card fiat dollars mexc coinbase binance onramp new beginner deposit',
  'this-week': 'news weekly summary recap stats statistics activity fund update',
  'connect-button-kit': 'connect wallet button login dapp kondor integrate',
  'mana-budget': 'game plays left mana dapp fee',
  'fair-game-helpers': 'random dice coin flip commit reveal rock paper scissors randomness',
  'game-kit': 'leaderboard streak badge check in daily scores high score contract build a game',
  'why-wont-it-send': 'transaction failed fail stuck pending error not working cannot send insufficient mana problem help wont send',
  'got-hacked': 'hacked stolen stole my coins lost scammed help emergency compromised seed phrase leaked drained gone',
  'weekly-challenge': 'goal community mission quest',
  'spot-the-fake': 'game learn scams quiz phishing practice family',
  'trivia-daily': 'quiz questions game learn',
  'koin-clicker': 'tap game cookie clicker',
  'streak-garden': 'plant flower game daily water',
  'boss-raid': 'monster fight game battle dragon',
  'word-of-the-block': 'wordle word puzzle game letters guess',
  'scavenger-hunt': 'treasure hunt clue puzzle game explore',
  'site-tour': 'how does this work start here help guide beginner tutorial new intro introduction learn',
  'egg-hunt': 'easter egg free tokens hidden prize game win',
  'installable-app': 'install app phone home screen android iphone ios download mobile pwa',
  'mana-sponsor': 'mana station free transactions gasless pay fees for users sponsor no koin out of mana need mana get mana borrow mana gas station refuel',
  'big-holder-moves': 'whale whales dump selling sell alert large transfers big wallets',
  'bug-bounty': 'reward security vulnerability earn hacker report a bug',
  'contract-playground': 'read contract call method try test query',
  'invoice-tracker': 'invoice bill business receipt receipts paid customer client freelancer billing',
  'sponsor-spots': 'advertise ad ads advertising promote my project marketing banner',
  'partner-links': 'recommended services other sites friends trusted exchanges tax software',
  'search-previews': 'seo google rss feed share picture sitemap',
  'proof-of-when': 'timestamp stamp file document notary copyright date prove existed',
  'classroom-pack': 'teacher school lesson kids teach students children class education',
  'vortex-exploit': 'hack bridge stolen exploit what happened vortex attack',
  'wallet-profile': 'look up a wallet address lookup who is this wallet explorer account search address',
  'dao-wallet': 'dao wallet a shared that pays out what holders vote for',
  'dot-domino': 'chain pop game one tap dots bubbles chain reaction challenge dare a friend beat my score fun',
  'gem-minute': 'merge game gems jewels diamond drop match join puzzle 60 seconds one minute challenge dare a friend beat my score fun',
  'think-alike': 'think alike game this or that would you rather quiz compatibility test match with a friend couple best friend pick fun',
  'copy-my-shot': 'copy my shot game trick shot ball hoop basketball bounce horse challenge dare a friend fun',
  'add-a-beat': 'add a beat music game song maker drums bass tap rhythm beat maker loop with friends send a song fun',
});

// Little words that say nothing about which tool ("koinos" is in every one).
const SKIP = new Set(('a an the my your our i me we you it its this that these those to of for on in at by with from and or is are was be am do does did can could '
  + 'will would should how what where when who which why want need like please some any koinos tool tools page show see get go out up if so just there here someone something').split(' '));

const split = (text) => String(text ?? '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9@]+/).filter(Boolean);

/** A word without its ending, so "voting", "votes" and "vote" are one word. Short words stay as they are. */
export function stem(word) {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && /(ss|sh|ch|x)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 4 && /([bdglmnprt])\1$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** The words of a query that say something. A query of only little words keeps them all. */
export function queryWords(query) {
  const all = split(query);
  const kept = all.filter((w) => !SKIP.has(w));
  return [...new Set((kept.length ? kept : all).map(stem))];
}

/** True when the words differ by one letter: one changed, missing, extra, or two swapped. */
export function oneTypo(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

// How well one typed word fits a list of words: the same word, the start of one (still typing), or one typo away.
function fit(word, list) {
  let best = 0;
  for (const w of list) {
    if (w === word) return 1;
    if (word.length >= 2 && w.startsWith(word)) best = Math.max(best, 0.7);
    else if (word.length >= 4 && w.length >= 5 && oneTypo(word, w)) best = Math.max(best, 0.4);
  }
  return best;
}

const stems = (text) => split(text).map(stem);

/**
 * The tools that fit a query, best first. A tool must fit every word that says something; when none does, the ones
 * that fit the most words are shown (at least half). `more` gives extra text per tool id (its group, its summary).
 */
export function rankTools(query, tools, more = () => '') {
  const words = queryWords(query);
  if (!words.length) return [];
  const typed = ` ${split(query).join(' ')} `;
  const scored = tools.map((t, order) => {
    const fields = [[stems(t.name), 10], [stems(WORDS[t.id]), 8], [stems(t.tagline), 5], [stems(more(t)), 2]];
    let score = 0;
    let fits = 0;
    let clear = 0; // words found in the name, our plain words or the tagline, not just somewhere in the summary
    for (const word of words) {
      const best = Math.max(...fields.map(([list, weight]) => fit(word, list) * weight));
      if (best > 0) fits += 1;
      if (best >= 3.5) clear += 1;
      score += best;
    }
    // The words side by side, as typed ("rug pull", "where to buy"), count more; a tool's own name counts most.
    if (typed.trim().includes(' ') && [t.name, WORDS[t.id], t.tagline].some((text) => ` ${split(text).join(' ')} `.includes(typed))) score += 8;
    if (` ${split(t.name).join(' ')} ` === typed) score += 30;
    return { t, order, score, fits, clear };
  });
  const most = Math.max(0, ...scored.map((s) => s.fits));
  if (most === 0 || most < words.length / 2) return [];
  return scored.filter((s) => s.fits === most && (most === words.length || s.clear >= words.length / 2)).sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.t);
}

/** True when a text fits every word of the query that says something (the table of contents hides the rest). */
export function fitsText(query, text) {
  const list = stems(text);
  return queryWords(query).every((word) => fit(word, list) > 0);
}
