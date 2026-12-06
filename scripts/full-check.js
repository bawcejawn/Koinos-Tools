// Runs EVERY test in this repo, one after another, and says plainly what passed and what failed:
// first `npm test` (fast tests and the secret scan), then each end-to-end test (`npm run test:*`),
// most of which start their own local Koinos test chain in Docker. Never touches mainnet.
//
//   npm run full-check                      everything (about 1 to 2 hours)
//   npm run full-check -- --only escrow,multisig   just these (names without "test:")
//   npm run full-check -- --from multisig   start at this one (to finish a run that stopped)
//   npm run full-check -- --list            show the order and stop
//
// Each test's full output is saved in test-results/<name>.log, and a summary in test-results/summary.md
// (that folder is git-ignored). The exit code is 0 only when everything passed.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// The order to run them in: the quick, chain-free ones first, so a missing piece shows up early.
export const FIRST = ['test:burn-rewards', 'test:layout'];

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
  const opts = { only: [], from: '', list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') opts.list = true;
    else if (a === '--only') opts.only = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--from') opts.from = String(argv[++i] ?? '').trim();
    else throw new Error(`Unknown option ${a}. Use --only a,b  --from name  --list`);
  }
  return opts;
}

const minutes = (ms) => `${(ms / 60_000).toFixed(1)} min`;

/** The plain-words summary (Markdown), from [{ name, ok, ms, seed? }]. */
export function formatSummary(results, { started = new Date(), platform = process.platform } = {}) {
  const failed = results.filter((r) => !r.ok);
  const lines = [
    '# Koinos Tools: full test run',
    '',
    `Run on ${started.toISOString()} (${platform}), ${results.length} test groups, ${minutes(results.reduce((s, r) => s + r.ms, 0))} in all.`,
    '',
    failed.length ? `**${failed.length} FAILED:** ${failed.map((r) => r.name).join(', ')}. Send test-results/summary.md and the .log files of the failed ones.` : '**Everything passed.**',
    '',
    '| Test | Result | Time | Stress seed |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.name} | ${r.ok ? 'pass' : 'FAIL'} | ${minutes(r.ms)} | ${r.seeds?.join(' ') || ''} |`),
    '',
  ];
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

function runOne(name, logFile) {
  return new Promise((resolve) => {
    const log = createWriteStream(logFile);
    let text = '';
    const child = spawn(`npm run ${name === 'test' ? 'test --silent' : name}`, { cwd: ROOT, shell: true, env: { ...process.env, FORCE_COLOR: '0' } });
    const take = (chunk) => { text += chunk; log.write(chunk); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => { log.end(); resolve({ ok: code === 0, text }); });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  const runs = planRuns(scripts, opts);
  if (opts.list) { console.log(runs.join('\n')); return; }
  const problems = checkTools();
  if (problems.length) { console.error(`\n${problems.join('\n')}\n`); process.exitCode = 1; return; }
  const dir = join(ROOT, 'test-results') + (process.platform === 'win32' ? '\\' : '/');
  mkdirSync(dir, { recursive: true });
  const started = new Date();
  const results = [];
  for (const [i, name] of runs.entries()) {
    const t0 = Date.now();
    process.stdout.write(`[${i + 1}/${runs.length}] ${name} ... `);
    const r = await runOne(name, `${dir}${name.replace(/[^a-z0-9-]/gi, '_')}.log`);
    const ms = Date.now() - t0;
    results.push({ name, ok: r.ok, ms, seeds: seedsIn(r.text) });
    console.log(`${r.ok ? 'pass' : 'FAIL'} (${minutes(ms)})`);
    writeFileSync(`${dir}summary.md`, formatSummary(results, { started }));
  }
  const summary = formatSummary(results, { started });
  console.log(`\n${summary}`);
  console.log(`Saved: ${dir}summary.md`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
