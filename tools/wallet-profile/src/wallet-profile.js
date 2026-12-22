// Wallet profile: what the page shows, worked out from the chain. Runs in Node.js 22+ and in the browser.
// READ ONLY: chain reads go through the starter kit's client (tools/kit/src/chain-read.js), which refuses
// anything that writes. Contract answers are decoded with fixed code (readFields), never an ABI from the chain.
//
// What it finds for one address:
//  - KOIN, VHP and Mana now;
//  - whether the address makes blocks (blocks it signed show up in its own history);
//  - the Koinos Tools contracts it runs: contracts in its recent history (and the address itself) whose code is
//    one of our templates, and whose owner (read from the contract) is this address.
// Other tokens, pool shares and @names come from the portfolio, liquidity-positions and names tools (the page).

import { ADDRESS, addressBytes, base58Encode, readFields } from '../../kit/src/chain-read.js';

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
export const LIMITS = Object.freeze({ historyPages: 2, pageSize: 100, contracts: 20 });

// Koinos Tools templates that have an owner, by code fingerprint. A test checks each fingerprint against the
// tool's own TEMPLATE_CODE, so a new build of a template must be added here too.
// field: the owner's field number in the read function's answer; list: a list of owners (multisig).
export const TEMPLATES = Object.freeze([
  { sha: 'd4533ced21d504f6dc047e322b73fbef7b4d234311b181728f8ff4d7df821261', id: 'mana-sponsor', name: 'Mana Station', method: 'get_station_info', field: 3, page: 'mana-sponsor', param: 'station' },
  { sha: '4c1775f616ed8b2de28febea2054445c7dc56f5af76aefc6f8085c605ed2c9af', id: 'mana-sponsor', name: 'Mana Station', method: 'get_station_info', field: 3, page: 'mana-sponsor', param: 'station' },
  { sha: '09cda1df989c4732e8d399f362e7aa098d593e7a57ce6c13712cd72b342ff6d1', id: 'mana-sponsor', name: 'Mana Station', method: 'get_station_info', field: 3, page: 'mana-sponsor', param: 'station' },
  { sha: 'bc3ed99e6ed6f556aa962814537f2911816e0e8d80af73985c3c9181b06fcbd0', id: 'community-polls', name: 'Community poll', method: 'get_settings', field: 2, page: 'community-polls', param: 'poll' },
  { sha: 'dc52be2a3fa7cec9d7ef6afa755bef6600a47bd03018325d6a7f4b4d62ce6a1d', id: 'community-polls', name: 'Community poll', method: 'get_settings', field: 2, page: 'community-polls', param: 'poll' },
  { sha: '18e30f002a76c8db9f6accb9715343c7f7b45e78ccb191991dafd715c4c5320e', id: 'game-kit', name: 'Game kit', method: 'get_settings', field: 2, page: 'game-kit', param: 'game' },
  { sha: '3665d17f6ebfcf0e125f1d9d401d7f7bfc6ad2a902542a90103549c153e1a550', id: 'egg-hunt', name: 'Egg basket', method: 'get_settings', field: 2, page: 'egg-hunt', param: 'basket' },
  { sha: '6b1eac376a11a56eeb739cfdf3b5614a658a58a9ba50a8fc016b6c5b71efaf0d', id: 'multisig', name: '2-of-3 shared wallet', method: 'get_info', field: 3, list: true, page: 'multisig', param: 'wallet' },
]);
const BY_SHA = new Map(TEMPLATES.map((t) => [t.sha, t]));
export const templateOf = (sha) => BY_SHA.get(String(sha ?? '').toLowerCase()) ?? null;

/** A method's entry point: the first 4 bytes of sha256(name), as our contract builds number them. */
export async function entryOf(name) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(name)));
  return ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0;
}

/** The owner(s) a template contract names, read from the contract (fixed decoding). */
export async function ownersOf(reader, contract, template) {
  const bytes = await reader.readContract(contract, await entryOf(template.method));
  const values = readFields(bytes)[template.field] ?? [];
  const out = [];
  for (const v of values) if (v instanceof Uint8Array && v.length === 25) out.push(base58Encode(v));
  return template.list ? out : out.slice(0, 1);
}

/**
 * From history items (wallet-history's readEntry): contracts this address called or uploaded, newest first, and
 * how many blocks it signed. Pure.
 */
export function readActivity(items, address) {
  const contracts = [];
  const seen = new Set();
  let blocks = 0;
  let lastBlockTime = null;
  for (const item of items ?? []) {
    if (item?.kind === 'block' && item.producer === address) {
      blocks += 1;
      if (item.time && (lastBlockTime === null || item.time > lastBlockTime)) lastBlockTime = item.time;
    }
    if (item?.kind !== 'tx') continue;
    for (const op of item.operations ?? []) {
      const c = op?.contract;
      if ((op.kind === 'call' || op.kind === 'upload') && ADDRESS.test(String(c ?? '')) && !seen.has(c)) {
        seen.add(c);
        contracts.push(c);
      }
    }
  }
  return { contracts, blocks, lastBlockTime };
}

/**
 * The Koinos Tools contracts `address` runs, among `candidates` (contract addresses; the address itself is always
 * checked first). Returns { owned: [{ contract, template, owners, self }], problems, checked }.
 */
