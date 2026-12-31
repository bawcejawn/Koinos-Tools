// What a contract's code lets someone do, in plain words, from the functions found in its code
// (see wasm.js) and the switches set when it was uploaded. Shared by Node and the browser.
//
// A "power" is a group of function names that mean the same kind of control. Each one has a level:
//   watch  = someone may be able to take or freeze value, or change the rules after you buy;
//   note   = worth knowing, normal for this kind of contract;
// and a plain sentence. Names are only a sign: a function called mint may be locked away from
// everybody. Where the code's own error messages say who may call it, that is shown too.

export const POWERS = Object.freeze([
  { id: 'mint', level: 'watch', names: ['mint', 'mint_to', 'mint_tokens', 'admin_mint', 'owner_mint'],
    words: 'Can create new coins (more supply).', tokenOnly: true },
  { id: 'owner', level: 'note', names: ['owner', 'get_owner', 'set_owner', 'transfer_ownership', 'change_owner', 'update_owner', 'set_admin', 'get_admin', 'admin', 'renounce_ownership', 'accept_ownership'],
    words: 'Has an owner (an address with special powers).' },
  { id: 'pause', level: 'watch', names: ['pause', 'unpause', 'set_paused', 'set_pause', 'paused', 'freeze', 'unfreeze', 'set_frozen', 'halt'],
    words: 'Can be paused or frozen.' },
  { id: 'block', level: 'watch', names: ['blacklist', 'add_blacklist', 'add_to_blacklist', 'remove_from_blacklist', 'set_blacklist', 'blocklist', 'add_blocklist', 'ban', 'unban', 'block_address'],
    words: 'Can block wallets.' },
  { id: 'allowlist', level: 'note', names: ['whitelist', 'add_whitelist', 'set_whitelist', 'add_to_whitelist', 'set_allowlist'],
    words: 'Keeps a list of wallets allowed to do some things (like an NFT mint list).' },
  { id: 'fees', level: 'note', names: ['set_fee', 'set_fees', 'fee', 'fees', 'get_fee', 'get_fees', 'set_tax', 'set_taxes', 'tax', 'get_tax', 'get_taxes', 'set_buy_tax', 'set_sell_tax', 'set_fee_address', 'set_fee_to', 'fee_to'],
    words: 'Takes a fee or tax, and someone may be able to change it.' },
  { id: 'withdraw', level: 'note', names: ['withdraw', 'withdraw_all', 'emergency_withdraw', 'sweep', 'rescue', 'rescue_tokens', 'recover', 'recover_tokens', 'drain', 'collect', 'claim_fees', 'withdraw_fees'],
    words: 'Has a way to take coins out of the contract.' },
  { id: 'metadata', level: 'note', names: ['set_metadata', 'set_info', 'set_name', 'set_symbol', 'update_metadata', 'set_uri', 'set_token_uri'],
    words: 'Its name, picture or details can be changed after launch.' },
  { id: 'burn', level: 'note', names: ['burn', 'burn_from'],
    words: 'Coins can be burned (destroyed).', tokenOnly: true },
]);

// Words in the code's own error messages that tell who may use a power.
export const GUARD_WORDS = Object.freeze([
  [/not authorized by (the )?owner|owner has not authorized|only (the )?owner|caller is not (the )?owner|not the owner/i, 'owner'],
  [/governance/i, 'governance'],
  [/not authorized by the community|community/i, 'community'],
  [/only (the )?admin|not (an )?admin/i, 'admin'],
]);

// Functions every token has: never counted as hidden.
export const TOKEN_BASICS = Object.freeze(['name', 'symbol', 'decimals', 'total_supply', 'balance_of', 'transfer', 'get_info', 'allowance', 'approve', 'get_allowances']);

export function powerNames() {
  return [...new Set(POWERS.flatMap((p) => p.names))];
}

export function guardsIn(texts = []) {
  const found = new Set();
  for (const t of texts) for (const [re, who] of GUARD_WORDS) if (re.test(t)) found.add(who);
  return [...found];
}

// Hand-checked facts about a family's code (tools/contract-audit/data/notes.json "facts"), read from its
// wasm by hand, each with the error message or missing function that proves it:
//   mint: 'once'   its mint works only while the supply is 0, so once coins exist nobody can make more;
//   mint: 'claims' its mint always fails: coins are made only when a wallet claims one of its fixed airdrops;
//   mint: 'chain' its mint answers only Koinos system code (kernel mode), like KOIN's: block rewards, and the KOIN claim;
//   info: 'once'   its name and details can be set only once;
//   taxes: 'none'  its transfer moves the full amount: no fee or tax;
//   upgrade: 'never' nobody can replace its code (checked by hand, see NO_AUTHORIZE).
export const FACTS = Object.freeze({ mint: ['once', 'claims', 'chain'], info: ['once'], taxes: ['none'], upgrade: ['never'] });

