// Scans the repo for anything that looks like a private key, seed phrase or access token.
// Run it with:  npm run check-secrets
// The tests run it too, so CI fails if a secret is ever committed.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(text) {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes = [];
  while (value > 0n) {
    bytes.unshift(Number(value % 256n));
    value /= 256n;
  }
  for (const char of text) {
    if (char !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest();
}

// True when text is a real WIF private key (the format Koinos wallets export):
// version byte 0x80, 32 key bytes, optional 0x01 compression flag, valid checksum.
export function isWif(text) {
  const bytes = base58Decode(text);
  if (!bytes || (bytes.length !== 37 && bytes.length !== 38)) return false;
  if (bytes[0] !== 0x80) return false;
  if (bytes.length === 38 && bytes[33] !== 0x01) return false;
  const body = bytes.subarray(0, bytes.length - 4);
  const checksum = sha256(sha256(body)).subarray(0, 4);
  return checksum.equals(Buffer.from(bytes.subarray(bytes.length - 4)));
}

const RULES = [
  {
    name: 'PEM private key',
    pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g,
  },
  {
    name: 'hex private key next to a key/secret label',
    pattern: /(?:priv(?:ate)?[_\s-]?key|secret(?:[_\s-]?key)?|seed)["'\s]*[:=]\s*["']?(?:0x)?[0-9a-fA-F]{64}\b/gi,
  },
  {
    name: 'GitHub token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g,
  },
  {
    name: 'API key (sk-...)',
    pattern: /\bsk-[A-Za-z0-9_-]{32,}\b/g,
  },
  {
    // 12, 15, 18, 21 or 24 short lowercase words inside quotes looks like a seed phrase.
    name: 'possible seed phrase',
    pattern: /["'`]\s*(?:[a-z]{3,8}\s+){11,23}[a-z]{3,8}\s*["'`]/g,
    check: (match) => [12, 15, 18, 21, 24].includes(match.replace(/["'`]/g, '').trim().split(/\s+/).length),
  },
];

const WIF_CANDIDATE = /\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/g;

// Returns a list of { line, rule } findings for one piece of text.
export function scanText(text) {
  const findings = [];
  const lineOf = (index) => text.slice(0, index).split('\n').length;
  for (const rule of RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      if (rule.check && !rule.check(match[0])) continue;
      findings.push({ line: lineOf(match.index), rule: rule.name });
    }
  }
  for (const match of text.matchAll(WIF_CANDIDATE)) {
    if (isWif(match[0])) findings.push({ line: lineOf(match.index), rule: 'WIF private key' });
  }
  return findings;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'coverage', 'local-chain-data', 'test-results']);
// Generated copies of installed packages and tool code (scripts/build-site.js), git-ignored.
const SKIP_PATHS = new Set([join('site', 'lib')]);
const BINARY_EXT = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|zip|gz|wasm|pdf)$/i;

function listFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const path = join(dir, entry.name);
          if (!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(relative(root, path))) walk(path);
        } else if (entry.isFile()) {
          files.push(relative(root, join(dir, entry.name)));
        }
      }
    };
    walk(root);
    return files;
  }
}

export function scanRepo(root) {
  const results = [];
  for (const file of listFiles(root)) {
    if (BINARY_EXT.test(file)) continue;
    let text;
    try {
      if (statSync(join(root, file)).size > 2_000_000) continue;
      text = readFileSync(join(root, file), 'utf8');
    } catch {
      continue;
    }
    for (const finding of scanText(text)) results.push({ file, ...finding });
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const findings = scanRepo(root);
  if (findings.length === 0) {
    console.log('No secrets found.');
  } else {
    for (const f of findings) console.error(`${f.file}:${f.line}  ${f.rule}`);
    console.error(`\n${findings.length} possible secret(s) found. Remove them before committing.`);
    process.exitCode = 1;
  }
}
