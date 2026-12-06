// Tip jar: a one-line tip button for any website, stream page or README.
//
//  - A jar is a link: who gets the tips (an address and the @name it was made with), the token, a short
//    title ("Buy Sam a coffee") and up to four suggested amounts. Nothing is stored on a server.
//  - The button is a plain link (no script) to the tip page, so it works on any site, even one with a
//    strict Content Security Policy, and can't touch the site it sits on.
//  - On the tip page the visitor picks an amount; that makes a fresh Pay me request (item 53), and the
//    tip is paid on the Pay me links page with its preview and checks. This tool builds no transaction.
//
// READ ONLY, no dependencies (Node 22+ and the browser). Everything from a link is data: pages show it
// with textContent only, and the snippets escape it.

import { KOIN, checkRequest, cleanNote, newRequestId, requestLink } from '../../pay-links/src/request.js';

export const SITE_URL = 'https://bawcejawn.github.io/Koinos-Tools/tip-jar/';
export const PAY_URL = 'https://bawcejawn.github.io/Koinos-Tools/pay-links/';
export const LIMITS = Object.freeze({ title: 60, amounts: 4 });
export const DEFAULT_AMOUNTS = Object.freeze(['1', '5', '10']);
const AMOUNT = /^\d{1,20}(\.\d{1,18})?$/;

/** Suggested amounts from text like "1, 5, 10": plain numbers above 0, no doubles, at most 4. */
export function readAmounts(text) {
  const list = String(text ?? '').split(/[\s,;]+/).map((a) => a.trim()).filter(Boolean);
  if (list.length === 0) return [...DEFAULT_AMOUNTS];
  const out = [];
  for (const a of list) {
    if (!AMOUNT.test(a) || !/[1-9]/.test(a)) throw new Error(`"${cleanNote(a, 20)}" is not an amount. Use plain numbers like 1, 5, 10.`);
    // One way to write each amount: no leading zeros, no trailing zeros after the point ("010" and "10.0" are 10).
    const [whole, frac = ''] = a.split('.');
    const w = whole.replace(/^0+(?=\d)/, '');
    const f = frac.replace(/0+$/, '');
    const clean = f ? `${w}.${f}` : w;
    if (!out.includes(clean)) out.push(clean);
  }
  if (out.length > LIMITS.amounts) throw new Error(`Suggest at most ${LIMITS.amounts} amounts.`);
  return out;
}

/**
 * A jar, checked: { to, name, token, title, amounts }. The address, @name and token are checked the
 * Pay me links way (a request for the first amount is checked).
 */
export async function checkJar({ to, name = '', token = KOIN, title = '', amounts = DEFAULT_AMOUNTS }) {
  const list = readAmounts(Array.isArray(amounts) ? amounts.join(',') : amounts);
  const req = await checkRequest({ to, name, token, amount: list[0], id: 'AAAAAAAAAAAA' });
  return { to: req.to, name: req.name, token: req.token, title: cleanNote(title, LIMITS.title), amounts: list };
}

/** The jar's link: SITE_URL (or base) ?to=&name=&token=&title=&amounts=1,5,10 */
export function jarLink(jar, base = SITE_URL) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('to', jar.to);
  if (jar.name) u.searchParams.set('name', jar.name);
  if (jar.token !== KOIN) u.searchParams.set('token', jar.token);
  if (jar.title) u.searchParams.set('title', jar.title);
  if (jar.amounts.join(',') !== DEFAULT_AMOUNTS.join(',')) u.searchParams.set('amounts', jar.amounts.join(','));
  return u.href;
}

/** A jar from a link's query, checked; null when the link holds no jar. Throws a plain message. */
export async function readJarLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  if (!p.get('to')) return null;
  for (const key of ['to', 'name', 'token', 'title', 'amounts']) if (p.getAll(key).length > 1) throw new Error('This tip link is damaged (a field appears twice). Ask for a new one.');
  if ((p.get('title') ?? '').length > LIMITS.title * 3) throw new Error('The title in this tip link is too long.');
  return checkJar({ to: p.get('to'), name: p.get('name') ?? '', token: p.get('token') ?? KOIN, title: p.get('title') ?? '', amounts: p.get('amounts') ?? '' });
}

/** A fresh Pay me request for one tip of `amount` (text). Each tip gets its own request number. */
export async function tipRequest(jar, amount, random) {
  const a = String(amount ?? '').trim();
  if (!AMOUNT.test(a) || !/[1-9]/.test(a)) throw new Error('Type the tip as a number, like 5 or 2.5.');
  const note = cleanNote(jar.title ? `Tip: ${jar.title}` : 'Tip from the tip jar');
  return checkRequest({ to: jar.to, name: jar.name, token: jar.token, amount: a, note, id: newRequestId(random) });
}

/** The Pay me link that pays one tip. */
export function tipPayLink(req, base = PAY_URL) {
  return requestLink(req, base);
}

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The button's words: "Tip @sam in KOIN", or the title. */
export function buttonText(jar, symbol = 'KOIN') {
  return jar.title || (jar.name ? `Tip @${jar.name} in ${symbol}` : `Tip me in ${symbol}`);
}

/**
 * The one line to paste into a website: a plain link styled as a button. No script, so it works on any
 * site and can't reach the page it sits on. Everything in it is escaped.
 */
export function buttonSnippet(jar, { base = SITE_URL, symbol = 'KOIN' } = {}) {
  const style = 'display:inline-block;padding:10px 18px;border-radius:999px;background:#1f8a4c;color:#fff;font:600 16px system-ui,sans-serif;text-decoration:none';
  return `<a href="${escapeHtml(jarLink(jar, base))}" target="_blank" rel="noopener noreferrer" style="${style}">🫙 ${escapeHtml(buttonText(jar, symbol))}</a>`;
}

/** The same button for a README or forum post (Markdown). */
export function markdownSnippet(jar, { base = SITE_URL, symbol = 'KOIN' } = {}) {
  const words = buttonText(jar, symbol).replace(/[[\]\\`*_<>]/g, '');
  return `[🫙 ${words}](${jarLink(jar, base)})`;
}
