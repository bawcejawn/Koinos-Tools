// Rebuilds a verification record from its public source and checks the result's fingerprint.
// Node only. Needs git and Docker (Docker Desktop on Windows).
//
// Safety: the record's install and build commands are someone else's code, so they only ever run
// inside a throwaway Docker container, never on this computer directly:
//  - the container sees only the downloaded source folder, nothing else on this computer;
//  - no extra rights (--cap-drop ALL, no-new-privileges), limited memory and processes;
//  - it may use the network (many Koinos builds download the protobuf compiler while building),
//    which also means network services on this computer; no files except the source folder;
//  - commands are passed as a list of words (no shell), and the record is checked first;
//  - the .wasm it made is read only if it is a real file inside the source folder.
// Git fetches exactly the commit named, and the commit is checked after the download.

import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { assertRecord, MAX_WASM_BYTES, sha256Hex } from '../verify.js';

export const LIMITS = Object.freeze({
  gitMs: 5 * 60_000,
  installMs: 20 * 60_000,
  buildMs: 20 * 60_000,
  memory: '4g',
  pids: '1024',
});

// Runs a program with a list of arguments (never through a shell). Resolves with its output.
export function run(file, args, { cwd, timeoutMs = 60_000, log, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(file, args, { cwd, env, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const why = error.killed ? `took longer than ${Math.round(timeoutMs / 60_000)} minutes` : `exit code ${error.code}`;
          const tail = String(stderr || stdout || '').trim().split('\n').slice(-15).join('\n');
          reject(new Error(`${file} ${args[0] ?? ''} failed (${why})${tail ? `:\n${tail}` : ''}`));
        } else {
          resolvePromise(String(stdout));
        }
      });
    if (log) child.stdout?.on('data', (d) => log(String(d).trimEnd()));
  });
}

// Downloads exactly record.source.commit into dir. repoUrl is only for tests (a local folder).
// The commit must be on a branch or tag of the named repository. (GitHub also serves commits that
// exist only in someone's fork or in an unmerged pull request through the main repository's
// address; those are refused.) Only the history is downloaded first; files come on checkout.
export async function fetchSource(record, dir, { repoUrl = record.source.repo, runImpl = run } = {}) {
  mkdirSync(dir, { recursive: true });
  // A fresh folder (so no hooks), no saved or typed passwords, symbolic links checked out as plain files,
  // and the text byte for byte as published (Git for Windows would otherwise change every line ending).
  const git = (args, timeoutMs = LIMITS.gitMs) => runImpl('git', [
    '-c', 'core.symlinks=false', '-c', 'credential.helper=', '-c', 'core.askPass=',
    '-c', 'advice.detachedHead=false', '-c', 'protocol.ext.allow=never',
    '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', ...args,
  ], { cwd: dir, timeoutMs, env: GIT_ENV });
  const { commit } = record.source;
  await git(['init', '--quiet']);
  await git(['remote', 'add', 'origin', repoUrl]);
  await git(['fetch', '--quiet', '--filter=blob:none', 'origin',
    '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*']);
  const holders = (await git(['for-each-ref', '--contains', commit, '--format=%(refname)', 'refs/remotes/origin', 'refs/tags'])
    .catch(() => '')).trim();
  if (!holders) {
    throw new Error(`Commit ${commit} is not on any branch or tag of ${record.source.repo}. Stopped.`);
  }
  await git(['checkout', '--quiet', '--detach', commit]);
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  if (head !== commit) throw new Error(`Git gave commit ${head}, not ${commit}. Stopped.`);
  return dir;
}

// Git never asks for a user name or password (a private or deleted repository fails at once).
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' };

