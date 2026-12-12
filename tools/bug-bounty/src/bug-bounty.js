// Bug bounty board (item 144): projects post rewards for people who find and report bugs in their contracts.
// Runs in Node.js 22+ and in the browser. READ ONLY: every read goes through the starter kit's client.
//
// No new contract and no escrow run by us: each bounty names the address that holds its reward money (best a 2-of-3
// multisig with someone outside the project) and the board reads that balance live, so anyone can see a bounty is
// really funded. Bounties are listed by hand in site/bug-bounty/bounties.json from GitLab issues, after a check.
// Payouts are listed with their transaction, which anyone can open in the transaction explainer.
// Bugs are NEVER posted publicly: the board sends researchers to the project's own private contact.

import { addressBytes, formatUnits } from '../../kit/src/chain-read.js';

export const FORMAT = 'koinos-bug-bounties/1';
export const REPO = 'bawcejawn-group/koinos-tools';
export const SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low']);
export const SEVERITY_WORDS = Object.freeze({
  critical: 'Critical: coins can be stolen or locked forever',
  high: 'High: coins at risk in some cases, or the contract can be stopped',
  medium: 'Medium: wrong results or a way around a rule, no coins lost',
  low: 'Low: small mistakes, wasted Mana',
});
export const LIMITS = Object.freeze({ bounties: 100, contracts: 10, text: 400, paid: 50 });
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const AMOUNT = /^\d{1,30}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TX = /^0x1220[0-9a-f]{64}$/;
const ID = /^[a-z0-9-]{3,40}$/;

/** An https link with a real site name and no user name, password or port; throws otherwise. */
export function contactLink(text) {
  const u = new URL(String(text ?? '').trim());
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || u.href.length > 200) throw new Error('not a plain https link');
  return u.href;
}

