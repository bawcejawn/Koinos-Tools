// Reading the open token logo list (logos.json) in a page or an app. No dependencies, no network.
// Made by logos.js from signed token profiles; see tools/token-list/README.md.

export const LOGO_FORMAT = 'koinos-token-logos/1';
export const LOGO_BASE = 'https://koinos-tools.pages.dev/token-list/';
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{26,40}$/;

/** Checks a logos.json read by a page or an app. Returns a list of problems (empty when fine). */
export function validateLogos(data) {
  const problems = [];
  if (data?.format !== LOGO_FORMAT || !Array.isArray(data.logos)) return ['This is not a token logo list.'];
  const seen = new Set();
  for (const l of data.logos) {
    if (!ADDRESS.test(String(l?.token ?? ''))) problems.push('A logo has a bad token address.');
    else if (seen.has(l.token)) problems.push(`${l.token} is listed twice.`);
    else seen.add(l.token);
    if (!/^logos\/[1-9A-HJ-NP-Za-km-z]{26,40}\.(png|jpg|webp)$/.test(String(l?.file ?? '')) || !String(l.file).startsWith(`logos/${l.token}.`)) problems.push(`${l?.token}: bad file name.`);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(l?.type)) problems.push(`${l?.token}: bad type.`);
    if (!/^[0-9a-f]{64}$/.test(String(l?.sha256 ?? ''))) problems.push(`${l?.token}: bad fingerprint.`);
  }
  return problems;
}

/** A map from token address to its logo entry, for a page or an app. Empty when the list is damaged. */
export function logoMap(data) {
  return validateLogos(data).length ? new Map() : new Map(data.logos.map((l) => [l.token, l]));
}