// The docker run arguments for one step. Exported so tests can check the safety options.
// extraCa: a certificate file to trust (from NODE_EXTRA_CA_CERTS), for networks behind a company
// proxy. It is mounted read-only.
export function dockerArgs(record, srcDir, command, { extraCa = process.env.NODE_EXTRA_CA_CERTS } = {}) {
  // A comma or quote would change the meaning of --mount.
  if (/[,"\n]/.test(srcDir)) throw new Error('The work folder path has a comma or quote in it; use another folder.');
  const workdir = record.build.workdir === '.' ? '/src' : `/src/${record.build.workdir}`;
  const args = [
    'run', '--rm',
    '--network', 'bridge',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--memory', LIMITS.memory,
    '--pids-limit', LIMITS.pids,
    '--mount', `type=bind,source=${srcDir},target=/src`,
    '--workdir', workdir,
    '--env', 'HOME=/tmp/home',
    '--env', 'CI=true',
    // Package caches inside the container (thrown away with it).
    '--env', 'npm_config_cache=/tmp/npm-cache',
    '--env', 'YARN_CACHE_FOLDER=/tmp/yarn-cache',
  ];
  if (extraCa && existsSync(extraCa) && safeCaFile(extraCa)) {
    args.push('--mount', `type=bind,source=${extraCa},target=/tmp/extra-ca.pem,readonly`, '--env', 'NODE_EXTRA_CA_CERTS=/tmp/extra-ca.pem');
  }
  // On Linux and macOS, run as this user so the files it writes belong to us (Docker Desktop on
  // Windows maps users by itself).
  if (typeof process.getuid === 'function') args.push('--user', `${process.getuid()}:${process.getgid()}`);
  args.push('--entrypoint', command[0], record.build.image, ...command.slice(1));
  return args;
}

// A certificate file is shared with the build only if it holds certificates and nothing private.
export function safeCaFile(path) {
  if (/[,"\n]/.test(path)) return false;
  const text = readFileSync(path, 'utf8');
  return /-----BEGIN CERTIFICATE-----/.test(text) && !/PRIVATE KEY/.test(text);
}

// Reads the .wasm the build made, refusing anything outside the source folder (for example a
// symbolic link the build made to point elsewhere).
export function readOutput(record, srcDir) {
  const root = realpathSync(srcDir);
  const target = resolve(root, record.build.output);
  let real;
  try {
    real = realpathSync(target);
  } catch {
    throw new Error(`The build did not make ${record.build.output}.`);
  }
  const rel = relative(root, real);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
    throw new Error(`${record.build.output} points outside the source folder. Refused.`);
  }
  const stat = statSync(real);
  if (!stat.isFile()) throw new Error(`${record.build.output} is not a file.`);
  if (stat.size > MAX_WASM_BYTES) throw new Error(`${record.build.output} is too big to be a contract.`);
  return new Uint8Array(readFileSync(real));
}

// Makes the record's own small changes to the downloaded source (source.edits), before anything is built.
// Each text must be in its file exactly once, so a change can never land somewhere else.
export function applyEdits(record, srcDir) {
  const root = realpathSync(srcDir);
  const files = new Map(); // every change is found in the text as it was published, never in another change
  for (const { file, find, replace } of record.source.edits ?? []) {
    const target = resolve(root, file);
    if (!existsSync(target)) throw new Error(`The change is for ${file}, which is not in the source.`);
    const rel = relative(root, realpathSync(target));
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || !lstatSync(target).isFile()) throw new Error(`${file} is not a plain file inside the source folder. Refused.`);
    const key = realpathSync(target);
    if (!files.has(key)) {
      const bytes = readFileSync(target);
      const text = bytes.toString('utf8');
      if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`${file} is not a plain text file. Stopped.`);
      files.set(key, { text, changes: [] });
    }
    const { text, changes } = files.get(key);
    const at = text.indexOf(find);
    const again = at < 0 ? -1 : text.indexOf(find, at + 1); // from the next letter on, so overlapping copies count too
    if (at < 0 || again >= 0) throw new Error(`The text to change is in ${file} ${at < 0 ? '0 times' : 'more than once'}, not once. Stopped.`);
    if (changes.some((c) => at < c.at + c.find.length && c.at < at + find.length)) throw new Error(`Two changes touch the same text in ${file}. Stopped.`);
    changes.push({ at, find, replace });
  }
  for (const [path, { text, changes }] of files) {
    let out = text;
    for (const c of changes.sort((x, y) => y.at - x.at)) out = out.slice(0, c.at) + c.replace + out.slice(c.at + c.find.length);
    writeFileSync(path, out);
  }
}

// Rebuilds a record. Returns { match, expected, actual, bytes }.
// workDir: an empty folder for the source (it is not deleted here).
export async function rebuild(record, { workDir, repoUrl, runImpl = run, docker = 'docker', log = () => {} } = {}) {
  assertRecord(record);
  if (!workDir) throw new TypeError('workDir is needed');
  const srcDir = resolve(workDir, 'src');
  log(`Downloading ${record.source.repo} at commit ${record.source.commit}...`);
  await fetchSource(record, srcDir, { repoUrl, runImpl });
  if (record.source.edits) log(`Making the ${record.source.edits.length} change(s) written in the record...`);
  applyEdits(record, srcDir);
  // A .wasm committed in the source at the output path must not count as built: remove it first.
  rmSync(resolve(srcDir, record.build.output), { force: true });
  for (const step of record.build.install) {
    log(`Installing (${step.join(' ')}) in ${record.build.image}...`);
    await runImpl(docker, dockerArgs(record, srcDir, step), { timeoutMs: LIMITS.installMs, log });
  }
  log(`Building (${record.build.command.join(' ')})...`);
  await runImpl(docker, dockerArgs(record, srcDir, record.build.command), { timeoutMs: LIMITS.buildMs, log });
  const bytes = readOutput(record, srcDir);
  const actual = await sha256Hex(bytes);
  return { match: actual === record.codeSha256, expected: record.codeSha256, actual, bytes };
}
