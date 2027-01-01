// Runs EVERY test in this repo, one after another, and says plainly what passed and what failed:
// first `npm test` (fast tests and the secret scan), then each end-to-end test (`npm run test:*`),
// most of which start their own local Koinos test chain in Docker. Never touches mainnet.
//
//   npm run full-check                      everything (about 1 to 2 hours)
//   npm run full-check -- --only escrow,multisig   just these (names without "test:")
//   npm run full-check -- --from multisig   start at this one (to finish a run that stopped)
//   npm run full-check -- --list            show the order and stop
//   npm run full-check -- --jobs 3          three at a time, each in its own copy of the repo (plan about 2 GB of memory each)
//   npm run full-check -- --at 2027-01-01T00:03:00Z   the tests that need no local chain, as if it were that moment
//
// Each test's full output is saved in test-results/<name>.log, and a summary with the reason for each failure in
// test-results/summary.md (that folder is git-ignored). The exit code is 0 only when everything passed.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInLanes } from './lanes.js';
import { droppedLoadsEnv } from './dropped-loads.js';
import { pretendEnv } from './pretend-time.js';
import { explainFailures } from './failures.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// The order to run them in: the quick, chain-free ones first, so a missing piece shows up early.
export const FIRST = ['test:burn-rewards', 'test:layout'];

/** Every e2e file an npm script runs, following the npm scripts it runs first. */
export function filesOf(scripts, name, seen = new Set()) {
  if (seen.has(name) || !scripts[name]) return [];
  seen.add(name);
  const own = scripts[name].match(/[\w./-]+\.e2e\.js/g) ?? [];
  return [...own, ...[...scripts[name].matchAll(/npm run ([\w:-]+)/g)].flatMap((m) => filesOf(scripts, m[1], seen))];
}

const readRepo = (file) => { try { return readFileSync(join(ROOT, file), 'utf8'); } catch { return ''; } };

/** The ports and Docker project names a test uses, read from its e2e files: two tests that share one can't overlap. */
export function claims(scripts, name, read = readRepo) {
  const found = new Set();
  for (const file of filesOf(scripts, name)) {
    const text = read(file);
    for (const m of text.matchAll(/\b(?:8\d{3}|1\d{4})\b/g)) found.add(m[0]);
    for (const m of text.matchAll(/koinos-tools-[a-z0-9-]+/g)) found.add(m[0]);
  }
  return found;
}

/** True when a test starts a local chain in Docker (its clock is the real one, so --at leaves it out). */
export function usesChain(scripts, name, read = readRepo) {
  return filesOf(scripts, name).some((f) => /from '[^']*local-chain\/src/.test(read(f)));
}

/**
 * True when a run failed because another lane's Docker started or stopped a network while a page was loading: Chromium
 * then drops every open request (ERR_NETWORK_CHANGED, named in the log by dropped-loads.js). Only this cause gets a second run, alone, and the summary says so.
 */
export const networkChanged = (text) => /ERR_NETWORK_CHANGED/.test(text);

/**
 * Scripts that run a chain and a page side by side: their own Docker network would drop the page's files. They need
 * --test-concurrency=1 (tests/full-check.test.js checks there are none).
 */
export function chainBesidePage(scripts, read = readRepo) {
  return Object.keys(scripts).filter((n) => n.startsWith('test:') && (scripts[n].match(/node --test [^&]*/g) ?? []).some((run) => {
    const files = filesOf({ run }, 'run').map(read);
    return files.length > 1 && !run.includes('--test-concurrency=1')
      && files.some((f) => /from '[^']*local-chain\/src/.test(f)) && files.some((f) => /\bchromium\b/.test(f));
  }));
}

