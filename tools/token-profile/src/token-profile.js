// Token profile page (item 86): one page per token with its name, a short "about", its links and a logo, made by the
// token's owner and proven with a signed message. No coins move and no Mana is spent.
//
// Who is the owner? On Koinos a contract's address is the account that uploaded it, so only the person holding the
// token contract's own key can sign as the token. The page asks for exactly that signature: a profile signed by any
// other wallet is refused. (A token whose upload key is lost can't have a profile here: that is on purpose.)
//
// The profile is a short plain message (fixed first and last line, so it can never be a transaction) plus the logo's
// SHA-256 in it, so the logo can't be swapped. Logos are small PNG, JPEG or WebP pictures kept inside the profile
// (never SVG, which can carry scripts, and never a link to another site, which would leak who looks). Pages draw them
// on a canvas from the checked bytes, so no data: or blob: address is needed.
// Shared as a link (#p=...) or listed on this site in profiles.json after a check. Runs in Node.js 22+ and browsers.

import { signerOf } from '../../wallet-proof/src/proof.js';

export const FORMAT = 'koinos-token-profiles/1';
export const HEADER = 'Koinos token profile';
export const FOOTER = 'Signing this moves no coins. It says this token profile is mine.';
export const SITE_URL = 'https://koinos-tools.pages.dev/token-profile/';
export const LIMITS = Object.freeze({ name: 40, about: 280, links: 6, url: 200, message: 2000, logoBytes: 24_000 });
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const LOGO_TYPES = Object.freeze({ png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' });

/** One line of plain text: no control or invisible characters, spaces squeezed. */
export function cleanText(text, max) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** A link a profile may hold: https only, no user name or password, no port, a real host; returned tidy. */
export function cleanLink(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`"${raw.slice(0, 60)}" is not a web address. Links start with https://`);
  }
  if (u.protocol !== 'https:') throw new Error(`Links must start with https:// (${raw.slice(0, 60)}).`);
  if (u.username || u.password || u.port) throw new Error(`A link may not hold a user name, password or port (${raw.slice(0, 60)}).`);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) throw new Error(`That link has no real site name (${raw.slice(0, 60)}).`);
  const href = u.href;
  if (href.length > LIMITS.url || /\s/.test(href)) throw new Error('That link is too long.');
  return href;
}

/** What kind of picture the bytes are (by their first bytes, never by a name): png, jpeg, webp or null. */
export function logoType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}

const toB64 = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256Hex = async (bytes) => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));

/** A logo from a file's bytes: { type, data (base64), sha }. Throws a plain message. */
export async function makeLogo(bytes) {
  const type = logoType(bytes);
  if (!type) throw new Error('The logo must be a PNG, JPEG or WebP picture (not SVG).');
  if (bytes.length > LIMITS.logoBytes) throw new Error(`The logo is ${Math.ceil(bytes.length / 1000)} KB. Make it smaller than ${LIMITS.logoBytes / 1000} KB (256 × 256 pixels is plenty).`);
  return { type, data: toB64(bytes), sha: await sha256Hex(bytes) };
}

/** A logo read back from a profile, checked against the fingerprint in the signed message. */
export async function checkLogo(logo, sha) {
  if (!logo && !sha) return null;
  if (!logo || !sha) throw new Error('The logo does not match the signed profile.');
  let bytes;
  try {
    bytes = fromB64(String(logo.data ?? ''));
  } catch {
    throw new Error('The logo is damaged.');
  }
  const type = logoType(bytes);
  if (!type || type !== logo.type || bytes.length > LIMITS.logoBytes) throw new Error('The logo is not a small PNG, JPEG or WebP picture.');
  if ((await sha256Hex(bytes)) !== sha) throw new Error('The logo was changed after the owner signed the profile.');
  return { type, data: logo.data, sha, mime: LOGO_TYPES[type], bytes };
}

