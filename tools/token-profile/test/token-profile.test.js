// Token profile: messages, links, logos, signatures by the token's own address, listing, share links.
// Keys are made at run time for the test only (never real ones).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import {
  FOOTER, FORMAT, HEADER, LIMITS, addListed, checkLogo, cleanLink, linkLabel, logoType, makeLogo, profileLink, profileMessage,
  readListed, readProfileLink, readProfileMessage, signProfile, verifyProfile,
} from '../src/token-profile.js';
import { run } from '../src/cli.js';

const newKey = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
const SVG = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
const when = new Date('2026-12-11T04:00:00Z');

async function signed(key, extra = {}, logoBytes = PNG) {
  const logo = logoBytes ? await makeLogo(logoBytes) : null;
  const message = profileMessage({ token: key.getAddress(), name: 'Bun Token', about: 'A test token.', links: ['https://example.com', 'https://t.me/bun'], logoSha: logo?.sha ?? '', date: when, ...extra });
  const signature = await signProfile(key, message);
  return { message, signature, logo: logo ? { type: logo.type, data: logo.data } : null };
}

test('the message: fixed first and last line, cleaned text, links checked, read back the same', () => {
  const token = newKey().getAddress();
  const m = profileMessage({ token, name: '  Bun​  Token ', about: 'line one\nline two', links: ['https://example.com/a', 'https://example.com/a', ''], logoSha: 'a'.repeat(64), date: when });
  const lines = m.split('\n');
  assert.equal(lines[0], HEADER);
  assert.equal(lines.at(-1), FOOTER);
  assert.ok(lines.includes('Name: Bun Token'));
  assert.ok(lines.includes('About: line one line two'));
  assert.equal(lines.filter((l) => l.startsWith('Link: ')).length, 1, 'the same link once');
  const back = readProfileMessage(m);
  assert.equal(back.token, token);
  assert.deepEqual(back.links, ['https://example.com/a']);
  assert.equal(back.logoSha, 'a'.repeat(64));
  assert.equal(back.signed.toISOString(), when.toISOString());
  assert.throws(() => profileMessage({ token: 'nope', name: 'x' }), /contract address/);
  assert.throws(() => profileMessage({ token, name: '   ' }), /name/);
  assert.throws(() => profileMessage({ token, name: 'x', links: Array.from({ length: LIMITS.links + 1 }, (_, i) => `https://e${i}.com`) }), /At most/);
});

test('links: https only, no user name, password or port, a real site name', () => {
  assert.equal(cleanLink(' https://Example.com/x '), 'https://example.com/x');
  for (const bad of ['http://example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://example.com:8443', 'https://localhost/', 'data:text/html,hi', 'nope']) {
    assert.throws(() => cleanLink(bad), Error, bad);
  }
  assert.equal(cleanLink(''), null);
  assert.equal(linkLabel('https://t.me/bun'), 'Telegram');
  assert.equal(linkLabel('https://www.example.com/'), 'example.com');
});

test('a message that was edited, reordered or padded is refused', () => {
  const token = newKey().getAddress();
  const m = profileMessage({ token, name: 'Bun', links: ['https://a.com', 'https://b.com'], date: when });
  assert.throws(() => readProfileMessage(m.replace(HEADER, 'Koinos wallet proof')), /not a token profile/);
  assert.throws(() => readProfileMessage(m.replace('Name: Bun', 'Name: Bun\nName: Other')), /order or twice/);
  assert.throws(() => readProfileMessage(m.replace('Link: https://a.com', 'Link: http://a.com')), /damaged/);
  assert.throws(() => readProfileMessage(m.replace(/Signed: .*/, 'Signed: 2026-02-30T00:00:00Z')), /time/);
  assert.throws(() => readProfileMessage(m.replace('Name: Bun', 'Name: Bun‮')), /hidden/);
  assert.throws(() => readProfileMessage(m.replace('Name: Bun\n', 'Name: Bun\nEvil: yes\n')), /does not belong/);
});

