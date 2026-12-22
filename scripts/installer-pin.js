// Pinned installers (AB-127). Every copy-paste line that downloads and runs our code names ONE exact commit and
// checks fingerprints before anything runs:
//   - the PowerShell script itself (SHA-256 of its bytes, checked by the line before it runs), and
//   - the code it downloads (a "tree fingerprint", checked by the script before anything is installed).
// Nothing from "main" is ever downloaded by those lines, so a bad commit on main reaches nobody until a person
// re-pins the lines here and the tests pass.
//
// Tree fingerprint = SHA-256 of the text made of one line per file, "<sha256 of the file> <path>\n", paths with "/",
// sorted byte by byte. install.ps1 / scan.ps1 (Get-TreeSha256) and tools/starter-app/get.mjs compute the same number.
//
// Re-pin after changing an installer: commit the change, then
//   node scripts/installer-pin.js <that commit>
// and commit the result (the pin file plus every page and README that shows a line).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const PIN_FILE = 'scripts/installer-pin.json';
// GitHub (github.com/bawcejawn/Koinos-Tools, 2026-12-12). raw.githubusercontent.com serves a file's stored bytes at a
// commit; codeload.github.com serves the archive ZIP (git archive, same bytes as archiveAt below). Both answer scripts.
export const REPO = 'bawcejawn/Koinos-Tools';
export const RAW = `https://raw.githubusercontent.com/${REPO}/`;
export const ZIP = `https://codeload.github.com/${REPO}/zip/`;
/** PowerShell expression for a file's raw link at the commit in $c. */
export const fileUrlPs = (path) => `('${RAW}'+$c+'/${path}')`;
export const STARTER_TEMPLATE = 'tools/starter-app/template';
export const SCRIPTS = Object.freeze({ localChain: 'tools/local-chain/install.ps1', scan: 'tools/token-list/scan.ps1', starter: 'tools/starter-app/get.mjs' });

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Tree fingerprint of [{ path, bytes }]. */
export function treeSha256(entries) {
  const sorted = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  return sha256(sorted.map((e) => `${sha256(e.bytes)} ${e.path}\n`).join(''));
}

/** Every file under dir as { path, bytes } (paths relative, with "/"). */
export function readTree(dir, rel = '', out = []) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) readTree(dir, r, out);
    else out.push({ path: r, bytes: readFileSync(join(dir, r)) });
  }
  return out;
}