// A contract uploaded with the "authorizes upload" switch asks its own authorize function before any new
// code is put at its address. A code that has no authorize function can never say yes, so its code can
// never be replaced. (The AssemblyScript SDK ends an unknown function with an error.)
export const NO_AUTHORIZE = 'No one can replace its code: the chain asks its own authorize function before any upload, and its code has none.';
// The code has an authorize function, but it was read by hand and refuses every upload (facts.upgrade 'never').
export const REFUSES_UPLOADS = 'No one can replace its code: the chain asks its own authorize function before any upload, and once set up it always says no.';

// The powers a family's code has. methods: names found in the code. isToken: it answers like a token.
// facts: hand-checked facts (FACTS). answered: functions the code itself answers (to see a missing authorize).
export function powersOf({ methods = [], isToken = false, switches = {}, upgraded = 0, members = 1, texts = [], system = false, kind = null, facts = {}, answered = null }) {
  const have = new Set(methods);
  const out = [];
  for (const p of POWERS) {
    if (p.tokenOnly && !isToken) continue;
    const hit = p.names.filter((n) => have.has(n));
    if (!hit.length) continue;
    const power = { id: p.id, level: p.level, words: p.words, functions: hit };
    if (p.id === 'mint' && kind === 'pair') Object.assign(power, { level: 'note', words: 'Makes new pool shares when people add liquidity (normal for a pool).' });
    if (p.id === 'mint' && kind === 'nft') power.words = 'Can create new NFTs in this collection.';
    if (p.id === 'burn' && kind === 'pair') power.words = 'Pool shares are burned when people take their liquidity out.';
    if (p.id === 'mint' && facts.mint === 'once') Object.assign(power, { level: 'note', words: 'Made its coins once, at launch: its code refuses to mint again once any coins exist.' });
    if (p.id === 'mint' && facts.mint === 'claims') Object.assign(power, { level: 'note', words: 'Nobody can mint at will: its mint always fails, and coins are made only when a wallet claims one of its fixed airdrops.' });
    if (p.id === 'mint' && facts.mint === 'chain') Object.assign(power, { level: 'note', words: 'No person can make coins directly: its mint answers only Koinos system code, such as block rewards and the KOIN claim.' });
    if (p.id === 'metadata' && facts.info === 'once') power.words = 'Its name and details can be set only once, and then never changed.';
    out.push(power);
  }
  // Only when the code could be read: an empty list means we know nothing, not that authorize is missing.
  const noAuthorize = Boolean(switches.authorizesUploadContract && answered?.length && !answered.includes('authorize'));
  if (system) {
    out.push({ id: 'system-upgrade', level: 'note', words: 'A Koinos system contract: only a governance vote of the block producers can replace its code.', functions: [] });
  } else if (facts.upgrade === 'never' || noAuthorize) {
    out.push({ id: 'no-upgrade', level: 'note', words: noAuthorize || !answered?.includes('authorize') ? NO_AUTHORIZE : REFUSES_UPLOADS, functions: [] });
  } else if (switches.authorizesUploadContract) {
    out.push({ id: 'self-upgrade', level: 'note', words: 'The contract itself decides who may replace its code.', functions: [] });
  } else {
    out.push({ id: 'key-upgrade', level: 'note', words: "Whoever holds the contract's own key can replace its code.", functions: [] });
  }
  if (!system && (switches.authorizesCallContract || switches.authorizesTransactionApplication)) {
    out.push({ id: 'smart-wallet', level: 'note', words: 'Its own code, not just a key, approves what this address does.', functions: [] });
  }
  if (upgraded > 0) {
    out.push({ id: 'upgraded', level: 'note', words: members > 1 ? `${upgraded} of these contracts had their code replaced at least once.` : 'Its code was replaced at least once.', functions: [] });
  }
  const guards = guardsIn(texts);
  return { powers: out, guards };
}

// Names whose power is "watch": they stay hidden findings even inside a self-approving contract.
export const WATCH_NAMES = Object.freeze(POWERS.filter((p) => p.level === 'watch').flatMap((p) => p.names));

// The family's overall level: 'unknown' when no function could be read; 'watch' for a watch power,
// functions its own ABI leaves out, or function numbers nobody can name; otherwise 'note'.
export function levelOf({ powers, hidden = [], unnamed = 0, readable = true }) {
  if (!readable) return 'unknown';
  if (hidden.length || unnamed > 0 || powers.some((p) => p.level === 'watch')) return 'watch';
  return 'note';
}