test('logos: PNG, JPEG or WebP by their bytes, never SVG; size limit; a swapped logo is caught', async () => {
  assert.equal(logoType(PNG), 'png');
  assert.equal(logoType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1])), 'jpeg');
  assert.equal(logoType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(logoType(SVG), null);
  await assert.rejects(makeLogo(SVG), /not SVG/);
  const big = new Uint8Array(LIMITS.logoBytes + 1);
  big.set(PNG);
  await assert.rejects(makeLogo(big), /smaller/);
  const logo = await makeLogo(PNG);
  const checked = await checkLogo(logo, logo.sha);
  assert.equal(checked.mime, 'image/png');
  assert.deepEqual([...checked.bytes], [...PNG]);
  const other = await makeLogo(Uint8Array.from([...PNG, 9]));
  await assert.rejects(checkLogo(other, logo.sha), /changed/);
  await assert.rejects(checkLogo({ type: 'png', data: Buffer.from(SVG).toString('base64') }, logo.sha), /PNG, JPEG or WebP/);
  await assert.rejects(checkLogo({ type: 'jpeg', data: logo.data }, logo.sha), /PNG, JPEG or WebP/, 'the type must match the bytes');
  await assert.rejects(checkLogo(null, logo.sha), /does not match/);
  assert.equal(await checkLogo(null, null), null);
});

test('only the token\'s own address can sign its profile', async () => {
  const token = newKey();
  const good = await signed(token);
  const r = await verifyProfile(good, { now: when });
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.profile.name, 'Bun Token');
  assert.equal(r.logo.mime, 'image/png');
  const stranger = newKey();
  const fake = { ...good, signature: await stranger.signMessage(good.message).then((s) => (typeof s === 'string' ? s : Buffer.from(s).toString('base64url'))) };
  const f = await verifyProfile(fake, { now: when });
  assert.equal(f.ok, false);
  assert.match(f.problem, /not by the token's own address/);
  const edited = await verifyProfile({ ...good, message: good.message.replace('Bun Token', 'Bun Tokem') }, { now: when });
  assert.equal(edited.ok, false, 'one letter changed: the signature no longer matches');
  assert.equal((await verifyProfile({ ...good, signature: 'x' }, { now: when })).ok, false);
  assert.match((await verifyProfile(good, { now: new Date('2026-12-10T00:00:00Z') })).problem, /future/);
  assert.match((await verifyProfile({ ...good, logo: null }, { now: when })).problem, /logo/);
  await assert.rejects(signProfile(token, 'Koinos wallet proof\nWallet: x'), /not a token profile/, 'the wallet is only ever asked to sign a profile');
});

test('share links keep the profile after # and read back; damaged links are refused', async () => {
  const entry = await signed(newKey());
  const link = profileLink(entry, 'https://koinos-tools.pages.dev/token-profile/');
  const u = new URL(link);
  assert.equal(u.searchParams.get('token'), readProfileMessage(entry.message).token);
  assert.deepEqual(readProfileLink(u.hash), entry);
  assert.equal(readProfileLink(''), null);
  assert.throws(() => readProfileLink('#p=AAAAAAAAAAAA'), /damaged/);
});

test('listing: newest profile per token, bad ones dropped; add refuses a profile that does not check out', async () => {
  const a = newKey();
  const old = await signed(a, { date: new Date('2026-12-01T00:00:00Z') });
  const now = await signed(a, { name: 'Bun Token Two' });
  const b = await signed(newKey(), {}, null);
  let file = { format: FORMAT, profiles: [] };
  file = await addListed(file, old, { now: when });
  file = await addListed(file, b, { now: when });
  file = await addListed(file, now, { now: when });
  assert.equal(file.profiles.length, 2, 'a token\'s new profile replaces its old one');
  const { profiles, dropped } = await readListed({ ...file, profiles: [...file.profiles, { ...b, message: b.message.replace('Bun', 'Bum') }, old] }, { now: when });
  assert.equal(dropped, 1);
  assert.deepEqual(profiles.map((p) => p.profile.name), ['Bun Token', 'Bun Token Two'].sort());
  await assert.rejects(addListed(file, { ...now, signature: b.signature }, { now: when }), /not by the token's own address/);
});

test('the command: add a link, check the file; the published file checks out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'profiles-'));
  const file = join(dir, 'profiles.json');
  writeFileSync(file, JSON.stringify({ format: FORMAT, profiles: [] }));
  const entry = await signed(newKey(), { date: new Date() });
  const quiet = () => {};
  assert.equal(await run(['add', profileLink(entry)], { file, log: quiet }), 1);
  assert.equal(await run(['check'], { file, log: quiet }), 1);
  await assert.rejects(run(['add', 'https://koinos-tools.pages.dev/token-profile/'], { file, log: quiet }), /not a profile link/);
  await assert.rejects(run(['nope'], { file, log: quiet }), /Use:/);
  const published = JSON.parse(readFileSync(new URL('../../../site/token-profile/profiles.json', import.meta.url), 'utf8'));
  assert.equal(published.format, FORMAT);
  assert.equal((await readListed(published)).dropped, 0);
});
