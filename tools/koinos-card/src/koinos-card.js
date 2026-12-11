// My Koinos card (item 80): one page with a person's @name, address, QR code, links and a Pay me button.
// Runs in Node.js 22+ and in the browser.
//
// A card lives ENTIRELY in its link (?address=&name=&bio=&link=&color=): there is no server and nothing is
// saved anywhere. Because anyone can write any link, the card never trusts what the link says about
// names: the @names shown come from the Nicknames contract on chain (read only, through the starter kit's
// client), and only names that really belong to the card's address are shown.

import { addressBytes, readFields } from '../../kit/src/chain-read.js';
import { NICKNAMES_MAINNET, ENTRY, cleanName, nameProblem } from '../../names/src/names.js';
import { requestLink, newRequestId, parseAmount, formatAmount, KOIN } from '../../pay-links/src/request.js';
import { looksLikeAtName, plainText } from '../../kit/src/text.js';

export const SITE_URL = 'https://koinos-tools.pages.dev/koinos-card/';
export const PAY_URL = 'https://koinos-tools.pages.dev/pay-links/';
export const LIMITS = Object.freeze({ name: 32, bio: 140, links: 4, link: 200, names: 20 });
export const COLORS = Object.freeze(['purple', 'blue', 'green', 'orange', 'pink', 'gray']);
const KEYS = ['address', 'name', 'bio', 'link', 'color'];

// One line of plain text: no control or invisible characters (they can hide or reorder letters).
export function cleanText(text, max) {
  const t = plainText(text); // AB-145: every control, bidi and invisible character
  if ([...t].length > max) throw new Error(`Keep it to ${max} characters or fewer.`);
  return t;
}

/** A website link for the card: https only, no user name or password in it. Returns { href, label }. */
export function cleanLink(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (t.length > LIMITS.link) throw new Error(`A link can be at most ${LIMITS.link} characters.`);
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
  } catch {
    throw new Error(`"${t.slice(0, 40)}" is not a website link.`);
  }
  if (u.protocol !== 'https:') throw new Error('Links must start with https:// (a safe website link).');
  if (u.username || u.password) throw new Error('A link cannot have a user name or password in it.');
  if (!u.hostname.includes('.')) throw new Error(`"${t.slice(0, 40)}" is not a website link.`);
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  const label = `${u.hostname.replace(/^www\./, '')}${path}`.slice(0, 48);
  return { href: u.href, label };
}

/**
 * A card, checked: { address, name, bio, links: [{ href, label }], color }. Throws a plain message.
 * name is a display name (any plain text), never an @name: @names come from the chain.
 */
export async function checkCard({ address, name = '', bio = '', links = [], color = 'purple' } = {}) {
  const a = String(address ?? '').trim();
  if (!a) throw new Error('A card needs a Koinos address.');
  try {
    await addressBytes(a);
  } catch (e) {
    throw new Error(/typo/.test(e.message) ? 'The address has a typo: its last letters do not match the rest.' : 'That is not a Koinos address.');
  }
  let n;
  let b;
  try { n = cleanText(name, LIMITS.name); } catch (e) { throw new Error(`Name: ${e.message}`); }
  if (looksLikeAtName(n)) throw new Error('Name: leave out the "@". Your real @names are read from the chain and shown under it.');
  try { b = cleanText(bio, LIMITS.bio); } catch (e) { throw new Error(`About you: ${e.message}`); }
  const list = [];
  for (const l of links) {
    const c = cleanLink(typeof l === 'string' ? l : l?.href);
    if (c && !list.some((x) => x.href === c.href)) list.push(c);
  }
  if (list.length > LIMITS.links) throw new Error(`A card has at most ${LIMITS.links} links.`);
  return { address: a, name: n, bio: b, links: list, color: COLORS.includes(color) ? color : 'purple' };
}

/** The card's link: base ?address=&name=&bio=&link=...&color= */
export function cardLink(card, base = SITE_URL) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('address', card.address);
  if (card.name) u.searchParams.set('name', card.name);
  if (card.bio) u.searchParams.set('bio', card.bio);
  for (const l of card.links ?? []) u.searchParams.append('link', l.href);
  if (card.color && card.color !== 'purple') u.searchParams.set('color', card.color);
  return u.href;
}

/** A card from a link's query (URLSearchParams or text), checked; null when the link has no card. */
export async function readCardLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  // A plain ?address= link (from another page or Connect wallet) is a card too, with no extras.
  if (!p.get('address')) return null;
  for (const k of KEYS) if (k !== 'link' && p.getAll(k).length > 1) throw new Error('This card link is damaged (a field appears twice). Ask for a new link.');
  if (p.getAll('link').length > LIMITS.links) throw new Error(`This card link has more than ${LIMITS.links} links.`);
  return checkCard({ address: p.get('address'), name: p.get('name') ?? '', bio: p.get('bio') ?? '', links: p.getAll('link'), color: p.get('color') ?? 'purple' });
}

const dec = new TextDecoder('utf-8', { fatal: true });
function nameOf(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > 64) return null;
  let n;
  try { n = dec.decode(bytes); } catch { return null; }
  return nameProblem(n) ? null : n;
}

/**
 * The @names that really belong to `address`, from the Nicknames contract (read only).
 * reader: createReader(...) from the kit. Returns { main: name | null, names: [name] } (at most LIMITS.names).
 */
export async function namesOnChain(reader, address, { contract = NICKNAMES_MAINNET } = {}) {
  const owner = await addressBytes(address);
  const field1 = (bytes) => Uint8Array.from([0x0a, bytes.length, ...bytes]);
  const listArgs = Uint8Array.from([...field1(owner), 0x18, LIMITS.names]);
  const [main, list] = await Promise.all([
    reader.readContract(contract, ENTRY.get_main_token, field1(owner)),
    reader.readContract(contract, ENTRY.get_tokens_by_address, listArgs),
  ]);
  const names = (readFields(list)[1] ?? []).map(nameOf).filter(Boolean).slice(0, LIMITS.names);
  const m = nameOf(readFields(main)[1]?.[0]);
  return { main: m, names: m && !names.includes(m) ? [m, ...names].slice(0, LIMITS.names) : names };
}

/**
 * A Pay me link for this card: the visitor picks the KOIN amount. `nick` is an @name read from the chain for
 * this address (or ''). Throws a plain message for a bad amount.
 */
export function payLink(card, amountText, { nick = '', base = PAY_URL, id = newRequestId() } = {}) {
  const raw = parseAmount(amountText, 8);
  const n = nick ? cleanName(nick) : '';
  return requestLink({ to: card.address, name: n && !nameProblem(n) ? n : '', token: KOIN, amount: formatAmount(raw, 8), note: '', id }, base);
}

/** The address, split in groups of 4 so a person can read it out or check it by eye. */
export const groupedAddress = (address) => String(address).match(/.{1,4}/g).join(' ');