function git(args, cwd = ROOT, opts = {}) {
  const r = spawnSync('git', args, { cwd, maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(r.stderr)}`);
  return r.stdout;
}

/** Files in a tar (as git archive writes it: ustar plus pax headers) as { path, bytes }. */
export function untar(buf) {
  const entries = [];
  const str = (b) => b.toString('utf8').replace(/\0.*$/s, '');
  let at = 0;
  let paxPath = null;
  while (at + 512 <= buf.length) {
    const h = buf.subarray(at, at + 512);
    if (h.every((x) => x === 0)) break;
    const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const name = str(h.subarray(345, 500)) ? `${str(h.subarray(345, 500))}/${str(h.subarray(0, 100))}` : str(h.subarray(0, 100));
    const body = buf.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { paxPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1] ?? null; continue; }
    if (type === 'g') continue;
    const path = paxPath ?? name;
    paxPath = null;
    if (type === '0') entries.push({ path, bytes: body });
    else if (type !== '5') throw new Error(`unexpected ${type} entry in the archive: ${path}`);
  }
  return entries;
}

/** Every file at commit exactly as GitHub's archive ZIP unpacks it (git archive: line endings from .gitattributes). */
export const archiveAt = (commit, repo = ROOT) => untar(git(['archive', '--format=tar', commit], repo));

/** Files under prefix at commit as GitHub's archive serves them (get.mjs reads the .tar.gz), paths relative to prefix. */
export function blobsAt(commit, prefix, repo = ROOT) {
  return archiveAt(commit, repo).filter((e) => e.path.startsWith(`${prefix}/`)).map((e) => ({ path: e.path.slice(prefix.length + 1), bytes: e.bytes }));
}

/** Fingerprint of the whole repo at commit, exactly as GitHub's archive ZIP unpacks it. */
export const archiveTreeSha256 = (commit, repo = ROOT) => treeSha256(archiveAt(commit, repo));

/** Fingerprint of one folder at commit, as GitHub's archive serves it. */
export const blobTreeSha256 = (commit, prefix, repo = ROOT) => treeSha256(blobsAt(commit, prefix, repo));

export const fileSha256 = (commit, path, repo = ROOT) => sha256(git(['show', `${commit}:${path}`], repo));

/** The pin for a commit: everything the lines need. */
export function makePin(commit, repo = ROOT) {
  const full = String(git(['rev-parse', '--verify', `${commit}^{commit}`], repo)).trim();
  return {
    commit: full,
    treeSha256: archiveTreeSha256(full, repo),
    starterTreeSha256: blobTreeSha256(full, STARTER_TEMPLATE, repo),
    scripts: Object.fromEntries(Object.values(SCRIPTS).map((p) => [p, fileSha256(full, p, repo)])),
  };
}

export const readPin = (root = ROOT) => JSON.parse(readFileSync(join(root, PIN_FILE), 'utf8'));

/** A PowerShell line that downloads one pinned .ps1, refuses it unless its SHA-256 matches, then runs it. */
function psLine(pin, script, name, extra = '') {
  return `$c='${pin.commit}'; $s=irm ${fileUrlPs(script)}; ` +
    `if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '${pin.scripts[script]}') { throw 'This is not the pinned ${name}. Nothing was run.' }; ` +
    `& ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '${pin.treeSha256}'${extra}`;
}

/** Every line people copy, from the pin. */
export function lines(pin = readPin()) {
  const localChain = psLine(pin, SCRIPTS.localChain, 'install.ps1');
  return {
    localChain,
    localChainFull: `${localChain} -FullCheck`,
    // In a .cmd file % starts a variable: any % in the line is written %%.
    localChainCmd: `powershell.exe -NoProfile -Command "${localChain.replaceAll('%', '%%')}"`,
    scan: psLine(pin, SCRIPTS.scan, 'scan.ps1', ' -Port 8080'),
  };
}

// node scripts/installer-pin.js <commit>: write the pin, then swap the old lines for the new ones everywhere.
export const SHOWN_IN = Object.freeze([
  'tools/local-chain/README.md', 'site/local-chain/index.html', 'site/local-chain/install-koinos-test-chain.cmd',
  'docs/mainnet-readiness.md', 'tools/token-list/README.md', 'tools/starter-app/src/starter-app.js',
  'tools/starter-app/README.md', 'site/starter-app/index.html',
  // The developer pages' "npm install github:…#<commit>" line (tests/developer-examples.test.js).
  'tools/koilib-fixes/README.md', 'site/koilib-fixes/index.html',
  'site/abi-registry/index.html',
  'site/contract-finder/index.html',
  'site/known-contracts/index.html',
  'site/contract-diff/index.html',
  'site/fast-tx-research/index.html',
  'site/event-decoder/index.html',
  'site/mana-budget/index.html',
  'site/game-kit/index.html',
  'site/fair-game-helpers/index.html',
  'site/predeploy-check/index.html',
]);
const htmlEscape = (s) => s.replaceAll('&', '&amp;');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const commit = process.argv[2];
  if (!commit) { console.error('Usage: node scripts/installer-pin.js <commit>'); process.exit(1); }
  const old = readPin();
  const pin = makePin(commit);
  const pairs = [];
  const a = lines(old), b = lines(pin);
  for (const k of Object.keys(a)) pairs.push([a[k], b[k]], [htmlEscape(a[k]), htmlEscape(b[k])]);
  pairs.push([old.commit, pin.commit], [old.starterTreeSha256, pin.starterTreeSha256], [old.scripts[SCRIPTS.starter], pin.scripts[SCRIPTS.starter]]);
  for (const f of SHOWN_IN) {
    let t = readFileSync(join(ROOT, f), 'utf8');
    for (const [x, y] of pairs) t = t.replaceAll(x, y);
    writeFileSync(join(ROOT, f), t);
  }
  writeFileSync(join(ROOT, PIN_FILE), `${JSON.stringify(pin, null, 2)}\n`);
  console.log(`Pinned ${pin.commit}. Check the diff, run npm test, then commit.`);
}
