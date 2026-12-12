// Token logos (item 87): only logos from profiles the token's own address signed get in; the files on the site match.
// Keys are made at run time for the test only (never real ones).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { FORMAT, makeLogo, profileMessage, signProfile } from '../../token-profile/src/token-profile.js';
import { LOGO_FORMAT, buildLogos, logoMap, validateLogos } from '../src/logos.js';
import { writeLogos } from '../src/logos-cli.js';

const newKey = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6, 5]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const when = new Date('2026-12-11T04:00:00Z');

async function profile(key, { bytes = PNG, signer = key, name = 'Bun Token' } = {}) {
  const logo = bytes ? await makeLogo(bytes) : null;
  const message = profileMessage({ token: key.getAddress(), name, logoSha: logo?.sha ?? '', date: when });
  return { message, signature: await signProfile(signer, message), ...(logo ? { logo: { type: logo.type, data: logo.data } } : {}) };
}

test('only signed logos: a profile without a logo or signed by another wallet adds nothing', async () => {
  const [a, b, c, d] = [newKey(), newKey(), newKey(), newKey()];
  const tampered = await profile(d);
  tampered.logo.data = Buffer.from(JPG).toString('base64');
  tampered.logo.type = 'jpeg';
  const data = { format: FORMAT, profiles: [await profile(a), await profile(b, { bytes: JPG, name: 'Ant' }), await profile(c, { bytes: null }), await profile(newKey(), { signer: a }), tampered] };
  const { index, files } = await buildLogos(data);
  assert.equal(index.format, LOGO_FORMAT);
  assert.deepEqual(index.logos.map((l) => l.token).sort(), [a.getAddress(), b.getAddress()].sort());
  const la = index.logos.find((l) => l.token === a.getAddress());
  assert.equal(la.file, `logos/${a.getAddress()}.png`);
  assert.equal(la.type, 'image/png');
  assert.equal(la.bytes, PNG.length);
  assert.equal(la.url, `https://koinos-tools.pages.dev/token-list/logos/${a.getAddress()}.png`);
  assert.equal(index.logos.find((l) => l.token === b.getAddress()).file, `logos/${b.getAddress()}.jpg`);
  assert.deepEqual(Buffer.from(files.find((f) => f.name.endsWith('.png')).bytes), Buffer.from(PNG));
  assert.deepEqual(validateLogos(index), []);
  assert.equal(logoMap(index).get(a.getAddress()).sha256, la.sha256);
});

test('a damaged list is refused whole (no logos), never half-used', () => {
  const token = newKey().getAddress();
  const good = { token, name: 'x', file: `logos/${token}.png`, type: 'image/png', sha256: 'a'.repeat(64) };
  assert.deepEqual(validateLogos({ format: LOGO_FORMAT, logos: [good] }), []);
  for (const bad of [
    { ...good, file: '../evil.png' },
    { ...good, file: `logos/${newKey().getAddress()}.png` },
    { ...good, file: `logos/${token}.svg` },
    { ...good, type: 'image/svg+xml' },
    { ...good, token: 'nope' },
    { ...good, sha256: 'z' },
  ]) {
    assert.notDeepEqual(validateLogos({ format: LOGO_FORMAT, logos: [bad] }), [], JSON.stringify(bad));
    assert.equal(logoMap({ format: LOGO_FORMAT, logos: [good, bad] }).size, 0);
  }
  assert.notDeepEqual(validateLogos({ format: LOGO_FORMAT, logos: [good, good] }), []);
  assert.equal(logoMap(null).size, 0);
  assert.equal(logoMap({ format: 'other', logos: [] }).size, 0);
});

test('the command writes the files, removes ones no profile has, and --check spots a stale list', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'logos-'));
  const key = newKey();
  const profiles = join(dir, 'profiles.json');
  writeFileSync(profiles, JSON.stringify({ format: FORMAT, profiles: [await profile(key)] }));
  mkdirSync(join(dir, 'logos'));
  writeFileSync(join(dir, 'logos', 'old.png'), 'x');
  const log = () => {};
  await assert.rejects(writeLogos({ profiles, out: dir, check: true, log }), /out of date/);
  assert.equal(await writeLogos({ profiles, out: dir, log }), 1);
  assert.deepEqual(readdirSync(join(dir, 'logos')), [`${key.getAddress()}.png`]);
  assert.equal(await writeLogos({ profiles, out: dir, check: true, log }), 1);
  writeFileSync(join(dir, 'logos', `${key.getAddress()}.png`), 'swapped');
  await assert.rejects(writeLogos({ profiles, out: dir, check: true, log }), /out of date/);
});

test("the site's logo list is up to date with the listed profiles", async () => {
  await writeLogos({ check: true, log: () => {} });
  const index = JSON.parse(readFileSync(new URL('../../../site/token-list/logos.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateLogos(index), []);
});
