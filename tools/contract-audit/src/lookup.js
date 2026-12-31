// Reads site/known-contracts/code-audit.json (koinos-code-audit/1) for pages and other tools: checks the
// file, finds the code family of an address or a code fingerprint, and says what the code can do in
// plain words. No dependencies, no network: Node 22+ and browsers. Everything here is plain text; pages
// show it with textContent only.

export const STANDARD = 'koinos-code-audit/1';
export const SITE_PATH = 'known-contracts/code-audit.json';
export const SEALED_STANDARD = 'koinos-sealed-codes/1';
export const KINDS = Object.freeze(['system', 'token', 'pair', 'nft', 'name-service', 'dex', 'pool', 'staking', 'lock', 'smart-wallet', 'wallet-module', 'mana', 'game', 'contract']);
export const CONFIDENCE = Object.freeze(['known', 'likely', 'unknown']);
const SHA = /^[0-9a-f]{64}$/;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Hand-checked facts a family may carry (the same as FACTS in powers.js).
const FACT_VALUES = Object.freeze({ mint: ['once', 'claims', 'chain'], info: ['once'], taxes: ['none'], upgrade: ['never'] });

/** Read by hand from this code: its mint works only while no coins exist, so once supply > 0 nobody can mint. */
export const mintsOnce = (f) => f?.facts?.mint === 'once';
/** Its mint always fails: coins come only from claims of its fixed airdrops (read by hand). */
export const mintsByClaims = (f) => f?.facts?.mint === 'claims';
/** Its mint answers only Koinos system code (block rewards, the KOIN claim), never a person directly (read by hand). */
export const mintsByChain = (f) => f?.facts?.mint === 'chain';
/** Our read of the whole chain covers this address on this code, so its set-up is known. */
export const setUpSeen = (f, address) => Boolean(address && f?.upgraded === 0 && (f.addresses ?? []).includes(address));
/** Its transfer takes no tax (read by hand). */
export const noTaxes = (f) => f?.facts?.taxes === 'none';
/** Nobody can ever replace its code: checked by hand, or it asks its own authorize and has none. */
export const neverUpgrades = (f) => Boolean(f?.codeRead && (f.powers ?? []).some((p) => p.id === 'no-upgrade'));

/** The small file for pages that only ask "is this code sealed?" (the whole audit is over 600 KB). */
export function sealedFile(audit) {
  return {
    about: 'Fingerprints of codes that refuse every upload. Made from code-audit.json by npm run contract-audit; do not edit.',
    standard: SEALED_STANDARD,
    codes: audit.families.filter(neverUpgrades).map((f) => f.codeSha256).sort(),
  };
}

/** The set of sealed fingerprints in that file; empty when the file is missing or damaged. */
export function sealedCodes(file) {
  const good = file?.standard === SEALED_STANDARD && Array.isArray(file.codes) && file.codes.every((c) => SHA.test(String(c)));
  return new Set(good ? file.codes : []);
}

