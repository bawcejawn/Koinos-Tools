// The publish gate (audit AB-046, AB-118, AB-010; rebuilt 2026-12-11 after GitHub was lost for good).
// Every build that can be uploaded (npm run build:pages) passes this gate first, on the computer that builds it, so the
// safety check no longer depends on any one service. It refuses, and nothing is built, when:
//   1. the folder is not a git checkout, or HEAD is not the main branch (or the exact commit of origin/main),
//   2. the working tree has any change: edited, staged, deleted or new (not ignored) files,
//   3. HEAD is not the same commit as origin/main (a local commit nobody merged, or a main that is behind),
//   4. any test fails (npm test, the whole suite: the first step of scripts/build-pages.js).
// It never skips a check: there is no switch to turn it off. The site-jobs runner on Carl's PC builds only a fresh
// clone of GitLab main and runs every test before it publishes (projects/koinos-tools/update.mjs), which is the same
// rule; this file makes a hand-made build follow it too.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** Runs a command, returns { status, out } (stdout + stderr). Tests pass their own `exec`. */
export function defaultExec(cmd, args, { cwd, inherit = false } = {}) {
  const win = process.platform === 'win32';
  const r = spawnSync(win && cmd === 'npm' ? 'npm.cmd' : cmd, args, {
    cwd, encoding: 'utf8', shell: win && cmd === 'npm', stdio: inherit ? 'inherit' : 'pipe',
  });
  return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/**
 * The git half of the gate. Returns { ok, commit, problems: [plain sentences] }. Read only: it runs no fetch, so a
 * main that is behind GitLab shows up only after `git fetch` (the message says so).
 */
export function checkTree({ cwd = process.cwd(), exec = defaultExec } = {}) {
  const git = (...a) => exec('git', a, { cwd });
  const problems = [];
  const inside = git('rev-parse', '--is-inside-work-tree');
  if (inside.status !== 0 || inside.out.trim() !== 'true') {
    return { ok: false, commit: null, problems: ['This folder is not a git copy of Koinos Tools, so nobody can tell which code it is. Clone GitLab main and build there.'] };
  }
  const commit = git('rev-parse', 'HEAD').out.trim();
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').out.trim();
  const originMain = git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main');
  const mainSha = originMain.status === 0 ? originMain.out.trim() : null;
  if (branch !== 'main' && !(branch === 'HEAD' && mainSha && commit === mainSha)) {
    problems.push(`This copy is on "${branch === 'HEAD' ? `commit ${commit.slice(0, 8)}` : branch}", not on main. Only main is ever published: run git checkout main, then git pull.`);
  }
  const status = git('status', '--porcelain', '--untracked-files=all');
  if (status.status !== 0) problems.push('git could not read this copy\'s changes.');
  else if (status.out.trim()) {
    const all = status.out.split('\n').filter((l) => l.trim()).map((l) => l.slice(3));
    const files = all.slice(0, 5);
    // A finished build leaves exactly one change: book:forward turned site/book into the forwarding page.
    if (all.every((f) => f.startsWith('site/book/'))) problems.push('An earlier build left the book\'s forwarding page in site/book. Put it back with: git checkout -- site/book ; git clean -fd site/book');
    else problems.push(`This copy has changes that are not on GitLab main (${files.join(', ')}${all.length > 5 ? ', ...' : ''}). Only the exact code of main is ever published: undo them (git stash) or merge them first.`);
  }
  if (!mainSha) problems.push('This copy does not know GitLab main (no origin/main). Clone https://gitlab.com/bawcejawn-group/koinos-tools and build there.');
  else if (commit !== mainSha) problems.push(`This copy (commit ${commit.slice(0, 8)}) is not GitLab main (${mainSha.slice(0, 8)}). Run git pull (git fetch first if main just changed).`);
  return { ok: problems.length === 0, commit, problems };
}

/** SHA-256 over every file (path + bytes) of each folder, in a fixed order: the fingerprint of what gets uploaded. */
export function buildHash(dirs, root = process.cwd()) {
  const h = createHash('sha256');
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const r = `${rel}/${name}`;
      const s = statSync(p);
      if (s.isDirectory()) walk(p, r);
      else if (s.isFile()) { h.update(`${r}\0`); h.update(readFileSync(p)); h.update('\0'); }
    }
  };
  for (const d of dirs) if (existsSync(join(root, d))) walk(join(root, d), d);
  return h.digest('hex');
}
