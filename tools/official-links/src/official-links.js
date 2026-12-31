// Official links (item 70): one checked list of each Koinos project's real websites and contracts, as an
// open file (site/official-links/links.json, standard koinos-official-links/1), plus "is this link real?":
// paste a web address and see whether it is a project's real site, a look-alike pretending to be one, or
// unknown. Fake sites are the top way people lose coins.
//
// No network and no dependencies: Node 22+ and browsers. The list is built only from this repo's checked
// files (tools/official-links/data/projects.json, the known contracts list, the upgrade watch list and the
// verified token list). Pages show everything with textContent only.

import { cleanTarget, findReport, reportLine } from '../../report-scam/src/report-scam.js';

export const STANDARD = 'koinos-official-links/1';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
// Hosts many people share: a link there is official only under the project's own path.
export const SHARED_HOSTS = Object.freeze(['github.com', 'gitlab.com', 'chromewebstore.google.com', 'twitter.com', 'x.com', 'medium.com', 'npmjs.com', 'www.npmjs.com', 't.me', 'discord.gg', 'discord.com']);
const KINDS = ['chain', 'wallet', 'trade', 'games', 'bridge', 'staking', 'nft', 'explorer', 'tools', 'token'];

/** A checked https site -> { url, host, path } or throws. */
export function parseSite(url) {
  const u = new URL(String(url));
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) throw new Error(`not a plain https site: ${url}`);
  return { url: `${u.origin}${u.pathname.replace(/\/$/, '')}`, host: u.hostname.toLowerCase(), path: u.pathname.replace(/\/$/, '') };
}

/** "A Few Pools'" and "KoinDX's". */
export const owns = (name) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

const clean = (text, max) => String(text ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);

/**
 * Builds the open file from the repo's checked lists. projects: data/projects.json. known: known contracts
 * list. watchlist: upgrade watch list. tokenList: verified token list.
 */
export function buildDirectory({ projects, known = null, watchlist = null, tokenList = null, updated }) {
  const out = [];
  const tokens = tokenList?.tokens ?? [];
  const seenSites = new Map();
  const addSite = (project, url) => {
    const site = parseSite(url);
    if (seenSites.has(site.url) && seenSites.get(site.url) !== project.id) throw new Error(`${site.url} is listed for two projects`);
    seenSites.set(site.url, project.id);
    return site.url;
  };
  for (const p of projects?.projects ?? []) {
    if (!/^[a-z0-9-]{2,40}$/.test(p.id) || !KINDS.includes(p.kind)) throw new Error(`bad project ${p.id}`);
    const contracts = [];
    const add = (address, name) => { if (ADDRESS.test(address) && !contracts.some((c) => c.address === address)) contracts.push({ address, name: clean(name, 80) }); };
    if (p.system) for (const c of watchlist?.contracts ?? []) if (c.group === 'system') add(c.address, c.name);
    if (p.project) for (const c of known?.contracts ?? []) if (c.project === p.project) add(c.address, c.name);
    if (p.watchPrefix) for (const c of watchlist?.contracts ?? []) if (c.group === 'app' && String(c.name).startsWith(p.watchPrefix)) add(c.address, c.name);
    for (const symbol of p.tokens ?? []) {
      const t = tokens.find((x) => x.symbol === symbol);
      if (!t) throw new Error(`${p.id}: token ${symbol} is not on the verified token list`);
      add(t.address, `${t.name} (${t.symbol}) token`);
    }
    out.push({ id: p.id, name: clean(p.name, 60), kind: p.kind, about: clean(p.about, 200), sites: p.sites.map((s) => addSite(p, s)), contracts, source: clean(p.source, 200), ...(p.warning ? { warning: clean(p.warning, 300) } : {}) });
  }
  // Every other verified token with its own website.
  const claimed = new Set(out.flatMap((p) => p.contracts.map((c) => c.address)));
  for (const t of tokens) {
    if (!t.website || claimed.has(t.address)) continue;
    let site;
    try {
      site = parseSite(t.website);
    } catch {
      continue;
    }
    const project = { id: `token-${String(t.symbol).toLowerCase().replace(/[^a-z0-9]/g, '')}`, kind: 'token' };
    if (seenSites.has(site.url)) continue; // a site that already belongs to a project above
    out.push({ id: project.id, name: clean(`${t.name} (${t.symbol})`, 60), kind: 'token', about: clean(`The ${t.symbol} token's website, from the verified token list.`, 200), sites: [addSite(project, t.website)], contracts: [{ address: t.address, name: clean(`${t.name} (${t.symbol}) token`, 80) }], source: 'the verified token list' });
  }
  return { standard: STANDARD, name: 'Koinos official links', network: 'mainnet', updated, about: 'Each Koinos project\'s real websites and contracts, checked by Koinos Tools. Anything not listed here is unknown, not necessarily fake.', projects: out };
}