/** Which npm scripts to run, in order. */
export function planRuns(scripts, { only = [], from = '' } = {}) {
  const e2e = Object.keys(scripts).filter((n) => n.startsWith('test:')).sort();
  const ordered = ['test', ...FIRST.filter((n) => e2e.includes(n)), ...e2e.filter((n) => !FIRST.includes(n))];
  const short = (n) => (n === 'test' ? 'test' : n.slice(5));
  let list = ordered;
  if (only.length) {
    const want = new Set(only.map((x) => x.replace(/^test:/, '')));
    for (const w of want) if (!ordered.some((n) => short(n) === w)) throw new Error(`No test called "${w}". Use --list to see them.`);
    list = ordered.filter((n) => want.has(short(n)));
  }
  if (from) {
    const i = list.findIndex((n) => short(n) === from.replace(/^test:/, ''));
    if (i < 0) throw new Error(`No test called "${from}" in this run. Use --list to see them.`);
    list = list.slice(i);
  }
  return list;
}

export function parseArgs(argv) {
  const opts = { only: [], from: '', list: false, jobs: 1, at: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') opts.list = true;
    else if (a === '--only') opts.only = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--from') opts.from = String(argv[++i] ?? '').trim();
    else if (a === '--jobs') {
      opts.jobs = Number(argv[++i]);
      if (!Number.isInteger(opts.jobs) || opts.jobs < 1 || opts.jobs > 8) throw new Error('--jobs takes a number from 1 to 8, like --jobs 3');
    } else if (a === '--at') {
      opts.at = String(argv[++i] ?? '').trim();
      pretendEnv(opts.at); // refuses anything that is not a time
    } else throw new Error(`Unknown option ${a}. Use --only a,b  --from name  --jobs 3  --at <time>  --list`);
  }
  return opts;
}

const minutes = (ms) => `${(ms / 60_000).toFixed(1)} min`;

/** The plain-words summary (Markdown), from [{ name, ok, ms, seeds?, why? }] (why: the lines explainFailures gives). */
export function formatSummary(results, { started = new Date(), platform = process.platform, tookMs, at = '' } = {}) {
  const failed = results.filter((r) => !r.ok);
  const lines = [
    '# Koinos Tools: full test run',
    '',
    `Run on ${started.toISOString()} (${platform})${at ? ` as if it were ${at}` : ''}, ${results.length} test groups, ${minutes(tookMs ?? results.reduce((s, r) => s + r.ms, 0))} in all.`,
    '',
    failed.length ? `**${failed.length} FAILED:** ${failed.map((r) => r.name).join(', ')}. Send test-results/summary.md and the .log files of the failed ones.` : '**Everything passed.**',
    '',
    '| Test | Result | Time | Stress seed |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.name} | ${r.ok ? 'pass' : 'FAIL'}${r.again ? ' (second run, alone: a Docker network changed during the first)' : ''} | ${minutes(r.ms)} | ${r.seeds?.join(' ') || ''} |`),
    '',
  ];
  if (failed.length) {
    lines.push('## What failed, and why', '');
    for (const r of failed) lines.push(`### ${r.name}`, '', '```text', ...(r.why ?? []).map((l) => l.replaceAll('```', "'''")), '```', '');
    lines.push(`Fixed it? Run only these again: npm run full-check -- --only ${failed.map((r) => r.name.replace(/^test:/, '')).join(',')}`, '');
  }
  return lines.join('\n');
}

/** Stress seeds printed by a test's output (to replay a failure exactly). */
export function seedsIn(text) {
  return [...String(text).matchAll(/stress seed (\d+)/g)].map((m) => m[1]);
}