/** The message the token's key signs. */
export function profileMessage({ token, name, about = '', links = [], logoSha = '', date = new Date() }) {
  if (!ADDRESS.test(String(token ?? ''))) throw new Error('Paste the token\'s contract address first.');
  const n = cleanText(name, LIMITS.name);
  if (!n) throw new Error('Give the token a name to show.');
  const a = cleanText(about, LIMITS.about);
  const l = [...new Set((links ?? []).map(cleanLink).filter(Boolean))];
  if (l.length > LIMITS.links) throw new Error(`At most ${LIMITS.links} links.`);
  if (logoSha && !HEX64.test(logoSha)) throw new Error('The logo fingerprint is damaged.');
  const lines = [HEADER, `Token: ${token}`, `Name: ${n}`];
  if (a) lines.push(`About: ${a}`);
  for (const link of l) lines.push(`Link: ${link}`);
  if (logoSha) lines.push(`Logo: sha256:${logoSha}`);
  lines.push(`Signed: ${date.toISOString().replace(/\.\d{3}Z$/, 'Z')}`, FOOTER);
  return lines.join('\n');
}

/** Reads a profile message back: { token, name, about, links, logoSha, signed }. Throws a plain message. */
export function readProfileMessage(message) {
  const text = String(message ?? '');
  if (text.length > LIMITS.message) throw new Error('This profile is too long to be one made here.');
  const lines = text.split('\n');
  if (lines[0] !== HEADER || lines.at(-1) !== FOOTER) throw new Error('This is not a token profile made here.');
  const out = { token: null, name: null, about: '', links: [], logoSha: '', signed: null };
  const order = ['Token', 'Name', 'About', 'Link', 'Logo', 'Signed'];
  let last = -1;
  for (const line of lines.slice(1, -1)) {
    const m = /^(Token|Name|About|Link|Logo|Signed): (.+)$/.exec(line);
    if (!m) throw new Error('This profile has a line that does not belong in it.');
    const at = order.indexOf(m[1]);
    if (at < last || (at === last && m[1] !== 'Link')) throw new Error('This profile has its lines out of order or twice.');
    last = at;
    const v = m[2];
    if (m[1] === 'Token') {
      if (!ADDRESS.test(v)) throw new Error('The token in this profile is not a Koinos address.');
      out.token = v;
    } else if (m[1] === 'Name' || m[1] === 'About') {
      const max = m[1] === 'Name' ? LIMITS.name : LIMITS.about;
      if (cleanText(v, max) !== v) throw new Error(`The ${m[1].toLowerCase()} in this profile has hidden characters or is too long.`);
      out[m[1].toLowerCase()] = v;
    } else if (m[1] === 'Link') {
      let ok = false;
      try {
        ok = cleanLink(v) === v;
      } catch { /* not a link a profile may hold */ }
      if (!ok || out.links.includes(v)) throw new Error('A link in this profile is damaged.');
      if (out.links.length >= LIMITS.links) throw new Error('This profile has too many links.');
      out.links.push(v);
    } else if (m[1] === 'Logo') {
      const h = /^sha256:([0-9a-f]{64})$/.exec(v);
      if (!h) throw new Error('The logo fingerprint in this profile is damaged.');
      out.logoSha = h[1];
    } else {
      const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) ? new Date(v) : null;
      if (!t || Number.isNaN(t.getTime()) || t.toISOString().replace(/\.\d{3}Z$/, 'Z') !== v) throw new Error('The time in this profile is damaged.');
      out.signed = t;
    }
  }
  if (!out.token || !out.name || !out.signed) throw new Error('This profile is missing its token, name or time.');
  return out;
}

/** Signs in the wallet (`signer.signMessage`). Only a profile message is ever passed to the wallet. */
export async function signProfile(signer, message) {
  readProfileMessage(message);
  const signature = await signer.signMessage(message);
  const bytes = typeof signature === 'string' ? Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(signature.length / 4) * 4, '=')), (c) => c.charCodeAt(0)) : signature;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 65) throw new Error('The wallet did not return a signature.');
  return toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Checks a profile { message, signature, logo }. Returns { ok, profile, logo, problem }: ok only when the token's own
 * address signed this exact message, the logo matches its fingerprint and the time is not in the future.
 */
