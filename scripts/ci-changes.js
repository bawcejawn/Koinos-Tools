// Which CI jobs a pull request needs (Carl, 2026-12-08: CI is the bottleneck, but "don't trim too much,
// especially if they are necessary to ensure security and functionality").
//
// Rules, from safest down:
//   - A push to main, a manual run, or anything that is not a pull request runs EVERY job.
//   - The repo-wide jobs (ALWAYS below: the full `npm test` on Windows and Linux with every guard and security test,
//     every page in a browser, the wallet connection, the starter kit) run on every pull request.
//   - A change to any shared file (site/assets, scripts, package files, the workflows, tests/, the local chain,
//     koilib fixes, the kit, site/tools.json, ...) or to any file this script can't place runs EVERY job.
//   - Otherwise a change inside tools/<x>/ or site/<x>/ runs each job that depends on <x>: the job's own tools (named
//     in its steps or in the npm scripts it runs), plus every tool any of their files mentions, followed until
//     nothing new turns up. Reaching any file of a tool reaches all of it (its tools/<x>/ and site/<x>/ folders),
//     so files it loads by computed paths, frames and data files count too: a guess errs on the side of running a job.
//   - Text-only changes (Markdown files) run only the ALWAYS jobs: npm test checks the README and the docs.
//
//   node scripts/ci-changes.js <base-ref> <head-ref>   prints the JSON list of jobs to run (and writes `run=` to
//                                                       $GITHUB_OUTPUT when set)
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const WORKFLOW = '.github/workflows/ci.yml';
/** Jobs that run on every pull request, whatever changed. */
export const ALWAYS = Object.freeze(['changes', 'test', 'layout', 'wallet-connect', 'kit']);
/** site/ folders that belong to a tool folder of another name. */
const SITE_OWNER = Object.freeze({ book: 'book-site', 'book-setup': 'book-site' });
const TEXT_ONLY = /\.md$/i;

/** The jobs of the CI workflow: { id: text of the job }. Plain text parsing, no YAML library. */
export function jobsOf(workflowText) {
  const jobs = {};
  const body = workflowText.split(/^jobs:\s*$/m)[1] ?? '';
  let id = null;
  for (const line of body.split('\n')) {
    const m = /^ {2}([a-z0-9-]+):\s*$/.exec(line);
    if (m) { id = m[1]; jobs[id] = ''; continue; }
    if (id) jobs[id] += `${line}\n`;
  }
  return jobs;
}

/** The text of the npm scripts a job runs, following `npm run` inside scripts too. */
function scriptText(text, scripts, seen = new Set()) {
  let out = '';
  for (const [, name] of text.matchAll(/npm run ([a-z0-9:-]+)/g)) {
    if (seen.has(name) || !scripts[name]) continue;
    seen.add(name);
    out += `${scripts[name]}\n${scriptText(scripts[name], scripts, seen)}`;
  }
  return out;
}

function filesIn(dir) {
  if (!existsSync(dir)) return [];
  if (!statSync(dir).isDirectory()) return [dir];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'build' || name === 'build-test' || name.startsWith('.')) continue;
    out.push(...filesIn(join(dir, name)));
  }
  return out;
}