function checkTools() {
  const problems = [];
  const docker = spawnSync('docker', ['info'], { stdio: 'ignore', shell: process.platform === 'win32' });
  if (docker.status !== 0) problems.push('Docker is not running. Start Docker Desktop, wait for "Engine running", then try again.');
  const git = spawnSync('git', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  if (git.status !== 0) problems.push('git is missing (the source verification test needs it). Install it with: winget install --id Git.Git -e');
  return problems;
}

/**
 * A copy of the repo as it is now (edits included) for one lane, so two tests never build into the same folder.
 * Its own .git comes along, because some tests ask git which files the repo has.
 */
export function makeLane(base, n) {
  const dir = join(base, `lane-${n}`);
  const skip = /[\\/]\.git$|(^|[\\/])(test-results|e2e-cache|local-chain-data)$/;
  cpSync(ROOT, dir, { recursive: true, filter: (src) => { const r = relative(ROOT, src); return r !== 'node_modules' && !skip.test(r); } });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return dir;
}

function runOne(name, logFile, { cwd = ROOT, env = process.env } = {}) {
  return new Promise((resolve) => {
    const log = createWriteStream(logFile);
    let text = '';
    const child = spawn(`npm run ${name === 'test' ? 'test --silent' : name}`, { cwd, shell: true, env: { ...env, FORCE_COLOR: '0' } });
    const take = (chunk) => { text += chunk; log.write(chunk); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => { log.end(); resolve({ ok: code === 0, text }); });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  const planned = planRuns(scripts, opts);
  const runs = opts.at ? planned.filter((n) => !usesChain(scripts, n)) : planned;
  if (opts.list) { console.log(runs.join('\n')); return; }
  if (!runs.length) throw new Error('Nothing to run: those tests start a local chain, which keeps the real time, so --at can\'t be used with them.');
  const problems = runs.some((n) => usesChain(scripts, n)) ? checkTools() : [];
  if (problems.length) { console.error(`\n${problems.join('\n')}\n`); process.exitCode = 1; return; }
  const dir = join(ROOT, 'test-results') + (process.platform === 'win32' ? '\\' : '/');
  mkdirSync(dir, { recursive: true });
  const env = opts.at ? pretendEnv(opts.at) : process.env;
  const started = new Date();
  const results = [];
  const summaryNow = () => formatSummary([...results].sort((a, b) => runs.indexOf(a.name) - runs.indexOf(b.name)), { started, tookMs: Date.now() - started, at: opts.at });
  const again = [];
  const work = async (name, cwd, { alone = opts.jobs === 1 } = {}) => {
    const t0 = Date.now();
    if (opts.jobs === 1) process.stdout.write(`[${results.length + 1}/${runs.length}] ${name} ... `);
    const r = await runOne(name, `${dir}${name.replace(/[^a-z0-9-]/gi, '_')}.log`, { cwd, env: alone ? env : droppedLoadsEnv(env) });
    const ms = Date.now() - t0;
    if (!r.ok && !alone && networkChanged(r.text)) {
      again.push(name);
      console.log(`${name} ... another test's Docker network changed while its page loaded: it runs again, alone, at the end`);
      return;
    }
    const why = r.ok ? undefined : explainFailures(r.text, { root: cwd });
    results.push({ name, ok: r.ok, ms, seeds: seedsIn(r.text), why, again: again.includes(name) });
    console.log(`${opts.jobs === 1 ? '' : `[${results.length}/${runs.length}] ${name} ... `}${r.ok ? 'pass' : 'FAIL'} (${minutes(ms)})`);
    if (why) console.log(why.join('\n'));
    writeFileSync(`${dir}summary.md`, summaryNow());
  };
  // The fast tests alone first: they use every processor core themselves.
  const rest = runs.filter((n) => n !== 'test');
  if (rest.length < runs.length) await work('test', ROOT, { alone: true });
  const lanes = Math.min(opts.jobs, rest.length);
  if (lanes <= 1) for (const name of rest) await work(name, ROOT);
  else {
    const base = mkdtempSync(join(tmpdir(), 'kt-full-check-'));
    try {
      const copies = Array.from({ length: lanes }, (_, i) => makeLane(base, i + 1));
      const needs = (n) => claims(scripts, n);
      // First the ones without a chain, so no Docker network comes or goes while most pages load.
      await runInLanes(rest.filter((n) => !usesChain(scripts, n)), copies, needs, work);
      await runInLanes(rest.filter((n) => usesChain(scripts, n)), copies, needs, work);
      for (const name of [...again]) await work(name, copies[0], { alone: true });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
  console.log(`\n${summaryNow()}`);
  console.log(`Saved: ${dir}summary.md`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