export async function verifyProfile(entry, { now = new Date() } = {}) {
  const fail = (problem, profile = null) => ({ ok: false, profile, logo: null, problem });
  let profile;
  try {
    profile = readProfileMessage(entry?.message);
  } catch (e) {
    return fail(e.message);
  }
  const signer = await signerOf(entry.message, entry.signature);
  if (!signer) return fail('The signature is damaged.', profile);
  if (signer !== profile.token) return fail(`Signed by ${signer}, not by the token's own address. Only the token's owner can make its profile.`, profile);
  if (profile.signed.getTime() - now.getTime() > 5 * 60_000) return fail('Its time is in the future.', profile);
  let logo = null;
  try {
    logo = await checkLogo(entry.logo ?? null, profile.logoSha || null);
  } catch (e) {
    return fail(e.message, profile);
  }
  return { ok: true, profile, logo, problem: null };
}

/** The listed profiles file, checked: newest good profile per token wins; bad entries are dropped and counted. */
export async function readListed(data, { now = new Date() } = {}) {
  const out = new Map();
  let dropped = 0;
  if (data?.format !== FORMAT || !Array.isArray(data.profiles)) return { profiles: [], dropped };
  for (const entry of data.profiles.slice(0, 500)) {
    const r = await verifyProfile(entry, { now });
    if (!r.ok) {
      dropped += 1;
      continue;
    }
    const old = out.get(r.profile.token);
    if (!old || old.profile.signed < r.profile.signed) out.set(r.profile.token, { ...r, entry });
  }
  return { profiles: [...out.values()].sort((a, b) => a.profile.name.localeCompare(b.profile.name)), dropped };
}

/** Adds a checked profile to the listed file (replacing that token's older one). Throws when it does not check out. */
export async function addListed(data, entry, { now = new Date() } = {}) {
  const r = await verifyProfile(entry, { now });
  if (!r.ok) throw new Error(r.problem);
  const keep = (data?.format === FORMAT && Array.isArray(data.profiles) ? data.profiles : []).filter((e) => {
    try {
      return readProfileMessage(e.message).token !== r.profile.token;
    } catch {
      return false;
    }
  });
  const clean = { message: entry.message, signature: entry.signature, ...(entry.logo ? { logo: { type: entry.logo.type, data: entry.logo.data } } : {}) };
  return { format: FORMAT, profiles: [...keep, clean] };
}

const b64url = (text) => toB64(new TextEncoder().encode(text)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (text) => new TextDecoder().decode(fromB64(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')));

/** A share link for a signed profile: the whole profile in the #part, which browsers never send to a server. */
export function profileLink(entry, base = SITE_URL) {
  const u = new URL(base);
  u.search = `?token=${readProfileMessage(entry.message).token}`;
  u.hash = `p=${b64url(JSON.stringify({ m: entry.message, s: entry.signature, ...(entry.logo ? { l: entry.logo } : {}) }))}`;
  return u.href;
}

/** A profile from a link's #part, or null. Throws a plain message when it is damaged. */
export function readProfileLink(hash) {
  const m = /^#?p=([A-Za-z0-9_-]{10,60000})$/.exec(String(hash ?? ''));
  if (!m) return null;
  let o;
  try {
    o = JSON.parse(unb64url(m[1]));
  } catch {
    throw new Error('This profile link is damaged. Ask for the whole link.');
  }
  if (typeof o?.m !== 'string' || typeof o.s !== 'string') throw new Error('This profile link is damaged. Ask for the whole link.');
  const logo = o.l && typeof o.l === 'object' ? { type: String(o.l.type ?? ''), data: String(o.l.data ?? '') } : null;
  return { message: o.m, signature: o.s, logo };
}

/** Plain words for a link: the site's name (x.com, t.me, ...). */
export function linkLabel(href) {
  const host = new URL(href).hostname.replace(/^www\./, '');
  return { 'x.com': 'X', 'twitter.com': 'X', 't.me': 'Telegram', 'discord.gg': 'Discord', 'discord.com': 'Discord', 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'medium.com': 'Medium' }[host] ?? host;
}