/** Problems with a directory file ([] when it can be trusted). */
export function validateDirectory(file) {
  const problems = [];
  if (file?.standard !== STANDARD) problems.push('wrong standard');
  if (!Array.isArray(file?.projects)) return [...problems, 'no projects'];
  const ids = new Set();
  for (const p of file.projects) {
    if (!/^[a-z0-9-]{2,40}$/.test(String(p?.id)) || ids.has(p.id)) problems.push(`bad or repeated id ${String(p?.id).slice(0, 40)}`);
    ids.add(p?.id);
    if (!KINDS.includes(p?.kind)) problems.push(`${p?.id}: bad kind`);
    if (!Array.isArray(p?.sites) || !p.sites.length) problems.push(`${p?.id}: no sites`);
    if (p?.warning !== undefined && (typeof p.warning !== 'string' || !p.warning || p.warning.length > 300)) problems.push(`${p?.id}: bad warning`);
    for (const s of p?.sites ?? []) { try { parseSite(s); } catch { problems.push(`${p.id}: bad site`); } }
    for (const c of p?.contracts ?? []) if (!ADDRESS.test(String(c?.address))) problems.push(`${p.id}: bad contract address`);
  }
  return problems;
}

// ---- is this link real? ----

/** The part of a host people read as its name: "docs.koindx.com" -> "koindx". */
export function mainLabel(host) {
  const parts = String(host).toLowerCase().split('.').filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  const twoPart = parts.length >= 3 && ['co', 'com', 'net', 'org'].includes(parts.at(-2)) && parts.at(-1).length === 2;
  return parts.at(twoPart ? -3 : -2);
}

/** A label with the usual swaps undone (0 for o, 1 for l, rn for m...) and dashes dropped. */
export function skeleton(label) {
  return String(label).toLowerCase().replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[0]/g, 'o').replace(/[1|]/g, 'l')
    .replace(/3/g, 'e').replace(/5/g, 's').replace(/4/g, 'a').replace(/7/g, 't').replace(/-/g, '').replace(/i/g, 'l');
}

/** Edit distance, capped (stops early above max). */
export function distance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...row) > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

// Hosts where anyone can get <name>.<host> for free: GitHub Pages and Cloudflare Pages (Koinos Tools, the book and
// Pocket Signer live on pages.dev since 2026-12-10).
export const OWNER_SUFFIXES = Object.freeze(['.github.io', '.pages.dev']);
const ownerSuffix = (host) => OWNER_SUFFIXES.find((x) => String(host).endsWith(x)) ?? null;
export const isOwnerHost = (host) => ownerSuffix(host) !== null;

// Addresses Koinos Tools used before 2026-12-10 (GitHub suspended the account; the sites moved to Cloudflare Pages).
// They are gone, and the names could one day belong to someone else: never "official" again.
export const RETIRED = Object.freeze([
  { host: 'bawcejawn.github.io', now: 'https://koinos-tools.pages.dev' },
  { host: 'sams-koinos-book.github.io', now: 'https://sams-koinos-book.pages.dev' },
  { host: 'pocket-signer.github.io', now: 'https://pocket-signer.pages.dev' },
]);
// Accounts on a shared host that are no longer ours: every page under them is retired too (audit AB-129). Empty since
// 2026-12-12: GitHub gave the bawcejawn account back, and the repo lives there again (GitLab keeps a backup copy).
export const RETIRED_ACCOUNTS = Object.freeze([]);

