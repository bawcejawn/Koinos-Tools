// npm run scam-reports -- --issues <file.json> [--out site/report-scam/reports.json]
// Builds the reports file from issues saved by the Pages build (gh api, read only). No network here.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildReports } from './report-scam.js';

export function main(argv, { log = console.log, now = new Date() } = {}) {
  let issues = null;
  let out = fileURLToPath(new URL('../../../site/report-scam/reports.json', import.meta.url));
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--issues') issues = argv[++i];
    else if (argv[i] === '--out') out = argv[++i];
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  if (!issues) throw new Error('Give --issues <file.json> (a list of GitHub issues)');
  const list = JSON.parse(readFileSync(issues, 'utf8'));
  if (!Array.isArray(list)) throw new Error('The issues file is not a list');
  const file = buildReports(list.flat(), { updated: now.toISOString().slice(0, 10) });
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
  log(`${file.reports.length} confirmed scam report(s) written to ${out}`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
