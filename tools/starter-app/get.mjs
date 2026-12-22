// Starter app: copies tools/starter-app/template from ONE pinned Koinos Tools commit (GitHub's .tar.gz of that commit) into a new folder, checks every
// file against the fingerprint in the command before writing anything, then runs npm install and npm start.
// The command on the starter-app page downloads this file from that same commit and checks its SHA-256 first.
// Needs Node.js 22+. No libraries. It never asks for a key.
//
//   node get-starter.mjs <commit> <fingerprint> [folder]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = 'bawcejawn/Koinos-Tools'; // github.com/bawcejawn/Koinos-Tools
// codeload.github.com serves the repo at one commit as a .tar.gz (no API, so no rate limit for shared networks).
export const TARBALL = `https://codeload.github.com/${REPO}/tar.gz/`;
export const TEMPLATE = 'tools/starter-app/template';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Same fingerprint as scripts/installer-pin.js: SHA-256 of "<sha256 of file> <path>\n" lines, paths sorted. */
export function treeSha256(entries) {
  const sorted = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  return sha256(sorted.map((e) => `${sha256(e.bytes)} ${e.path}\n`).join(''));
}

async function fetchOk(fetchFn, url) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Could not download ${url} (HTTP ${res.status}). Check your internet connection and try again.`);
  return res;
}

/** Entries of a tar (ustar plus pax headers, as git archive writes it) as { path, bytes, type }. */
export function untar(buf) {
  const entries = [];
  const str = (b) => b.toString('utf8').replace(/\0.*$/s, '');
  let at = 0;
  let paxPath = null;
  while (at + 512 <= buf.length) {
    const h = buf.subarray(at, at + 512);
    if (h.every((x) => x === 0)) break;
    const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('The download is damaged. Nothing was written.');
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h.subarray(345, 500));
    const name = prefix ? `${prefix}/${str(h.subarray(0, 100))}` : str(h.subarray(0, 100));
    const body = buf.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { paxPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1] ?? null; continue; }
    if (type === 'g') continue;
    entries.push({ path: paxPath ?? name, bytes: body, type });
    paxPath = null;
  }
  return entries;
}

/** The template's files from the repo's tar entries (first folder = "<repo>-<commit>"), paths relative to the template. */
export function templateFiles(entries) {
  const out = [];
  for (const e of entries) {
    const rest = e.path.split('/').slice(1).join('/');
    if (!rest.startsWith(`${TEMPLATE}/`)) continue;
    const p = rest.slice(TEMPLATE.length + 1);
    if (e.type === '5') continue;
    if (e.type !== '0' || !p || p.split('/').some((s) => s === '..' || s === '.' || s === '')) throw new Error(`Unexpected file name: ${p}`);
    out.push({ path: p, bytes: Buffer.from(e.bytes) });
  }
  return out;
}

/** Downloads the template at commit and returns its files, or throws if they do not match the fingerprint. */
export async function download(commit, fingerprint, { fetchFn = fetch } = {}) {
  if (!/^[0-9a-f]{40}$/.test(commit) || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw new Error('Please copy the whole command from the starter-app page: it names the exact version and its fingerprint.');
  }
  const res = await fetchOk(fetchFn, `${TARBALL}${commit}`);
  const entries = templateFiles(untar(gunzipSync(Buffer.from(await res.arrayBuffer()))));
  if (!entries.length) throw new Error('The download has no starter app in it. Nothing was written.');
  const got = treeSha256(entries);
  if (got !== fingerprint) throw new Error(`The download does not match the pinned fingerprint (got ${got}). Nothing was written.`);
  return entries;
}

/** Writes the files into a NEW folder (refuses an existing one). */
export function write(folder, entries) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(folder)) throw new Error('Use letters, numbers, - or _ for the folder name (no spaces), up to 40.');
  const root = resolve(folder);
  if (existsSync(root)) throw new Error(`The folder ${folder} already exists. Pick another name, or delete it first.`);
  for (const e of entries) {
    const to = join(root, ...e.path.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, e.bytes);
  }
  return root;
}

export async function main(argv = process.argv.slice(2), { fetchFn = fetch, run = spawnSync, nodeVersion = process.versions.node, platform = process.platform } = {}) {
  if (Number(nodeVersion.split('.')[0]) < 22) throw new Error(`This needs Node.js 22 or newer; you have ${nodeVersion}. Get the newest one at https://nodejs.org, open a new window, then paste the line again.`);
  const [commit, fingerprint, folder = 'my-koinos-app'] = argv;
  const entries = await download(commit ?? '', fingerprint ?? '', { fetchFn });
  const root = write(folder, entries);
  console.log(`Copied the starter app (version ${commit.slice(0, 12)}, fingerprint checked) into ${root}`);
  // PowerShell's default policy blocks npm.ps1, so every command shown on Windows says npm.cmd.
  const npm = platform === 'win32' ? 'npm.cmd' : 'npm';
  const opts = { cwd: root, stdio: 'inherit', shell: platform === 'win32' };
  if (run(npm, ['install'], opts).status !== 0) throw new Error(`npm install failed. Fix the problem above, then run these one by one:\n  cd "${root}"\n  ${npm} install\n  ${npm} start`);
  console.log(`\nTo start it again later:\n  cd "${root}"\n  ${npm} start\nTo try it with fake coins and no wallet (needs the local test chain): ${npm} run practice\n`);
  run(npm, ['start'], opts);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The command saved this file in the current folder only to run it: remove it again.
  try { if (/get-starter\.mjs$/.test(process.argv[1])) unlinkSync(process.argv[1]); } catch { /* not important */ }
  main().catch((err) => { console.error(`\n${err.message}\n`); process.exit(1); });
}
