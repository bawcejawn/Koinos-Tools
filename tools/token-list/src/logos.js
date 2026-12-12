// Token logos (item 87): the open logo list wallets and apps can read.
// Every logo comes from a token profile its token's own address signed (tools/token-profile). Nothing else gets in:
// no logo is taken from a person's say-so, a website or the chain. Each logo is saved as its own small file next to
// an index, logos.json, that gives its address, type, size and SHA-256 so an app can check the bytes it loads.

import { readListed } from '../../token-profile/src/token-profile.js';
import { LOGO_BASE, LOGO_FORMAT } from './logo-list.js';

export { LOGO_BASE, LOGO_FORMAT, logoMap, validateLogos } from './logo-list.js';
const EXT = Object.freeze({ png: 'png', jpeg: 'jpg', webp: 'webp' });
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{26,40}$/;

/**
 * The logo list from the listed profiles file: { index, files: [{ name, bytes }] }.
 * The same profiles always give the same files (no times added), so a check can spot a stale list.
 */
export async function buildLogos(profilesData, { now } = {}) {
  const { profiles } = await readListed(profilesData, now ? { now } : {});
  const files = [];
  const logos = [];
  for (const { profile, logo } of profiles) {
    if (!logo || !ADDRESS.test(profile.token)) continue;
    const name = `${profile.token}.${EXT[logo.type]}`;
    files.push({ name, bytes: logo.bytes });
    logos.push({
      token: profile.token,
      name: profile.name,
      file: `logos/${name}`,
      url: `${LOGO_BASE}logos/${name}`,
      type: logo.mime,
      bytes: logo.bytes.length,
      sha256: logo.sha,
      signed: profile.signed.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
  }
  logos.sort((a, b) => a.token.localeCompare(b.token));
  return { index: { format: LOGO_FORMAT, source: `${LOGO_BASE.replace('token-list/', 'token-profile/')}profiles.json`, logos }, files };
}

