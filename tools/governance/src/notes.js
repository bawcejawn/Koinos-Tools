// Plain-words notes for governance proposals (site/governance/notes.json). The chain only says
// "install this code on these contracts"; a note, written and reviewed in this repo, says what that
// means for people, with links to where each fact comes from. No dependencies: browser and Node.js.

export const NOTES_STANDARD = 'koinos-governance-notes/1';
const PROPOSAL_ID = /^0x1220[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_URL = /^https:\/\/(github\.com|koinos-tools\.pages\.dev|koinosscan\.com)\/[\w./%#?=&:+-]+$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Plain text only: no markup characters, so it is safe in a GitHub issue and on the page alike.
const PLAIN = /^[^<>`\u0000-\u001f]+$/;

// Problems with a notes file, in plain words; empty means fine.
export function validateNotes(notes) {
  const problems = [];
  if (!isObject(notes)) return ['notes must be a JSON object'];
  if (notes.standard !== NOTES_STANDARD) problems.push(`standard must be ${NOTES_STANDARD}`);
  if (!isObject(notes.notes)) return [...problems, 'notes.notes must be an object'];
  for (const [key, n] of Object.entries(notes.notes)) {
    const where = `note ${key.slice(0, 20)}`;
    if (!isObject(n)) { problems.push(`${where}: must be an object`); continue; }
    if (!Array.isArray(n.proposals) || !n.proposals.length || !n.proposals.every((id) => PROPOSAL_ID.test(id))) problems.push(`${where}: proposals must list proposal ids (0x1220 + 64 hex)`);
    if (typeof n.title !== 'string' || !PLAIN.test(n.title) || n.title.length > 80) problems.push(`${where}: title must be short plain text`);
    if (typeof n.text !== 'string' || !PLAIN.test(n.text) || n.text.length > 1200) problems.push(`${where}: text must be plain text, at most 1,200 characters`);
    if (!DATE.test(n.written ?? '')) problems.push(`${where}: written must be a date like 2026-12-05`);
    if (!Array.isArray(n.sources) || !n.sources.length) problems.push(`${where}: sources must list where the facts come from`);
    else {
      for (const s of n.sources) {
        if (!isObject(s) || !SOURCE_URL.test(s.url ?? '') || typeof s.label !== 'string' || !PLAIN.test(s.label) || s.label.length > 100) {
          problems.push(`${where}: each source needs an https url (GitHub, this site or koinosscan.com) and a short plain label`);
          break;
        }
      }
    }
  }
  return problems;
}

// The note for one proposal, or null.
export function noteFor(notes, id) {
  if (!isObject(notes?.notes)) return null;
  return Object.values(notes.notes).find((n) => Array.isArray(n?.proposals) && n.proposals.includes(id)) ?? null;
}
