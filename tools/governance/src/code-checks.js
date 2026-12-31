// Is the code a proposal would install built from public source? Two sources of answers, both
// files on this site: source verification records (site/source-verification/records/index.json:
// code that rebuilds exactly from public source) and site/governance/code-checks.json (code we tried
// to rebuild from the public source and could not, with what differs). No dependencies.

export const CODE_CHECKS_STANDARD = 'koinos-governance-code-checks/1';
const SHA = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLAIN = /^[^<>`\u0000-\u001f]{1,200}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Problems with a code checks file, in plain words; empty means fine.
export function validateCodeChecks(file) {
  const problems = [];
  if (!isObject(file)) return ['code checks must be a JSON object'];
  if (file.standard !== CODE_CHECKS_STANDARD) problems.push(`standard must be ${CODE_CHECKS_STANDARD}`);
  if (!DATE.test(file.checked ?? '')) problems.push('checked must be a date like 2026-12-05');
  if (!isObject(file.source) || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(file.source.repo ?? '') || !COMMIT.test(file.source.commit ?? '')) {
    problems.push('source must be { repo: https://github.com/owner/name, commit: 40 hex }');
  }
  if (!isObject(file.checks)) return [...problems, 'checks must be an object'];
  for (const [sha, c] of Object.entries(file.checks)) {
    const where = `check ${sha.slice(0, 12)}`;
    if (!SHA.test(sha)) problems.push(`${where}: key must be a code fingerprint (64 hex)`);
    if (!isObject(c)) { problems.push(`${where}: must be an object`); continue; }
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(c.codeName ?? '')) problems.push(`${where}: codeName must be the saved code's name`);
    if (c.result !== 'not-in-public-source') problems.push(`${where}: result must be not-in-public-source (code that rebuilds gets a source verification record)`);
    if (!/^[\w./-]{1,100}$/.test(c.workdir ?? '') || c.workdir.includes('..')) problems.push(`${where}: workdir must be a folder in the source`);
    if (!SHA.test(c.rebuilt ?? '')) problems.push(`${where}: rebuilt must be the fingerprint the source builds to`);
    if (c.rebuilt === sha) problems.push(`${where}: rebuilt equals the code, so it does match: add a source verification record instead`);
    if (!Array.isArray(c.extraMessages) || c.extraMessages.length > 20 || !c.extraMessages.every((m) => typeof m === 'string' && PLAIN.test(m))) problems.push(`${where}: extraMessages must be a short list of plain texts`);
    if (c.note !== undefined && (typeof c.note !== 'string' || !PLAIN.test(c.note))) problems.push(`${where}: note must be short plain text`);
  }
  return problems;
}

// What is known about one code fingerprint: { status: 'verified', name } when a verification
// record exists, { status: 'not-in-public-source', ...check } when we tried and failed, else null.
// verified: Map or object of fingerprint -> record name (from records/index.json).
export function sourceStatus(sha, { verified = {}, checks = null } = {}) {
  if (!SHA.test(sha ?? '')) return null;
  const name = verified instanceof Map ? verified.get(sha) : verified[sha];
  if (name) return { status: 'verified', name };
  const c = checks?.checks?.[sha];
  return c ? { status: 'not-in-public-source', source: checks.source, ...c } : null;
}

// fingerprint -> name, from a source verification records index (only well-formed entries, and
// only code from public source alone: an edited record is the source plus a change the project never published).
export function verifiedFromIndex(index) {
  const out = {};
  for (const r of index?.records ?? []) if (SHA.test(r?.codeSha256 ?? '') && typeof r.name === 'string' && r.edited !== true) out[r.codeSha256] = r.name.slice(0, 80);
  return out;
}

// The plain-words lines for one new code: what the source check found.
export function sourceLines(status, { verified = {}, names = {} } = {}) {
  if (!status) return ['Not checked against public source yet.'];
  if (status.status === 'verified') return [`Matches public source: it rebuilds exactly (source verification record "${status.name}").`];
  const commit = status.source.commit.slice(0, 7);
  const repo = status.source.repo.replace('https://github.com/', '');
  const today = verified[status.rebuilt];
  const lines = [`NOT found in public source. The newest public source (${repo} at ${commit}, ${status.workdir}) builds different code (${status.rebuilt.slice(0, 12)}…${today ? `, which is the code of ${today}` : ''}).`];
  if (status.extraMessages.length) lines.push(`The saved code has checks that source does not: ${status.extraMessages.map((m) => `"${m}"`).join(', ')}.`);
  if (status.note) lines.push(status.note);
  return lines;
}
