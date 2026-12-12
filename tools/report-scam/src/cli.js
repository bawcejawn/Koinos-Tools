// npm run scam-reports -- --gitlab [--keep-on-fail] [--out site/report-scam/reports.json]
//   reads the confirmed reports from this repo's own GitLab issues (public API, read only, no token; audit AB-143).
//   --keep-on-fail: if GitLab can't be read, keep the file already there and exit 0 (so a build never stops on it).
// npm run scam-reports -- --issues <file.json>   (a saved list of issues, GitLab or GitHub shape; no network)

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildReports, fetchGitlabIssues } from './report-scam.js';

export async function main(argv, { log = console.log, now = new Date(), fetchFn } = {}) {
  let issues = null;
  let gitlab = false;
  let keep = false;
  let out = fileURLToPath(new URL('../../../site/report-scam/reports.json', import.meta.url));
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--issues') issues = argv[++i];
    else if (argv[i] === '--gitlab') gitlab = true;
    else if (argv[i] === '--keep-on-fail') keep = true;
    else if (argv[i] === '--out') out = argv[++i];
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  if (!issues && !gitlab) throw new Error('Give --gitlab (read the repo\'s GitLab issues) or --issues <file.json> (a saved list of issues)');
  let list;
  if (gitlab) {
    try {
      list = await fetchGitlabIssues({ fetchFn });
    } catch (e) {
      if (!keep) throw e;
      log(`Could not read the scam reports from GitLab (${e.message}). Kept ${out} as it is.`);
      return null;
    }
  } else {
    list = JSON.parse(readFileSync(issues, 'utf8'));
  }
  if (!Array.isArray(list)) throw new Error('The issues file is not a list');
  const file = buildReports(list.flat(), { updated: now.toISOString().slice(0, 10) });
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
  log(`${file.reports.length} confirmed scam report(s) written to ${out}`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
