// Report a scam (item 71): turns checked GitHub reports into an open file, site/report-scam/reports.json
// (standard koinos-scam-reports/1), that the wallet scanner and the address check use to warn everyone.
//
// A report is a GitHub issue made with .github/ISSUE_TEMPLATE/scam-report.yml. Only issues a maintainer
// labelled "scam-confirmed" (and not "scam-rejected") are used, and only three fields are ever published: the
// kind, the address or site, and a reason from the form's fixed list. The person's own words are never copied.
// No network and no dependencies: Node 22+ and browsers. Pages show everything with textContent only.

export const STANDARD = 'koinos-scam-reports/1';
export const CONFIRMED = 'scam-confirmed';
export const REJECTED = 'scam-rejected';
export const REPO = 'bawcejawn/Koinos-Tools'; // back on GitHub since 2026-12-12 (GitLab keeps a backup copy)
export const KINDS = Object.freeze({ 'A token': 'token', 'A contract': 'contract', 'A wallet address': 'wallet', 'A website': 'site' });
export const REASONS = Object.freeze({
  'Fake copy of a real token or app': 'fake-copy',
  'Takes coins (drainer, fake approval)': 'drainer',
  'Fake website': 'fake-site',
  'Fake airdrop or giveaway': 'fake-airdrop',
  'Pretends to be a person or team': 'impersonation',
  'Rug pull (makers took the money)': 'rug-pull',
  'Something else': 'other',
});
export const REASON_WORDS = Object.freeze({
  'fake-copy': 'a fake copy of a real token or app', drainer: 'it takes coins (a drainer or fake approval)', 'fake-site': 'a fake website',
  'fake-airdrop': 'a fake airdrop or giveaway', impersonation: 'it pretends to be a person or team', 'rug-pull': 'a rug pull (its makers took the money)', other: 'a scam',
});
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "### Heading\n\nvalue" sections of a GitHub issue form's body -> { heading: value }. */
export function formFields(body) {
  const out = {};
  const parts = String(body ?? '').slice(0, 20_000).split(/^###\s+/m).slice(1);
  for (const part of parts) {
    const [heading, ...rest] = part.split('\n');
    out[heading.trim()] = rest.join('\n').trim();
  }
  return out;
}

// Sites many people share: a report there is about one page or account (t.me/name), never the whole site.
const SHARED_SITES = new Set(['github.com', 'gitlab.com', 'chromewebstore.google.com', 'twitter.com', 'x.com', 'sites.google.com', 'medium.com', 'npmjs.com', 't.me', 'discord.gg', 'discord.com', 'facebook.com', 'instagram.com', 'youtube.com', 'reddit.com', 'docs.google.com', 'forms.gle', 'bit.ly', 'tinyurl.com', 'linktr.ee']);
const FREE_HOSTS = new Set(['github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'netlify.app', 'vercel.app', 'web.app', 'blogspot.com']); // <anyone>.<host>

/** The reported address or site, cleaned, or null when it is not one. On a shared site: its first page part too (t.me/name). */
export function cleanTarget(kind, text) {
  const raw = String(text ?? '').trim().split(/\s+/)[0] ?? '';
  if (kind === 'site') {
    try {
      const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
      let host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
      const desktop = host.replace(/^(m|mobile)\./, '');
      if (SHARED_SITES.has(desktop)) host = desktop === 'twitter.com' ? 'x.com' : desktop; // one account, one name
      if (!['http:', 'https:'].includes(u.protocol) || !HOST.test(host) || FREE_HOSTS.has(host)) return null;
      if (!SHARED_SITES.has(host)) return host;
      const parts = decodeURIComponent(u.pathname).toLowerCase().split('/').filter((x) => /^[\w@.~+-]+$/.test(x));
      if (host === 't.me' && parts[0] === 's') parts.shift(); // t.me/s/name is the same channel
      // github.com/<name>, x.com/<name>; but npmjs.com/package/<name>, a store's /detail/<name>/<id>, a doc's /document/d/<id>
      const keep = { detail: 3, view: 2, site: 2, package: 2, invite: 2, channel: 2, user: 2, r: 2, c: 2, forms: 4, document: 3, spreadsheets: 3 }[parts[0]] ?? 1;
      return parts.length ? `${host}/${parts.slice(0, keep).join('/')}` : null;
    } catch {
      return null;
    }
  }
  return ADDRESS.test(raw) ? raw : null;
}

/**
 * One issue -> a report, or null when it is not a confirmed, readable report. Reads both shapes: GitLab's issues API
 * ({ iid, description, labels: ['name'] }: where the page's "Report" link files them since the move, audit AB-143)
 * and the old GitHub one ({ number, body, labels: [{ name }] }).
 */
export function reportOf(issue) {
  const labels = (issue?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
  if (!labels.includes(CONFIRMED) || labels.includes(REJECTED) || issue?.pull_request) return null;
  const number = issue.iid ?? issue.number;
  const f = formFields(issue.description ?? issue.body);
  const kind = KINDS[f['What is it?']];
  const reason = REASONS[f['What kind of scam?']];
  const target = kind ? cleanTarget(kind, f['Address or link']) : null;
  if (!kind || !reason || !target || !Number.isInteger(number) || number < 1) return null;
  return { kind, target, reason, issue: number, reported: String(issue.created_at ?? '').slice(0, 10) || null };
}

/**
 * Every issue labelled scam-confirmed, read from GitHub's public issues API (read only, no token: 60 reads an hour is
 * plenty for one run). At most `pages` pages of 100. Only this repo's own issues: no node, no other site. Pull
 * requests (which the API lists as issues too) are skipped by reportOf.
 */
export async function fetchGithubIssues({ fetchFn = globalThis.fetch, pages = 10, timeoutMs = 20_000 } = {}) {
  const all = [];
  for (let page = 1; page <= pages; page += 1) {
    const url = `https://api.github.com/repos/${REPO}/issues?labels=${CONFIRMED}&state=all&per_page=100&page=${page}`;
    const r = await fetchFn(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'koinos-tools-scam-reports' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for the scam reports`);
    const list = await r.json();
    if (!Array.isArray(list)) throw new Error('GitHub did not send a list of issues');
    all.push(...list);
    if (list.length < 100) break;
  }
  return all;
}

/** All issues -> the open file. The oldest report of a target wins; sorted by target. */
export function buildReports(issues, { updated = null } = {}) {
  const byTarget = new Map();
  for (const issue of [...(issues ?? [])].sort((a, b) => a.number - b.number)) {
    const r = reportOf(issue);
    if (r && !byTarget.has(r.target)) byTarget.set(r.target, r);
  }
  return {
    standard: STANDARD,
    name: 'Koinos Tools scam reports',
    network: 'mainnet',
    updated,
    about: `Scam tokens, contracts, wallets and websites reported at https://github.com/${REPO}/issues and checked by hand. Only confirmed reports are listed.`,
    reports: [...byTarget.values()].sort((a, b) => a.target.localeCompare(b.target)),
  };
}

/** Problems with a reports file ([] when it can be trusted). */
export function validateReports(file) {
  const problems = [];
  if (file?.standard !== STANDARD) problems.push('wrong standard');
  if (!Array.isArray(file?.reports)) return [...problems, 'no reports'];
  for (const r of file.reports) {
    const kinds = Object.values(KINDS);
    if (!kinds.includes(r?.kind)) problems.push('bad kind');
    else if (cleanTarget(r.kind, r.target) !== r.target) problems.push(`bad target ${String(r?.target).slice(0, 40)}`);
    if (!Object.values(REASONS).includes(r?.reason)) problems.push('bad reason');
    if (!Number.isInteger(r?.issue) || r.issue < 1) problems.push('bad issue number');
  }
  return problems;
}

/** target -> report, for quick look-ups (addresses and site hosts). */
export function indexReports(file) {
  return new Map((file?.reports ?? []).map((r) => [r.target, r]));
}

/**
 * The report that covers what a person typed, or null: the same address, the same site, or a site under a reported
 * one (app.scam.com when scam.com was reported). index: indexReports(file).
 */
export function findReport(index, text) {
  const raw = String(text ?? '').trim();
  if (ADDRESS.test(raw)) return index.get(raw) ?? null;
  const target = cleanTarget('site', raw) ?? '';
  if (target.includes('/')) return index.get(target) ?? null;
  const parts = target.split('.');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const r = index.get(parts.slice(i).join('.'));
    if (r?.kind === 'site') return r;
  }
  return null;
}

/** One plain line for a report. */
export function reportLine(r) {
  return `Reported as a scam: ${REASON_WORDS[r.reason] ?? 'a scam'} (checked report #${r.issue}).`;
}

/**
 * A link that opens the repo's GitHub issue form (.github/ISSUE_TEMPLATE/scam-report.yml) with the report filled in:
 * the form's fields are filled by their ids (kind, target, reason), and its "### Heading" body is what reportOf reads.
 */
export function reportUrl({ kind, target, reason }) {
  const u = new URL(`https://github.com/${REPO}/issues/new`);
  const kindLabel = Object.keys(KINDS).find((k) => KINDS[k] === kind);
  const reasonLabel = Object.keys(REASONS).find((k) => REASONS[k] === reason);
  const t = String(target ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300);
  u.searchParams.set('template', 'scam-report.yml');
  u.searchParams.set('title', `Scam report: ${t.slice(0, 80)}`);
  if (kindLabel) u.searchParams.set('kind', kindLabel);
  if (t) u.searchParams.set('target', t);
  if (reasonLabel) u.searchParams.set('reason', reasonLabel);
  return u.href;
}

/**
 * A warning to paste in a chat, for people without a GitHub account: one person's words, said to be unchecked. A site
 * is written with [.] so nobody can tap it by accident. target: already cleaned with cleanTarget().
 */
export function warningText({ kind, target, reason }) {
  const what = { token: 'token', contract: 'contract', wallet: 'wallet', site: 'website' }[kind] ?? 'address';
  const shown = kind === 'site' ? String(target).replaceAll('.', '[.]') : String(target);
  return `⚠️ Koinos scam warning. This ${what} may be a scam: ${shown}
Why: ${REASON_WORDS[reason] ?? REASON_WORDS.other}.
Do not ${kind === 'site' ? 'open it, connect a wallet or type a seed phrase there' : 'send to it or approve it'}.
This is one person's warning and nobody has checked it yet. Checked reports: https://koinos-tools.pages.dev/report-scam/`;
}

// ---- same code as a reported scam (item 74) ----

// A code fingerprint shared by more contracts than this is a common template (a standard token, a pool): a scam
// that used it says nothing about the others, so it is never used for a same-code warning.
export const SAME_CODE_MAX_MEMBERS = 25;

/**
 * Code fingerprints of reported scam tokens and contracts: Map codeSha256 -> [report]. reports: indexReports(file);
 * audit: indexAudit(code-audit file). Only code that is NOT a known, named project (confidence "known") and that at
 * most SAME_CODE_MAX_MEMBERS contracts run is kept, so a common template never makes every copy look like a scam.
 */
export function scamCodeIndex(reports, audit) {
  const out = new Map();
  if (!reports?.size || !audit?.byAddress) return out;
  for (const r of reports.values()) {
    if (!['token', 'contract'].includes(r.kind)) continue;
    const family = audit.byAddress.get(r.target);
    if (!family || family.confidence === 'known' || !(family.members <= SAME_CODE_MAX_MEMBERS)) continue;
    out.set(family.codeSha256, [...(out.get(family.codeSha256) ?? []), r]);
  }
  return out;
}

/** The report whose code an address runs (not the address's own report), or null. family: its code family. */
export function sameCodeReport(scamCodes, family, address) {
  const list = family ? scamCodes?.get(family.codeSha256) : null;
  return list?.find((r) => r.target !== address) ?? null;
}

/** One plain line for a same-code warning. */
export function sameCodeLine(r) {
  return `It runs the same code as ${r.target}, which was reported as a scam: ${REASON_WORDS[r.reason] ?? 'a scam'} (checked report #${r.issue}). Same code does not prove the same people are behind it, but treat it with care.`;
}
