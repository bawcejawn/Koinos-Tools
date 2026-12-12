// Starter app: copies tools/starter-app/template from ONE pinned Koinos Tools commit into a new folder, checks every
// file against the fingerprint in the command before writing anything, then runs npm install and npm start.
// The command on the starter-app page downloads this file from that same commit and checks its SHA-256 first.
// Needs Node.js 22+. No libraries. It never asks for a key.
//
//   node get-starter.mjs <commit> <fingerprint> [folder]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = 'bawcejawn/Koinos-Tools'; // github.com/bawcejawn/Koinos-Tools
export const API = `https://api.github.com/repos/${REPO}`;
export const RAW = `https://raw.githubusercontent.com/${REPO}`;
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

/** Downloads the template at commit and returns its files, or throws if they do not match the fingerprint. */
export async function download(commit, fingerprint, { fetchFn = fetch } = {}) {
  if (!/^[0-9a-f]{40}$/.test(commit) || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw new Error('Please copy the whole command from the starter-app page: it names the exact version and its fingerprint.');
  }
  // One list of the template's files at that commit (paths relative to the template), then each file's stored bytes.
  const res = await fetchOk(fetchFn, `${API}/git/trees/${commit}:${TEMPLATE}?recursive=1`);
  const list = await res.json();
  if (list.truncated) throw new Error('The file list came back cut short. Try again later.');
  const paths = (list.tree ?? []).filter((item) => item.type === 'blob').map((item) => item.path);
  const entries = [];
  for (const p of paths) {
    if (typeof p !== 'string' || p.startsWith('/') || p.split('/').some((s) => s === '..' || s === '.' || s === '')) throw new Error(`Unexpected file name: ${p}`);
    const file = await fetchOk(fetchFn, `${RAW}/${commit}/${TEMPLATE}/${p.split('/').map(encodeURIComponent).join('/')}`);
    entries.push({ path: p, bytes: Buffer.from(await file.arrayBuffer()) });
  }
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

export async function main(argv = process.argv.slice(2), { fetchFn = fetch, run = spawnSync } = {}) {
  const [commit, fingerprint, folder = 'my-koinos-app'] = argv;
  const entries = await download(commit ?? '', fingerprint ?? '', { fetchFn });
  const root = write(folder, entries);
  console.log(`Copied the starter app (version ${commit.slice(0, 12)}, fingerprint checked) into ${root}`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const opts = { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' };
  if (run(npm, ['install'], opts).status !== 0) throw new Error(`npm install failed. Fix the problem above, then run: cd ${folder}; npm install; npm start`);
  run(npm, ['start'], opts);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The command saved this file in the current folder only to run it: remove it again.
  try { if (/get-starter\.mjs$/.test(process.argv[1])) unlinkSync(process.argv[1]); } catch { /* not important */ }
  main().catch((err) => { console.error(`\n${err.message}\n`); process.exit(1); });
}