// Problems with a code-audit file ([] when it can be trusted).
export function validateAudit(file) {
  const problems = [];
  if (file?.standard !== STANDARD) problems.push('wrong standard');
  if (file?.chainId !== undefined && typeof file.chainId !== 'string') problems.push('bad chainId');
  if (!Array.isArray(file?.families)) return [...problems, 'no families'];
  const seen = new Set(); const addresses = new Set();
  for (const f of file.families) {
    const id = String(f?.codeSha256 ?? '').slice(0, 12);
    if (!SHA.test(String(f?.codeSha256))) problems.push(`${id}: bad fingerprint`);
    if (seen.has(f.codeSha256)) problems.push(`${id}: listed twice`);
    seen.add(f.codeSha256);
    if (!KINDS.includes(f.kind)) problems.push(`${id}: unknown kind ${f.kind}`);
    if (!CONFIDENCE.includes(f.confidence)) problems.push(`${id}: unknown confidence`);
    if (typeof f.name !== 'string' || !f.name || f.name.length > 80) problems.push(`${id}: bad name`);
    if (!Array.isArray(f.addresses) || f.addresses.length !== f.members) problems.push(`${id}: members and addresses differ`);
    for (const a of f.addresses ?? []) {
      if (!ADDRESS.test(String(a))) problems.push(`${id}: bad address`);
      if (addresses.has(a)) problems.push(`${a} is in two families`);
      addresses.add(a);
    }
    for (const s of f.source ?? []) if (!/^https:\/\/[^\s"'<>]+$/.test(String(s?.url))) problems.push(`${id}: source link is not https`);
    for (const list of ['methods', 'uses', 'hidden', 'unanswered']) {
      if (f[list] !== undefined && !(Array.isArray(f[list]) && f[list].every((m) => NAME.test(String(m))))) problems.push(`${id}: bad ${list}`);
    }
    for (const list of ['checks', 'symbols', 'guards']) {
      if (f[list] !== undefined && !(Array.isArray(f[list]) && f[list].every((m) => typeof m === 'string' && m.length <= 64))) problems.push(`${id}: bad ${list}`);
    }
    if (f.namedBy !== undefined && !['code', 'address'].includes(f.namedBy)) problems.push(`${id}: bad namedBy`);
    if (f.facts !== undefined && !(f.facts && typeof f.facts === 'object' && Object.entries(f.facts).every(([k, v]) => FACT_VALUES[k]?.includes(v)))) problems.push(`${id}: bad facts`);
    for (const s of f.source ?? []) if (s?.name !== undefined && (typeof s.name !== 'string' || s.name.length > 120)) problems.push(`${id}: bad source name`);
    if (f.codeRead && !['watch', 'note', 'unknown'].includes(f.level)) problems.push(`${id}: bad level`);
    if (f.codeRead && !(Array.isArray(f.powers) && f.powers.every((p) => /^[a-z-]{2,20}$/.test(String(p?.id)) && ['watch', 'note'].includes(p.level) && typeof p.words === 'string' && p.words.length <= 160 && Array.isArray(p.functions)))) problems.push(`${id}: bad powers`);
  }
  return problems;
}

// { bySha, byAddress } maps for quick lookups.
export function indexAudit(file) {
  const bySha = new Map(); const byAddress = new Map();
  for (const f of file?.families ?? []) {
    bySha.set(f.codeSha256, f);
    for (const a of f.addresses ?? []) byAddress.set(a, f);
  }
  return { bySha, byAddress };
}

// The family of an address (its code at scan time) or of a fingerprint read now (wins when given).
export function familyOf(index, { address, codeSha256 } = {}) {
  if (codeSha256 && index?.bySha?.has(codeSha256)) return index.bySha.get(codeSha256);
  if (address && !codeSha256) return index?.byAddress?.get(address) ?? null;
  return null;
}

// The family's name, when it is safe to show for this address: names that come from the code itself
// (a verified source, a template, a published build) fit every copy; a name some list gave one ADDRESS
// fits only the addresses that run this code in chain memory, never a copy made elsewhere.
export function trustedName(family, address) {
  if (!family || family.confidence !== 'known') return null;
  if (family.namedBy === 'address' && !(family.addresses ?? []).includes(address)) return null;
  return family.name;
}

const WHO = { owner: 'its owner', governance: 'a governance vote', community: 'a community vote', admin: 'an admin' };

// Plain lines about a family: what it is, its powers, and anything its ABI leaves out.
export function describeFamily(f) {
  if (!f) return null;
  const lines = [];
  const others = f.members > 1 ? ` ${f.members} contracts run this same code.` : '';
  lines.push(`${f.name}.${others}`.replace('..', '.'));
  if (f.summary) lines.push(f.summary);
  if (!f.codeRead) {
    lines.push('Its code has not been read yet.');
    return { level: 'unknown', lines, powers: [] };
  }
  const watch = (f.powers ?? []).filter((p) => p.level === 'watch');
  const note = (f.powers ?? []).filter((p) => p.level !== 'watch');
  for (const p of [...watch, ...note]) lines.push(p.words);
  if (f.guards?.length) lines.push(`Its own error messages say some actions need ${f.guards.map((g) => WHO[g] ?? g).join(' or ')}.`);
  if (f.hidden?.length) lines.push(`Its code answers ${f.hidden.length} function${f.hidden.length === 1 ? '' : 's'} its published ABI leaves out: ${f.hidden.join(', ')}.`);
  if (f.level !== 'unknown' && f.unnamed > 0 && !f.switches?.authorizesCallContract && !f.switches?.authorizesTransactionApplication) lines.push(`Its code also answers ${f.unnamed} function${f.unnamed === 1 ? '' : 's'} we cannot name.`);
  if (f.level === 'unknown') lines.push('We could not read which functions its code answers, so its powers are unknown.');
  else if (f.unanswered?.length) lines.push('Some functions its ABI lists were not found in the code, so this list may be incomplete.');
  return { level: f.level, lines, powers: f.powers ?? [] };
}

export async function loadAudit(base, { fetchFn = globalThis.fetch } = {}) {
  const res = await fetchFn(new URL(SITE_PATH, base).href, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const file = await res.json();
  const problems = validateAudit(file);
  if (problems.length) throw new Error('the code audit file is damaged');
  return file;
}