const CODE = /\.(m?js|ts|html)$/;
// What a file pulls in: imports, dynamic imports, files next to it by URL, scripts and styles of a page.
const PULLS = [
  /\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /new URL\(\s*['"]([^'"]+)['"]\s*,/g,
  /\bfetch\(\s*['"`]([^'"`$]+)/g,
  /\bsrc="([^"#?]+)"/g,
  /\bhref="([^"#?]+\.css)"/g,
];

/** The repo files (relative, forward slashes) and folders a file pulls in. */
function pullsOf(root, file, siteDirs) {
  const text = readFileSync(join(root, file), 'utf8');
  const out = [];
  const dir = file.split('/').slice(0, -1).join('/');
  for (const re of PULLS) {
    for (const [, spec] of text.matchAll(re)) {
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue; // a package or a web address
      let path = join(dir, spec).replace(/\\/g, '/');
      // a page loads the tools' code from site/lib/tools/<x>/..., built from tools/<x>/...
      path = path.replace(/^site\/lib\/tools\//, 'tools/');
      if (path.startsWith('..') || path.startsWith('site/lib/')) continue;
      out.push(path);
    }
  }
  // a browser test opens pages by their folder: '/escrow/', `${base}escrow/?steps=all`, ...
  if (/\/e2e\/|^tests\//.test(file)) {
    for (const [, name] of text.matchAll(/[/'"`}]([a-z0-9-]+)\/(?:index\.html)?(?=[?'"`#])/g)) {
      if (siteDirs.includes(name)) out.push(`site/${name}/index.html`);
    }
  }
  return out;
}

/** The tool folder a repo path belongs to (site/<x> counts as tool <x>), or null. */
function toolOf(path, tools) {
  const m = /^(tools|site)\/([^/]+)(?:\/|$)/.exec(path);
  if (!m) return null;
  const name = m[1] === 'site' ? (SITE_OWNER[m[2]] ?? m[2]) : m[2];
  return tools.includes(name) ? name : null;
}

/** For each job: the tool folders its tests reach through real imports and pages, or null when it must always run. */
export function jobDependencies({ root = ROOT, workflowText, scripts }) {
  const tools = readdirSync(join(root, 'tools')).filter((t) => statSync(join(root, 'tools', t)).isDirectory());
  const siteDirs = readdirSync(join(root, 'site')).filter((d) => statSync(join(root, 'site', d)).isDirectory());
  const out = {};
  for (const [id, text] of Object.entries(jobsOf(workflowText))) {
    if (ALWAYS.includes(id)) { out[id] = null; continue; }
    const own = `${text}\n${scriptText(text, scripts)}`;
    const starts = [...new Set([...own.matchAll(/(?:\.\/)?((?:tools|tests)\/[A-Za-z0-9_./-]+)/g)].map((m) => m[1].replace(/\/$/, '')))]
      .filter((p) => existsSync(join(root, p)));
    if (!starts.some((p) => toolOf(p, tools))) { out[id] = null; continue; } // can't tell what it tests: always run it
    const deps = new Set();
    const seen = new Set();
    const queue = starts.flatMap((p) => filesIn(join(root, p)).map((f) => relative(root, f).replace(/\\/g, '/')));
    while (queue.length) {
      const f = queue.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      const tool = toolOf(f, tools);
      if (tool && !deps.has(tool)) {
        deps.add(tool);
        // reaching a tool reaches all of it: files it loads by computed paths, frames, data
        const site = Object.entries(SITE_OWNER).filter(([, owner]) => owner === tool).map(([d]) => d).concat(tool);
        for (const dir of [`tools/${tool}`, ...site.map((d) => `site/${d}`)]) {
          for (const g of filesIn(join(root, dir))) queue.push(relative(root, g).replace(/\\/g, '/'));
        }
      }
      if (!CODE.test(f) || !existsSync(join(root, f))) continue;
      for (const p of pullsOf(root, f, siteDirs)) {
        if (!existsSync(join(root, p))) continue;
        // a folder outside one tool (the repo root, tools/, site/, ...) is an anchor for paths, not a dependency
        if (statSync(join(root, p)).isDirectory() && !toolOf(p, tools)) continue;
        for (const g of filesIn(join(root, p))) queue.push(relative(root, g).replace(/\\/g, '/'));
      }
    }
    out[id] = [...deps].sort();
  }
  return out;
}

/** The tool a changed file belongs to, 'text' for a text-only change, or null for a shared file (run everything). */
export function ownerOf(file, tools, shared) {
  if (TEXT_ONLY.test(file) && !file.startsWith('site/')) return 'text';
  const m = /^(tools|site)\/([^/]+)\//.exec(file);
  if (!m) return null;
  const name = m[1] === 'site' ? (SITE_OWNER[m[2]] ?? m[2]) : m[2];
  if (!tools.includes(name) || shared.includes(name)) return null;
  return name;
}

/** Folders every job leans on: a change there runs every job. */
export const SHARED_TOOLS = Object.freeze(['local-chain', 'koilib-fixes', 'kit']);

/** The jobs to run for these changed files (all jobs when `all` is true). */
export function jobsToRun({ changed, deps, all = false, tools }) {
  const ids = Object.keys(deps);
  if (all || !changed.length) return ids;
  const owners = changed.map((f) => ownerOf(f, tools, SHARED_TOOLS));
  if (owners.includes(null)) return ids;
  const touched = new Set(owners.filter((o) => o !== 'text'));
  return ids.filter((id) => deps[id] === null || deps[id].some((t) => touched.has(t)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  const workflowText = readFileSync(join(ROOT, WORKFLOW), 'utf8');
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const deps = jobDependencies({ workflowText, scripts });
  const tools = readdirSync(join(ROOT, 'tools')).filter((t) => statSync(join(ROOT, 'tools', t)).isDirectory());
  const all = !base || !head;
  const changed = all ? [] : execFileSync('git', ['diff', '--name-only', '--no-renames', base, head], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  const run = jobsToRun({ changed, deps, all, tools });
  const skipped = Object.keys(deps).filter((id) => !run.includes(id));
  console.log(`${changed.length} changed files; running ${run.length} jobs, skipping ${skipped.length}: ${skipped.join(', ') || '(none)'}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${JSON.stringify(run)}\n`);
  else if (process.env.CI) throw new Error('GITHUB_OUTPUT is not set: the jobs to run would be lost');
}
