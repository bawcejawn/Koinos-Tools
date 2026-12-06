// Finds published builds of Koinos contracts (wasm files in GitHub releases and npm packages) and
// records the sha256 of each one, so a code family on chain can be matched to its public source.
// Only public files are read; nothing is run. Meant for a GitHub Action (the cloud session cannot
// reach GitHub's API for other repos). Writes one JSON list:
//   [{ codeSha256, source: 'github'|'npm', where, version, file, url }]
//
//   node tools/contract-audit/src/public-builds.js --out public-builds.json

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// npm packages known to ship contract builds (every version is read).
export const NPM_PACKAGES = Object.freeze([
  '@koinosbox/contracts', '@roamin/local-koinos', 'local-koinos', '@koinos/mock-vm',
  '@veive-io/account-as', '@veive-io/mod-sign-mnemonic-as', '@veive-io/mod-allowance-as',
  '@veive-io/mod-validation-signature-as', '@veive-io/mod-execution-any-as', '@veive-io/mod-execution-as',
  '@veive-io/mod-validation-multisign-as', '@veive-io/mod-sign-webauthn-as', '@veive-io/mod-sign-openid-as',
  '@veive-io/verifier-p256', '@veive-io/verifier-rs256', '@veive-io/mod-hooks-as', '@veive-io/mod-validation-as',
  '@veive-io/mod-sign-as',
]);
// GitHub searches for repos whose releases may hold contract builds.
export const GITHUB_QUERIES = Object.freeze(['topic:koinos', 'koinos contract in:name,description', 'koinos in:name']);
const MAX_FILE = 6 * 1024 * 1024;

const sha = (b) => createHash('sha256').update(b).digest('hex');

// The .wasm files in a .tgz (ustar) archive.
export function wasmInTarball(gz) {
  const tar = gunzipSync(gz, { maxOutputLength: 256 * 1024 * 1024 });
  const out = [];
  let pos = 0;
  while (pos + 512 <= tar.length) {
    const header = tar.subarray(pos, pos + 512);
    if (header.every((b) => b === 0)) break;
    const cut = (a, b) => header.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const name = (cut(345, 500) ? `${cut(345, 500)}/` : '') + cut(0, 100);
    const size = parseInt(cut(124, 136).trim() || '0', 8);
    const body = pos + 512;
    if (name.endsWith('.wasm') && size <= MAX_FILE) out.push({ file: name, bytes: tar.subarray(body, body + size) });
    pos = body + Math.ceil(size / 512) * 512;
  }
  return out;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function getBytes(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > 64 * 1024 * 1024) throw new Error(`${url}: too big`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 64 * 1024 * 1024) throw new Error(`${url}: too big`);
  return buf;
}

export async function npmBuilds(log = console.log) {
  const found = [];
  for (const name of NPM_PACKAGES) {
    try {
      const meta = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
      for (const [version, v] of Object.entries(meta.versions ?? {})) {
        try {
          for (const w of wasmInTarball(await getBytes(v.dist.tarball))) {
            found.push({ codeSha256: sha(w.bytes), source: 'npm', where: name, version, file: w.file.replace(/^package\//, ''), url: `https://www.npmjs.com/package/${name}/v/${version}` });
          }
        } catch (e) { log(`${name}@${version}: ${e.message}`); }
      }
    } catch (e) { log(`${name}: ${e.message}`); }
  }
  return found;
}

export async function githubBuilds(token, log = console.log) {
  const headers = { 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const repos = new Set();
  for (const q of GITHUB_QUERIES) {
    for (let page = 1; page <= 3; page += 1) {
      try {
        const r = await getJson(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=100&page=${page}`, headers);
        for (const item of r.items ?? []) repos.add(item.full_name);
        if ((r.items ?? []).length < 100) break;
      } catch (e) { log(e.message); break; }
    }
  }
  const found = [];
  for (const repo of [...repos].sort()) {
    // wasm files kept in the repo itself (default branch), as many Koinos projects do.
    try {
      const info = await getJson(`https://api.github.com/repos/${repo}`, headers);
      const tree = await getJson(`https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`, headers);
      const files = (tree.tree ?? []).filter((t) => t.type === 'blob' && t.path.endsWith('.wasm') && t.size <= MAX_FILE).slice(0, 60);
      for (const f of files) {
        const url = `https://raw.githubusercontent.com/${repo}/${tree.sha}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
        const bytes = await getBytes(url);
        found.push({ codeSha256: sha(bytes), source: 'github', where: repo, version: tree.sha.slice(0, 12), file: f.path, url: `https://github.com/${repo}/blob/${tree.sha}/${f.path}` });
      }
    } catch (e) { log(`${repo} files: ${e.message}`); }
    try {
      const releases = await getJson(`https://api.github.com/repos/${repo}/releases?per_page=50`, headers);
      for (const rel of releases) {
        for (const a of rel.assets ?? []) {
          if (!a.name.endsWith('.wasm') || a.size > MAX_FILE) continue;
          const bytes = await getBytes(a.browser_download_url);
          found.push({ codeSha256: sha(bytes), source: 'github', where: repo, version: rel.tag_name, file: a.name, url: a.browser_download_url });
        }
      }
    } catch (e) { log(`${repo}: ${e.message}`); }
  }
  log(`${repos.size} GitHub repos looked at.`);
  return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : 'public-builds.json';
  const list = [...await npmBuilds(), ...await githubBuilds(process.env.GITHUB_TOKEN)];
  writeFileSync(out, `${JSON.stringify(list, null, 1)}\n`);
  console.log(`${list.length} published wasm builds saved to ${out}.`);
}
