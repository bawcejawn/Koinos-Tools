// Runs one alert recipe. Used two ways:
//  - by the GitHub Action (action.yml), which passes its inputs as KA_* environment variables;
//  - by hand, to try a recipe without GitHub (it only prints):
//      npm run event-alert -- --recipe transfers --address 1... [--hours 2] [--token 1...] ...
// READ ONLY on the chain. With alert "issue" it opens or updates an issue in the repository that
// runs it (GitHub then emails you); with "fail" the run fails so GitHub emails you; with "print" it
// only prints.

import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyToIssues, github } from './github.js';
import { RECIPES, defaultName, parseSettings, plain, runRecipe, watchId } from './recipes.js';

export const ALERTS = ['issue', 'fail', 'print'];
export const SETTINGS = ['recipe', 'address', 'node', 'hours', 'token', 'direction', 'min-amount', 'below', 'code-sha256'];

const envName = (k) => `KA_${k.toUpperCase().replace(/-/g, '_')}`;

export function settingsFromEnv(env = process.env) {
  const raw = {};
  for (const k of [...SETTINGS, 'name', 'alert']) raw[k] = env[envName(k)] ?? '';
  return raw;
}

// The settings in plain words, for the issue (only checked values).
export function settingsText(s) {
  const parts = [`Recipe: ${RECIPES[s.recipe].title} (${s.recipe})`, `Address: ${s.address}`];
  if (s.hours) parts.push(`Looks back: ${s.hours} h`);
  if (s.token) parts.push(`Token: ${s.token}`);
  if (s.direction && s.direction !== 'any') parts.push(`Direction: ${s.direction}`);
  if (s.minAmount && s.minAmount !== '0') parts.push(`Smallest amount: ${s.minAmount}`);
  if (s.below) parts.push(`Below: ${s.below}`);
  if (s.codeSha256) parts.push(`Known code: ${s.codeSha256}`);
  parts.push(`Node: ${s.node}`);
  return parts.join(' · ');
}

export async function main({ raw, env = process.env, log = console.log, fetchFn, now } = {}) {
  const alert = String(raw.alert || 'issue').trim();
  if (!ALERTS.includes(alert)) throw new Error(`alert must be one of: ${ALERTS.join(', ')}`);
  const s = await parseSettings(raw);
  const name = plain(raw.name || defaultName(s), 60);
  const options = fetchFn ? { fetchFn } : {};
  const result = await runRecipe(s, { now, options });
  log(`${name}: ${result.summary}`);
  for (const f of result.findings) log(`  - ${f.title}${f.lines.length ? `: ${f.lines.join('; ')}` : ''}`);

  let outcome = 'Printed only.';
  if (alert === 'issue') {
    const gh = github({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, api: env.GITHUB_API_URL || 'https://api.github.com', fetchFn: fetchFn ?? globalThis.fetch });
    const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : '';
    outcome = await applyToIssues(gh, result, { id: watchId(s), name, settingsText: settingsText(s) }, { runUrl });
  }
  log(outcome);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${name}\n\n${result.summary}\n\n${result.findings.map((f) => `- ${f.title}`).join('\n')}\n\n${outcome}\n`);
  }
  const failed = alert === 'fail' && result.findings.length > 0;
  return { result, outcome, failed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let raw;
  if (process.env.KA_RECIPE) raw = settingsFromEnv();
  else {
    const { values } = parseArgs({ options: Object.fromEntries([...SETTINGS, 'name', 'alert'].map((k) => [k, { type: 'string' }])) });
    raw = { ...values, alert: values.alert ?? 'print' };
  }
  main({ raw })
    .then(({ failed }) => {
      if (failed) {
        console.log('Alert: something was found (this run fails on purpose, so GitHub emails you).');
        process.exit(1);
      }
    })
    .catch((e) => {
      console.error(`The check could not run: ${e.message}`);
      process.exit(1);
    });
}
