// Contract source verification: is the code a Koinos contract runs now the code built from a
// public source? Runs in Node and in the browser (no Node-only imports).
//
// How it decides (see standards/source-verification/README.md):
//  1. Ask the chain for the contract's code fingerprint (system call get_contract_metadata):
//     the SHA-256 of the exact .wasm the contract runs.
//  2. Look for a verification record for that fingerprint. A record names a public commit and
//     the exact build settings, and it was rebuilt from them with the same fingerprint.
//  3. Verified = a record exists for exactly this fingerprint. Anything else is "not verified".

import { utils } from 'koilib';
import { MAINNET_CHAIN_ID, isAddress } from '../../allowances/src/allowances.js';

export { MAINNET_CHAIN_ID, isAddress };

export const STANDARD = 'koinos-source-verification/1';
// Where the published records live (this repo's GitHub Pages site).
export const REGISTRY_URL = 'https://koinos-tools.pages.dev/source-verification/records/';
// Koinos allows contracts up to about 1 MB; anything far bigger is not a contract build.
export const MAX_WASM_BYTES = 4 * 1024 * 1024;

const HEX64 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
// https://github.com/<owner>/<repo>, nothing else (no .git, no sub-pages, no user name).
const GITHUB_REPO = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
// name:tag@sha256:<digest>, the image pinned to one exact build. Docker Hub or ghcr.io only.
// (A first part with a dot would name another registry, so Docker Hub user names may not have one.)
const IMAGE = /^(?:ghcr\.io\/[a-z0-9_-]+\/|[a-z0-9]+(?:[_-][a-z0-9]+)*\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*:[A-Za-z0-9._-]{1,64}@sha256:[0-9a-f]{64}$/;
const MAX_EDITS = 5;
const MAX_EDIT_CHARS = 2000;
const LICENSE = /^[A-Za-z0-9.+-]{1,40}( (AND|OR) [A-Za-z0-9.+-]{1,40})*$/;
const ARG = /^[A-Za-z0-9@%+=:,./_-]{1,200}$/;

// Turns any form the chain or a person gives into 64 lowercase hex characters, or null:
//  "0x1220<sha256>" (koilib's invokeGetContractMetadata), "1220<sha256>", "<sha256>",
//  or base64 / base64url of the multihash bytes (0x12 0x20 + 32 bytes) or of the bare 32 bytes.
export function normalizeCodeHash(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const hex = text.toLowerCase().replace(/^0x/, '');
  if (HEX64.test(hex)) return hex;
  if (/^1220[0-9a-f]{64}$/.test(hex)) return hex.slice(4);
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null;
  let bytes;
  try {
    bytes = utils.decodeBase64url(text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  } catch {
    return null;
  }
  if (bytes.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20) bytes = bytes.slice(2);
  if (bytes.length !== 32) return null;
  return utils.toHexString(bytes).toLowerCase();
}

// SHA-256 of some bytes (a .wasm file), as 64 hex characters. Uses Web Crypto (browser and Node).
export async function sha256Hex(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('expected the file as bytes');
  if (bytes.length > MAX_WASM_BYTES) throw new RangeError(`the file is too big to be a contract (${bytes.length} bytes)`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A .wasm file starts with the bytes \0asm.
export function looksLikeWasm(bytes) {
  return bytes instanceof Uint8Array && bytes.length >= 8 &&
    bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
}

// Reads what code a contract runs. Returns null when the address has no contract (a normal wallet).
// { codeSha256, system, authorizes: { callContract, transactionApplication, uploadContract } }
export async function readCodeInfo(provider, address) {
  if (!isAddress(address)) throw new TypeError('that is not a valid Koinos address');
  const result = await provider.invokeGetContractMetadata(address);
  const meta = result?.value;
  if (!meta || meta.hash === undefined || meta.hash === '' || meta.hash === '0x') return null;
  const codeSha256 = normalizeCodeHash(String(meta.hash));
  if (!codeSha256) throw new Error('The node gave a code fingerprint in a form this tool does not know.');
  return {
    codeSha256,
    system: meta.system === true,
    authorizes: {
      callContract: meta.authorizes_call_contract === true,
      transactionApplication: meta.authorizes_transaction_application === true,
      uploadContract: meta.authorizes_upload_contract === true,
    },
  };
}

function fail(problems, path, message) {
  problems.push(`${path}: ${message}`);
}

function checkString(problems, obj, key, path, { pattern, max = 200, optional = false } = {}) {
  const value = obj?.[key];
  if (value === undefined && optional) return;
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    fail(problems, `${path}.${key}`, `must be text of 1 to ${max} characters`);
  } else if (pattern && !pattern.test(value)) {
    fail(problems, `${path}.${key}`, 'is not in the expected form');
  }
}

// Small, exact changes to the public source (see "When the public source is almost it" in the standard).
// Each is plain text to find, exactly once, in one source file, and the text to put there instead.
function checkEdits(problems, edits) {
  if (!Array.isArray(edits) || edits.length === 0 || edits.length > MAX_EDITS) {
    fail(problems, 'source.edits', `must be a list of 1 to ${MAX_EDITS} { file, find, replace }`);
    return;
  }
  edits.forEach((e, i) => {
    const path = `source.edits[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e) || Object.keys(e).some((k) => !['file', 'find', 'replace'].includes(k))) {
      fail(problems, path, 'must be { file, find, replace }');
      return;
    }
    checkRelativePath(problems, e.file, `${path}.file`);
    if (typeof e.file === 'string' && !e.file.endsWith('.ts')) fail(problems, `${path}.file`, 'must be a contract source file (.ts)');
    for (const key of ['find', 'replace']) {
      if (typeof e[key] !== 'string' || e[key].length === 0 || e[key].length > MAX_EDIT_CHARS || /[^\n\x20-\x7e]/.test(e[key])) {
        fail(problems, `${path}.${key}`, `must be plain text of 1 to ${MAX_EDIT_CHARS} characters`);
      }
    }
    if (e.find === e.replace) fail(problems, path, 'changes nothing');
  });
}

/** True when the record's code is the public source PLUS changes written in the record itself. */
export const hasEdits = (record) => Array.isArray(record?.source?.edits) && record.source.edits.length > 0;

// A path inside the source, like "contracts/token/build/release/token.wasm". No "..", no absolute paths.
function checkRelativePath(problems, value, path, { wasm = false } = {}) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200 ||
      !/^[A-Za-z0-9._/-]+$/.test(value) || value.startsWith('/') ||
      value.split('/').some((part) => part === '..' || part === '')) {
    fail(problems, path, 'must be a plain path inside the source, like contracts/token (no "..")');
  } else if (wasm && !value.endsWith('.wasm')) {
    fail(problems, path, 'must end in .wasm');
  }
}

function checkCommand(problems, value, path) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
    fail(problems, path, 'must be a list of 1 to 20 words, like ["npm", "ci"]');
    return;
  }
  value.forEach((arg, i) => {
    if (typeof arg !== 'string' || !ARG.test(arg)) fail(problems, `${path}[${i}]`, 'has characters that are not allowed');
  });
}

// An https link with a real host name and no user name or password, up to 200 characters.
export function isWebLink(text) {
  if (typeof text !== 'string' || text.length > 200 || /\s/.test(text)) return false;
  let url;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) && url.href === text;
}

// Checks a verification record. Returns a list of problems (empty when the record is good).
export function recordProblems(record) {
  const problems = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) return ['the record must be a JSON object'];
  const allowed = ['standard', 'codeSha256', 'name', 'description', 'license', 'source', 'build', 'app', 'deployments'];
  for (const key of Object.keys(record)) if (!allowed.includes(key)) fail(problems, key, 'is not a field of this standard');
  if (record.standard !== STANDARD) fail(problems, 'standard', `must be "${STANDARD}"`);
  if (typeof record.codeSha256 !== 'string' || !HEX64.test(record.codeSha256)) fail(problems, 'codeSha256', 'must be 64 lowercase hex characters');
  checkString(problems, record, 'name', 'record', { max: 80 });
  checkString(problems, record, 'description', 'record', { max: 300, optional: true });
  checkString(problems, record, 'license', 'record', { max: 90, pattern: LICENSE });

  const source = record.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    fail(problems, 'source', 'must be an object with repo and commit');
  } else {
    for (const key of Object.keys(source)) if (!['repo', 'commit', 'edits'].includes(key)) fail(problems, `source.${key}`, 'is not a field of this standard');
    checkString(problems, source, 'repo', 'source', { pattern: GITHUB_REPO });
    checkString(problems, source, 'commit', 'source', { pattern: COMMIT, max: 40 });
    if (source.edits !== undefined) checkEdits(problems, source.edits);
  }

  const build = record.build;
  if (!build || typeof build !== 'object' || Array.isArray(build)) {
    fail(problems, 'build', 'must be an object with image, workdir, install, command and output');
  } else {
    for (const key of Object.keys(build)) {
      if (!['image', 'workdir', 'install', 'command', 'output'].includes(key)) fail(problems, `build.${key}`, 'is not a field of this standard');
    }
    checkString(problems, build, 'image', 'build', { pattern: IMAGE, max: 200 });
    if (build.workdir !== '.') checkRelativePath(problems, build.workdir, 'build.workdir');
    if (!Array.isArray(build.install) || build.install.length === 0 || build.install.length > 5) {
      fail(problems, 'build.install', 'must be a list of 1 to 5 commands, each a list of words, like [["npm", "ci"]]');
    } else {
      build.install.forEach((step, i) => checkCommand(problems, step, `build.install[${i}]`));
    }
    checkCommand(problems, build.command, 'build.command');
    checkRelativePath(problems, build.output, 'build.output', { wasm: true });
  }

  if (record.app !== undefined) {
    const app = record.app;
    if (!app || typeof app !== 'object' || Array.isArray(app) || Object.keys(app).some((k) => !['url', 'demo', 'site'].includes(k))) {
      fail(problems, 'app', 'must be { url, demo, site } (demo and site are optional)');
    } else {
      if (!isWebLink(app.url)) fail(problems, 'app.url', 'must be an https:// web address');
      for (const key of ['demo', 'site']) {
        if (app[key] !== undefined && !isWebLink(app[key])) fail(problems, `app.${key}`, 'must be an https:// web address');
      }
    }
  }

  if (record.deployments !== undefined) {
    if (!Array.isArray(record.deployments) || record.deployments.length > 50) {
      fail(problems, 'deployments', 'must be a list of at most 50 { network, address }');
    } else {
      record.deployments.forEach((d, i) => {
        if (!d || typeof d !== 'object' || Object.keys(d).some((k) => !['network', 'address'].includes(k))) {
          fail(problems, `deployments[${i}]`, 'must be { network, address }');
        } else {
          if (d.network !== 'mainnet') fail(problems, `deployments[${i}].network`, 'must be "mainnet"');
          if (!isAddress(d.address)) fail(problems, `deployments[${i}].address`, 'is not a valid Koinos address');
        }
      });
    }
  }
  return problems;
}

export function assertRecord(record) {
  const problems = recordProblems(record);
  if (problems.length) throw new Error(`Not a valid verification record:\n- ${problems.join('\n- ')}`);
  return record;
}

// The record index: every record's fingerprint and name, and where each is known to be deployed.
// edited: true marks code that is the public source plus changes written in the record (hasEdits).
export function buildIndex(records) {
  const sorted = [...records].sort((a, b) => a.codeSha256.localeCompare(b.codeSha256));
  return {
    standard: STANDARD,
    records: sorted.map((r) => ({
      codeSha256: r.codeSha256, name: r.name, ...(hasEdits(r) ? { edited: true } : {}), ...(r.app ? { app: r.app } : {}), deployments: r.deployments ?? [],
    })),
  };
}

export function indexProblems(index) {
  const problems = [];
  if (!index || index.standard !== STANDARD || !Array.isArray(index.records)) return ['not a record index'];
  for (const [i, r] of index.records.entries()) {
    if (!r || !HEX64.test(r.codeSha256 ?? '')) problems.push(`records[${i}].codeSha256 is not 64 hex characters`);
    if (!Array.isArray(r?.deployments)) problems.push(`records[${i}].deployments is not a list`);
    else if (r.deployments.some((d) => d?.network !== 'mainnet' || !isAddress(d?.address))) {
      problems.push(`records[${i}].deployments has an entry that is not { network: "mainnet", address }`);
    }
    if (typeof r?.name !== 'string' || r.name.length > 80) problems.push(`records[${i}].name is not a short text`);
    if (r?.edited !== undefined && r.edited !== true) problems.push(`records[${i}].edited must be true or left out`);
    if (r?.app !== undefined && (!isWebLink(r.app?.url) || ['demo', 'site'].some((k) => r.app[k] !== undefined && !isWebLink(r.app[k])))) {
      problems.push(`records[${i}].app has a link that is not https`);
    }
  }
  return problems;
}

// Gets records from a registry folder (by default this repo's website). fetchImpl is fetch.
export function registry(baseUrl = REGISTRY_URL, { fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
  const base = new URL(baseUrl);
  const getJson = async (name, { missingOk = false } = {}) => {
    let response;
    try {
      response = await fetchImpl(new URL(name, base).href, { cache: 'no-cache' });
    } catch (error) {
      throw new Error(`Could not reach the record list (${error.message}).`);
    }
    if (response.status === 404 && missingOk) return null;
    if (!response.ok) throw new Error(`Could not read the record list (HTTP ${response.status}).`);
    try {
      return await response.json();
    } catch {
      throw new Error('The record list is damaged (not JSON).');
    }
  };
  let index;
  return {
    async record(codeSha256) {
      if (!HEX64.test(codeSha256)) throw new TypeError('a code fingerprint is 64 hex characters');
      const record = await getJson(`${codeSha256}.json`, { missingOk: true });
      if (record === null) return null;
      // A record is only trusted for the fingerprint it names, and only if it is well formed.
      if (recordProblems(record).length || record.codeSha256 !== codeSha256) {
        throw new Error('The record for this fingerprint is damaged; it was not used.');
      }
      return record;
    },
    async index() {
      if (!index) {
        const got = await getJson('index.json');
        if (indexProblems(got).length) throw new Error('The record list is damaged; it was not used.');
        index = got;
      }
      return index;
    },
  };
}

// The whole check for one contract.
// status: "verified" | "not-verified" | "changed" | "not-a-contract"
//  - verified: a record exists for exactly this code. knownDeployment is true only when the record
//    also lists this address; otherwise it may be a copy, and the record's app links are not its own.
//  - changed: this address was verified before (it is listed in a record's deployments), but the
//    code it runs now is different, so it is NOT verified now (the contract was upgraded).
export async function checkContract({ provider, address, records, network = 'mainnet' }) {
  const code = await readCodeInfo(provider, address);
  if (!code) return { status: 'not-a-contract', address };
  const record = await records.record(code.codeSha256);
  if (record) {
    // The same code can be deployed by anyone at any address (a copy of a well-known contract).
    // knownDeployment says whether the record lists THIS address on mainnet; only then are the
    // record's app and website links about this contract.
    const knownDeployment = network === 'mainnet' &&
      (record.deployments ?? []).some((d) => d.network === 'mainnet' && d.address === address);
    return { status: 'verified', address, ...code, record, knownDeployment };
  }
  let earlier = [];
  if (network === 'mainnet') {
    const index = await records.index();
    earlier = index.records.filter((r) => r.deployments.some((d) => d.network === 'mainnet' && d.address === address));
  }
  if (earlier.length) return { status: 'changed', address, ...code, earlier };
  return { status: 'not-verified', address, ...code };
}

// Links for a record: the exact commit on GitHub, and the folder it builds in.
export function sourceLinks(record) {
  const { repo, commit } = record.source;
  const workdir = record.build.workdir === '.' ? '' : `/${record.build.workdir}`;
  return {
    commit: `${repo}/commit/${commit}`,
    tree: `${repo}/tree/${commit}${workdir}`,
  };
}

// One line a person can paste to rebuild the record themselves (see the tool's README).
export function rebuildCommand(codeSha256) {
  if (!HEX64.test(codeSha256)) throw new TypeError('a code fingerprint is 64 hex characters');
  return `npm run verify-source -- rebuild ${codeSha256}`;
}
