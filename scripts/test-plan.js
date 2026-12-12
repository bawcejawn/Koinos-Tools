// Where the tests run, now that this repo has NO GitHub Actions (Carl, 2026-12-12: "NO ACTIONS! all the testing gets
// done here first"). Two places run them, and both read this repo's own lists, never a workflow file:
//   1. Claude's cloud workspace runs `npm test` and `npm run full-check` before a pull request is opened or merged.
//   2. Carl's PC runner (site-jobs, projects/koinos-tools/update.mjs) runs every step of scripts/publish-steps.json,
//      `npm test` among them, on each new main commit before it publishes anything.
// `npm run full-check` runs `npm test` and then EVERY `test:*` script (scripts/full-check.js), so "the e2e test runs"
// means "it has a test:* script". Tests use these helpers instead of reading .github/workflows.
import { existsSync, readFileSync } from 'node:fs';
import { planRuns } from './full-check.js';

const root = new URL('../', import.meta.url);
const scripts = () => JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts;
const steps = () => JSON.parse(readFileSync(new URL('scripts/publish-steps.json', root), 'utf8'));
const name = (s) => (Array.isArray(s) ? s[0] : s);

/** Every npm script `npm run full-check` runs, in order ('test' first). */
export function fullCheckRuns() {
  return planRuns(scripts());
}

/** True when `npm run full-check` runs this npm script (name with or without "test:"). */
export function fullCheckRunsScript(script) {
  const s = script.startsWith('test') ? script : `test:${script}`;
  return fullCheckRuns().includes(s);
}

/** The contract builds a publish runs first (publish-steps.json "builds"). */
export function publishBuilds() {
  return steps().builds.map(name);
}

/** Every command a publish runs, in order (builds, then the tests, then the sites), as "npm run <script> <args>". */
export function publishCommands() {
  const s = steps();
  return [...s.builds, 'test', ...s.site].map((x) => `npm run ${Array.isArray(x) ? x.join(' ') : x}`);
}

/** Files that would make GitHub (or GitLab) run jobs for this repo. None may exist. */
export const CI_FILES = ['.github/workflows', '.gitlab-ci.yml', '.github/dependabot.yml'];

/** The CI files that exist (should be none). */
export function ciFilesPresent() {
  return CI_FILES.filter((f) => existsSync(new URL(f, root)));
}
