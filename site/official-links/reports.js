// The checked scam reports (site/report-scam/reports.json), for both link checks on this page: a reported site is red,
// whatever else we know about it. `reports` is null when the list did not load; the page then says so.
import { indexReports, validateReports } from '../lib/tools/report-scam/src/report-scam.js';

export const REPORTS_MISSING = 'The list of reported scams did not load, so a warning may be missing.';

export const reports = await (async () => {
  try {
    const res = await fetch('../report-scam/reports.json', { cache: 'no-cache', signal: AbortSignal.timeout(10_000) });
    const file = res.ok ? await res.json() : null;
    return file && !validateReports(file).length ? indexReports(file) : null;
  } catch {
    return null;
  }
})();