// The account or listing name on a shared host: github.com/<owner>, x.com/<handle>, a Chrome Web Store
// listing's name (/detail/<name>/<id>), <owner>.github.io, <project>.pages.dev.
export function sharedName(host, path) {
  const parts = String(path).split('/').filter(Boolean).map((x) => x.toLowerCase());
  const suffix = ownerSuffix(host);
  if (suffix) return host.slice(0, -suffix.length);
  if (host === 'chromewebstore.google.com') return parts[0] === 'detail' ? (parts[1] ?? null) : null;
  return parts[0] ?? null;
}

// x.com and twitter.com are the same place.
const sameSharedHost = (host) => (host === 'x.com' ? 'twitter.com' : host);

function siteMatches(site, host, path) {
  const s = parseSite(site);
  host = sameSharedHost(host);
  const shared = SHARED_HOSTS.includes(s.host) || isOwnerHost(s.host);
  const hostOk = host === s.host || (!isOwnerHost(s.host) && host === `www.${s.host}`) || (!shared && host.endsWith(`.${s.host}`));
  if (!hostOk) return false;
  if (!s.path) return true;
  const p = path.replace(/\/$/, '');
  return p === s.path || p.startsWith(`${s.path}/`);
}

/**
 * What a pasted link is. Returns { level: 'official' | 'danger' | 'warning' | 'unknown', text, project?, host }.
 *   official: a project's real site. danger: looks made to pass for a project's site. warning: uses a project's
 *   name but is not on the list, or is not https. unknown: nothing to say.
 */
export function checkLink(input, directory, reports = null) {
  const r = checkLinkOnly(input, directory);
  // A checked scam report wins over everything but the exact site a project lists (a taken-over part of one still counts).
  const found = reports && r.host ? findReport(reports, input) : null;
  const report = found && !(r.level === 'official' && r.project.sites.some((s) => cleanTarget('site', s) === found.target)) ? found : null;
  return report ? { level: 'danger', text: `${reportLine(report)} Do not open it.`, host: r.host, report } : r;
}