export async function findOwned(reader, address, candidates, { limit = LIMITS.contracts } = {}) {
  const owned = [];
  const problems = [];
  const list = [...new Set([address, ...candidates])].slice(0, limit + 1);
  for (const contract of list) {
    try {
      const code = await reader.contractCode(contract);
      if (!code.exists) continue;
      const template = templateOf(code.codeSha256);
      if (!template) continue;
      const owners = await ownersOf(reader, contract, template);
      if (owners.includes(address)) owned.push({ contract, template, owners, self: contract === address });
    } catch (e) {
      problems.push(`${contract}: ${String(e?.message ?? e).slice(0, 120)}`);
    }
  }
  return { owned, problems, checked: list.length };
}

/**
 * The profile's chain part for one address. reader: createReader(...) from the kit. history: an async
 * (before) => { items, next } (wallet-history's readHistoryPage bound to a node), or null when there is none.
 * Returns { address, isContract, template, koin, vhp, mana, activity, owned, notes }.
 */
export async function readProfile(reader, address, { history = null, pages = LIMITS.historyPages, koin = reader.koin ?? KOIN, vhp = reader.network === 'mainnet' ? VHP : null } = {}) {
  await addressBytes(address); // a plain-words error for a typo, before any request
  const who = String(address).trim();
  const notes = [];
  const [koinBalance, vhpBalance, mana, code] = await Promise.all([
    koin ? reader.balanceOf(koin, who).catch(() => null) : null,
    vhp ? reader.balanceOf(vhp, who).catch(() => null) : null,
    reader.accountRc(who),
    reader.contractCode(who),
  ]);
  if (koinBalance === null || (vhp && vhpBalance === null)) notes.push('The KOIN or VHP balance could not be read: try again.');
  const items = [];
  if (history) {
    let before = null;
    try {
      for (let p = 0; p < pages; p += 1) {
        const page = await history(before);
        items.push(...page.items);
        if (page.next === null) break;
        before = page.next;
        if (p === pages - 1) notes.push(`Only the newest ${items.length} history entries were read to find its contracts.`);
      }
    } catch (e) {
      notes.push(`Its history could not be read (${String(e?.message ?? e).slice(0, 120)}), so contracts it runs may be missing.`);
    }
  } else {
    notes.push('No wallet history here, so only the address itself was checked for contracts.');
  }
  const activity = readActivity(items, who);
  const found = await findOwned(reader, who, activity.contracts);
  if (found.problems.length) notes.push(`${found.problems.length} contract${found.problems.length === 1 ? '' : 's'} could not be read.`);
  return {
    address: who,
    isContract: Boolean(code?.exists),
    template: code?.exists ? templateOf(code.codeSha256) : null,
    koin: koinBalance, vhp: vhpBalance, mana,
    activity,
    owned: found.owned,
    notes,
  };
}

/** A link to a tool page for a contract (relative to the site root). */
export function manageLink(template, contract) {
  return `${template.page}/?${template.param}=${encodeURIComponent(contract)}`;
}

/** One sentence a stranger could say about this wallet. holds: the KOIN amount in words, or null when it did not load. Pure. */
export function profileSentence(profile, { holds = null, producer = false } = {}) {
  const who = profile.isContract ? `This contract${profile.template ? ` (${profile.template.name})` : ''}` : 'This wallet';
  const n = (profile.owned ?? []).length;
  const parts = [
    holds === null ? '' : holds === '0' ? 'holds no KOIN' : `holds ${holds} KOIN`,
    profile.activity?.blocks > 0 ? 'has made blocks' : producer ? 'is a known block producer' : '',
    n ? `runs ${n} contract${n === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  if (!parts.length) return `${who}'s KOIN did not load. Try again in a minute.`;
  const last = parts.pop();
  return `${who} ${parts.length ? `${parts.join(', ')} and ` : ''}${last}.`;
}

/**
 * The page's buttons, by who is looking: the connected owner gets actions, everyone else read-only links.
 * profile: readProfile's answer (producer: true when a producer list names it). Pure.
 * Returns [{ section, label, href, owner }]; owner = only shown to the wallet itself.
 */
export function profileActions(profile, { viewer = null } = {}) {
  const me = Boolean(viewer && viewer === profile.address);
  const a = encodeURIComponent(profile.address);
  const out = [];
  const add = (section, label, href, ownerOnly = false) => { if (!ownerOnly || me) out.push({ section, label, href, owner: ownerOnly }); };
  add('balance', 'Everything it holds, with prices', `portfolio/?address=${a}`);
  add('balance', 'Its history', `wallet-history/?address=${a}`);
  add('balance', 'Make a Pay me link', 'pay-links/', true);
  add('balance', 'Who may spend my tokens', `allowances/?address=${a}`, true);
  add('balance', 'Why won\'t my send go through?', `why-wont-it-send/?address=${a}`, true);
  add('pools', 'Pool shares in detail', `liquidity-positions/?address=${a}`);
  add('names', me ? 'Get an @name' : 'Look up an @name', 'names/');
  add('names', 'My Koinos card to share', 'koinos-card/', true);
  for (const o of profile.owned ?? []) add('contracts', `${me ? 'Manage' : 'Open'}: ${o.template.name}`, manageLink(o.template, o.contract));
  if (profile.activity?.blocks > 0 || profile.producer) add('producer', 'Producer card', `health-board/?producer=${a}`);
  add('safety', 'Safety check of this address', `address-book/?address=${a}&check=1#target`);
  return out;
}
