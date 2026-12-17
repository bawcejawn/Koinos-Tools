// Makes the workflow file someone pastes into their own GitHub repository. Pure text, no network:
// used by the page and the tests. Every value is checked by parseSettings first and written in
// single quotes, so nothing typed can change the file's meaning.

import { RECIPES, parseSettings, plain } from './recipes.js';

export const ACTION = 'bawcejawn/Koinos-Tools/tools/event-recipes';
export const PAGE = 'https://github.com/bawcejawn/Koinos-Tools/tree/main/tools/event-recipes'; // the page was taken off the site (2026-12-16)
const COMMIT = /^[0-9a-f]{40}$/;

// How often: hourly by default (at a minute picked from the address, so not everyone runs at :00).
export function cronFor(address, everyHours = 1) {
  let h = 0;
  for (const ch of String(address)) h = (h * 31 + ch.charCodeAt(0)) % 60;
  const minute = Math.max(3, h); // GitHub is busiest at the top of the hour
  return everyHours === 1 ? `${minute} * * * *` : `${minute} */${everyHours} * * *`;
}

const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

// raw: the page's form values (strings). ref: the commit of Koinos Tools to run (pinned, so the
// code that runs in your repository only changes when you change this line).
export async function makeWorkflow(raw, { ref } = {}) {
  if (!COMMIT.test(String(ref))) throw new Error('the Koinos Tools version (a 40-letter commit id) is missing');
  const s = await parseSettings(raw);
  const name = plain(raw.name || `${s.recipe} ${s.address.slice(0, 6)}`, 60);
  const alert = raw.alert === 'fail' ? 'fail' : 'issue';
  // Event recipes look back 2 h by default and run hourly, so a late run still sees everything;
  // the issue remembers what was reported, so nothing is reported twice.
  const withLines = [`recipe: ${q(s.recipe)}`, `address: ${q(s.address)}`, `name: ${q(name)}`];
  if (s.hours) withLines.push(`hours: ${q(s.hours)}`);
  if (s.token) withLines.push(`token: ${q(s.token)}`);
  if (s.direction && s.direction !== 'any') withLines.push(`direction: ${q(s.direction)}`);
  if (s.minAmount && s.minAmount !== '0') withLines.push(`min-amount: ${q(s.minAmount)}`);
  if (s.below) withLines.push(`below: ${q(s.below)}`);
  if (s.codeSha256) withLines.push(`code-sha256: ${q(s.codeSha256)}`);
  if (s.node !== 'https://api.koinos.io') withLines.push(`node: ${q(s.node)}`);
  if (alert !== 'issue') withLines.push(`alert: ${q(alert)}`);
  const permissions = alert === 'issue' ? '  issues: write' : '  contents: read';
  return [
    `# Koinos alert: ${name}`,
    `# ${RECIPES[s.recipe].title}. Made with ${PAGE}`,
    '# Runs every hour on GitHub (free), reads public Koinos data only, needs no keys.',
    alert === 'issue'
      ? '# When it finds something, it opens an issue in this repository, and GitHub emails you.'
      : '# When it finds something, the run fails, and GitHub emails you.',
    `name: ${q(`Koinos alert - ${name}`)}`,
    '',
    'on:',
    '  schedule:',
    `    - cron: ${q(cronFor(s.address))}`,
    '  workflow_dispatch:',
    '',
    'permissions:',
    permissions,
    '',
    'jobs:',
    '  check:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    steps:',
    `      - uses: ${ACTION}@${ref}`,
    '        with:',
    ...withLines.map((l) => `          ${l}`),
    '',
  ].join('\n');
}