const plain = (text, max = LIMITS.text) => String(text ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Problems with one bounty (empty when fine). */
export function bountyProblems(b) {
  const p = [];
  const where = `bounty ${String(b?.id ?? '?').slice(0, 40)}`;
  if (!ID.test(String(b?.id ?? ''))) p.push(`${where}: id must be 3-40 lowercase letters, digits or dashes`);
  if (!plain(b?.project, 60)) p.push(`${where}: project name missing`);
  if (!Array.isArray(b?.contracts) || !b.contracts.length || b.contracts.length > LIMITS.contracts || !b.contracts.every((c) => ADDRESS.test(String(c)))) p.push(`${where}: contracts must be 1-${LIMITS.contracts} Koinos addresses`);
  if (!ADDRESS.test(String(b?.fundsAt ?? ''))) p.push(`${where}: fundsAt must be the Koinos address holding the reward`);
  if (!ADDRESS.test(String(b?.token?.address ?? '')) || !plain(b?.token?.symbol, 12) || !Number.isInteger(b?.token?.decimals) || b.token.decimals < 0 || b.token.decimals > 18) p.push(`${where}: token needs address, symbol and decimals`);
  const rewards = b?.rewards ?? {};
  if (!SEVERITIES.some((s) => rewards[s] !== undefined)) p.push(`${where}: at least one reward`);
  for (const [k, v] of Object.entries(rewards)) if (!SEVERITIES.includes(k) || !AMOUNT.test(String(v))) p.push(`${where}: reward ${k} must be a whole number of the token's smallest unit`);
  try {
    contactLink(b?.contact);
  } catch {
    p.push(`${where}: contact must be an https link to the project's private security contact`);
  }
  if (!['open', 'closed'].includes(b?.status)) p.push(`${where}: status must be open or closed`);
  if (!DATE.test(String(b?.posted ?? ''))) p.push(`${where}: posted must be YYYY-MM-DD`);
  if (!Number.isInteger(b?.issue) || b.issue < 1) p.push(`${where}: issue must be the GitLab issue number`);
  for (const x of (Array.isArray(b?.paid) ? b.paid : []).slice(0, LIMITS.paid + 1)) {
    if (!DATE.test(String(x?.date ?? '')) || !AMOUNT.test(String(x?.amount ?? '')) || !TX.test(String(x?.tx ?? '')) || !SEVERITIES.includes(x?.severity)) p.push(`${where}: each payout needs date, amount, severity and its transaction id`);
  }
  if ((b?.paid ?? []).length > LIMITS.paid) p.push(`${where}: at most ${LIMITS.paid} payouts`);
  return p;
}

/** Problems with the whole file (empty when fine). */
export function validateBounties(file) {
  if (file?.format !== FORMAT || !Array.isArray(file.bounties)) return ['This is not a bug bounty list.'];
  const p = [];
  if (file.bounties.length > LIMITS.bounties) p.push(`At most ${LIMITS.bounties} bounties.`);
  const ids = new Set();
  for (const b of file.bounties) {
    p.push(...bountyProblems(b));
    if (ids.has(b?.id)) p.push(`bounty ${b.id} is listed twice`);
    ids.add(b?.id);
  }
  return p;
}

/** Bounties to show: open first, then newest. A damaged file shows none (never half a list). */
export function listBounties(file) {
  if (validateBounties(file).length) return [];
  return [...file.bounties].sort((a, b) => (a.status === b.status ? b.posted.localeCompare(a.posted) : a.status === 'open' ? -1 : 1));
}

/** The biggest reward of a bounty (BigInt). */
export const topReward = (b) => SEVERITIES.reduce((m, s) => (b.rewards[s] !== undefined && BigInt(b.rewards[s]) > m ? BigInt(b.rewards[s]) : m), 0n);

/** Everything paid out so far (BigInt). */
export const paidTotal = (b) => (b.paid ?? []).reduce((s, x) => s + BigInt(x.amount), 0n);

/** Reads the reward money held now. reader: createReader(...) from the kit. Returns BigInt. */
export async function readFunding(reader, b) {
  await addressBytes(b.fundsAt);
  return reader.balanceOf(b.token.address, b.fundsAt);
}

/** Is it really funded? { state: 'funded' | 'short' | 'empty' | 'closed', text }. */
export function fundingStatus(b, balance) {
  const amount = (v) => `${formatUnits(v, b.token.decimals)} ${b.token.symbol}`;
  if (b.status === 'closed') return { state: 'closed', text: 'Closed: no new reports.' };
  const top = topReward(b);
  if (balance <= 0n) return { state: 'empty', text: `The reward address holds no ${b.token.symbol}: this bounty is not funded right now.` };
  if (balance < top) return { state: 'short', text: `The reward address holds ${amount(balance)}, less than the top reward of ${amount(top)}.` };
  return { state: 'funded', text: `Funded: ${amount(balance)} held, enough for the top reward of ${amount(top)}.` };
}

/** A link that opens a GitLab issue to post a bounty, with the template's headings filled in. */
export function postUrl({ project = '', contracts = '', fundsAt = '', contact = '' } = {}) {
  const u = new URL(`https://gitlab.com/${REPO}/-/issues/new`);
  u.searchParams.set('issue[title]', `Bug bounty: ${plain(project, 60) || 'my project'}`);
  u.searchParams.set('issue[description]', [
    '### Project', plain(project, 60) || '_No response_',
    '### Contracts in scope', plain(contracts, 500) || '_No response_',
    '### Rewards (critical, high, medium, low)', '_For example: 5000 KOIN, 1000 KOIN, 250 KOIN, 50 KOIN_',
    '### Address holding the reward money', plain(fundsAt, 40) || '_No response_',
    '### Private security contact (https link)', plain(contact, 200) || '_No response_',
    '### The rules', '- [ ] The reward money stays at that address while the bounty is open.\n- [ ] I will pay valid reports and post each payout transaction here.',
  ].join('\n\n'));
  return u.href;
}

/** Reads this site's bounty list (own site only). Returns { bounties, problem }. */
export async function loadBounties(base, { fetchFn = globalThis.fetch } = {}) {
  try {
    const res = await fetchFn(new URL('bug-bounty/bounties.json', base).href, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = await res.json();
    const problems = validateBounties(file);
    if (problems.length) return { bounties: [], problem: 'The bounty list is damaged, so nothing is shown.' };
    return { bounties: listBounties(file), problem: null };
  } catch (e) {
    return { bounties: [], problem: `The bounty list could not be loaded (${String(e?.message ?? e).slice(0, 80)}). Reload to try again.` };
  }
}