function checkLinkOnly(input, directory) {
  let u;
  const raw = String(input ?? '').trim();
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { level: 'unknown', text: 'That is not a web address. Paste the whole link, like https://example.com.', host: null };
  }
  if (!['https:', 'http:'].includes(u.protocol)) return { level: 'danger', text: `This is not a web page (${u.protocol}). Do not open it.`, host: null };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const projects = directory?.projects ?? [];
  if (u.username || u.password) {
    return { level: 'danger', text: `This link hides its real address: it goes to ${host}, not to what is written before the @.`, host };
  }
  const account = u.pathname.split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
  const retired = RETIRED.find((r) => r.host === host) ?? RETIRED_ACCOUNTS.find((r) => r.host === host && r.account === account);
  if (retired) {
    return { level: 'danger', text: `This is an old address that is no longer ours. It moved to ${retired.now}. Do not type a key or connect a wallet there.`, host, real: retired.now };
  }
  for (const p of projects) {
    if (p.sites.some((s) => siteMatches(s, host, u.pathname))) {
      if (u.protocol !== 'https:') return { level: 'warning', text: `This is ${owns(p.name)} site, but the link is not secure (http). Use https://${host} instead.`, project: p, host };
      // The real site of a project that is not safe to use now (hacked, paused): real, but never "official, go ahead".
      if (p.warning) return { level: 'warning', text: `This is ${owns(p.name)} real site, but ${p.warning}`, project: p, host };
      return { level: 'official', text: `This is ${owns(p.name)} real site.`, project: p, host };
    }
  }
  // "afewpools.com.claim-now.xyz": the real name is only the start; the site is someone else's.
  for (const p of projects) {
    for (const site of p.sites) {
      const s = parseSite(site);
      if (!SHARED_HOSTS.includes(s.host) && host.startsWith(`${s.host}.`)) {
        return { level: 'danger', text: `This is NOT ${p.name}. The address starts with ${s.host}, but the site is really ${host.slice(s.host.length + 1)}. Do not open it.`, project: p, host, real: s.host };
      }
    }
  }
  // A shared host (GitHub, the Chrome Web Store, X...): a look-alike account or listing name.
  if (SHARED_HOSTS.includes(host) || isOwnerHost(host)) {
    const name = sharedName(host, u.pathname);
    const sameHost = (a, b) => sameSharedHost(a) === sameSharedHost(b) || (isOwnerHost(a) && isOwnerHost(b));
    for (const p of projects) {
      for (const site of p.sites) {
        const s = parseSite(site);
        const real = sameHost(s.host, host) ? sharedName(s.host, s.path) : null;
        if (!real || !name || real.length < 4) continue;
        const a = skeleton(name); const b = skeleton(real);
        if (name === real && host !== 'chromewebstore.google.com') {
          return { level: 'warning', text: `This is ${owns(p.name)} account, but this page is not one we list (${s.url}). Check it is what you expect.`, project: p, host, real: s.url };
        }
        if (a === b || distance(a, b, 1) <= 1 || (host === 'chromewebstore.google.com' && a.includes(b))) {
          return { level: 'danger', text: `This is NOT ${p.name}. The real one is ${s.url}. Do not install or connect anything from this link.`, project: p, host, real: s.url };
        }
        if (b.length >= 5 && a.includes(b)) {
          return { level: 'warning', text: `This uses the name ${p.name}, but it is not ${owns(p.name)} own (${s.url}). Be careful.`, project: p, host, real: s.url };
        }
      }
    }
  }
  if (host.split('.').some((part) => part.startsWith('xn--'))) {
    return { level: 'danger', text: 'This address uses look-alike letters from other alphabets. Real Koinos sites never do. Do not open it.', host };
  }
  const label = mainLabel(host);
  const sk = skeleton(label);
  const candidates = projects.flatMap((p) => p.sites.map((site) => ({ p, s: parseSite(site) })))
    .filter(({ s }) => !(SHARED_HOSTS.includes(s.host) || isOwnerHost(s.host)) && mainLabel(s.host).length >= 5)
    .map((c) => ({ ...c, real: mainLabel(c.s.host), realSk: skeleton(mainLabel(c.s.host)) }));
  const pretend = (c) => ({ level: 'danger', text: `This is NOT ${c.p.name}. It is made to look like ${c.s.host}. Do not connect a wallet or type anything there.`, project: c.p, host, real: c.s.host });
  // 1. The same name on another domain, or the same name with swapped letters (0 for o, rn for m...).
  const same = candidates.find((c) => label === c.real || sk === c.realSk);
  if (same) return pretend(same);
  // 2. One letter off (two for long names): a typo-squat.
  const near = candidates.find((c) => distance(sk, c.realSk, 2) <= (c.realSk.length >= 8 ? 2 : 1));
  if (near) return pretend(near);
  // 3. Uses a project's name with extra words ("koindx-airdrop"): not on the list, so be careful.
  const uses = candidates.find((c) => sk.includes(c.realSk));
  if (uses) {
    return { level: 'warning', text: `This site uses the name ${uses.p.name}, but it is not on our list of ${owns(uses.p.name)} sites (${uses.p.sites.map((x) => parseSite(x).host).join(', ')}). Be careful.`, project: uses.p, host, real: uses.s.host };
  }
  return { level: 'unknown', text: `${host} is not on our list. That does not make it fake, but never type a seed phrase or key on any site.`, host };
}

/** The project a contract address belongs to, or null. */
export function projectOfContract(address, directory) {
  for (const p of directory?.projects ?? []) {
    const c = p.contracts.find((x) => x.address === String(address).trim());
    if (c) return { project: p, contract: c };
  }
  return null;
}
