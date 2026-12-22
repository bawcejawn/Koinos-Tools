// Known contracts list (koinos-known-contracts/1): the name, project, address and code fingerprint of
// well-known Koinos contracts, so wallets and tools can label them and notice when their code changes.
// Spec: standards/known-contracts/README.md. The list: site/known-contracts/mainnet.json.
//
// No dependencies: runs in Node 22+ and in the browser. Reading the chain is READ ONLY
// (get_contract_metadata through the upgrade watcher's helper); nothing is signed or sent.

import { readContractState } from '../../upgrade-transparency/src/upgrades.js';

export const STANDARD = 'koinos-known-contracts/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const KINDS = Object.freeze(['pools', 'baskets', 'votes', 'router', 'order-book', 'staking', 'locks', 'token', 'name-service', 'other']);
export const SITE_URL = 'https://koinos-tools.pages.dev/known-contracts/mainnet.json';

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const SHA = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PLAIN = (max) => (v) => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= max && !/[<>\u0000-\u001f\u007f]/.test(v);
const isWeb = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** Every problem with a list, in plain words. An empty array means the list can be used. */
export function validateKnown(list) {
  const problems = [];
  if (!list || typeof list !== 'object' || Array.isArray(list)) return ['The list must be a JSON object.'];
  if (list.standard !== STANDARD) problems.push(`"standard" must be "${STANDARD}".`);
  if (!PLAIN(80)(list.name)) problems.push('"name" must be short plain text.');
  if (!PLAIN(40)(list.network)) problems.push('"network" must be short plain text, like "mainnet".');
  if (typeof list.chainId !== 'string' || !list.chainId) problems.push('"chainId" is missing.');
  if (!DAY.test(String(list.updated))) problems.push('"updated" must be a date like 2026-12-06.');
  if (!Array.isArray(list.contracts)) return [...problems, '"contracts" must be a list.'];
  const seen = new Set();
  list.contracts.forEach((c, i) => {
    const at = `contracts[${i}]`;
    if (!c || typeof c !== 'object') return problems.push(`${at} must be an object.`);
    if (!ADDRESS.test(String(c.address))) problems.push(`${at}.address is not a Koinos address.`);
    else if (seen.has(c.address)) problems.push(`${at}.address ${c.address} is listed twice.`);
    seen.add(c.address);
    if (!PLAIN(80)(c.name)) problems.push(`${at}.name must be short plain text.`);
    if (!PLAIN(60)(c.project)) problems.push(`${at}.project must be short plain text.`);
    if (!KINDS.includes(c.kind)) problems.push(`${at}.kind must be one of ${KINDS.join(', ')}.`);
    if (c.site !== undefined && !isWeb(c.site)) problems.push(`${at}.site must be an https address.`);
    if (c.codeSha256 !== null && !SHA.test(String(c.codeSha256))) problems.push(`${at}.codeSha256 must be 64 lowercase hex letters, or null.`);
    if (typeof c.updatesOften !== 'boolean') problems.push(`${at}.updatesOften must be true or false.`);
    if (!DAY.test(String(c.checked))) problems.push(`${at}.checked must be a date like 2026-12-06.`);
    if (c.note !== undefined && !PLAIN(200)(c.note)) problems.push(`${at}.note must be plain text (200 letters at most).`);
    for (const key of Object.keys(c)) {
      if (!['address', 'name', 'project', 'kind', 'site', 'codeSha256', 'updatesOften', 'checked', 'note'].includes(key)) problems.push(`${at} has an unknown field "${key}".`);
    }
  });
  return problems;
}

/** The entry for an address, or null. */
export function findKnown(list, address) {
  return list?.contracts?.find((c) => c.address === String(address ?? '').trim()) ?? null;
}

/** Contracts whose name, project or address contains the text (case ignored). */
export function searchKnown(list, text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return [...(list?.contracts ?? [])];
  return (list?.contracts ?? []).filter((c) => [c.name, c.project, c.address, c.kind].some((v) => String(v).toLowerCase().includes(t)));
}

/**
 * One entry against the chain now (state from readContractState). Returns
 * { status: 'same' | 'changed' | 'gone' | 'unchecked', text }.
 */
export function compareEntry(entry, state) {
  if (!state?.exists) return { status: 'gone', text: `${entry.name}: there is no contract at ${entry.address} on this chain.` };
  if (entry.codeSha256 === null) return { status: 'unchecked', text: `${entry.name}: no fingerprint in the list yet (chain has ${state.codeSha256}).` };
  if (state.codeSha256 === entry.codeSha256) return { status: 'same', text: `${entry.name}: same code as the list.` };
  return {
    status: 'changed',
    text: `${entry.name}: its code changed (list ${entry.codeSha256.slice(0, 12)}…, chain ${String(state.codeSha256).slice(0, 12)}…)${entry.updatesOften ? '. Its owner updates it often, so this is expected: update the list.' : '. Find out why before trusting it.'}`,
  };
}

/**
 * What a finished check says, as [line, kind]. results: compareEntry answers, or { status: 'error' } for a contract that
 * did not load. Only a full read can be good news, and a failed read is never called a difference.
 */
export function checkSummary(results) {
  const count = (...kinds) => results.filter((r) => kinds.includes(r.status)).length;
  const unread = count('error');
  const differ = count('changed', 'gone');
  const unchecked = count('unchecked');
  if (!results.length || unread === results.length) return ['Nothing was checked: the node did not answer. Check your internet, then try again in a minute.', 'bad'];
  const lines = [];
  if (differ) lines.push(`${differ} ${differ === 1 ? 'differs' : 'differ'} from the list (see below).`);
  else if (!unread && !unchecked) lines.push('every contract runs the listed code.');
  else lines.push(`${count('same')} of ${results.length} run the listed code.`);
  if (unchecked) lines.push(`${unchecked} ${unchecked === 1 ? 'has' : 'have'} no fingerprint in the list yet.`);
  if (unread) lines.push(`${unread} could not be read: check again in a minute.`);
  return [`${unread ? 'Not finished' : 'Done'}: ${lines.join(' ')} Nothing was signed or sent.`, unread || differ || unchecked ? '' : 'ok'];
}

/** Every entry against the chain. Returns [{ entry, status, text, codeSha256 }]. */
export async function recheck(url, list, options = {}) {
  const out = [];
  for (const entry of list.contracts) {
    try {
      const state = await readContractState(url, entry.address, options);
      out.push({ entry, codeSha256: state.codeSha256 ?? null, ...compareEntry(entry, state) });
    } catch (e) {
      out.push({ entry, codeSha256: null, status: 'error', text: `${entry.name}: could not read it (${String(e?.message ?? e).slice(0, 120)}).` });
    }
  }
  return out;
}
