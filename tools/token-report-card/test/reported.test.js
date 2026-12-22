// Token report card and checked scam reports (site/report-scam/reports.json), against a pretend node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportCard, reportedReason } from '../src/report.js';
import { REASONS, scamCodeIndex } from '../../report-scam/src/report-scam.js';
import { fakeFetch } from './fake-node.js';
import { KOIN, UP, mainnetState, siteFiles } from './fixtures.js';

const run = (token, state, extra = {}) => reportCard({ url: 'https://api.koinos.io', token, files: siteFiles(), fetchFn: fakeFetch(state), ...extra });
const byId = (card, id) => card.reasons.find((r) => r.id === id);

test('report card: a token with a checked scam report is always F, says so first, and has no swap button', async () => {
  const scamReports = { standard: 'koinos-scam-reports/1', reports: [{ kind: 'token', target: UP, reason: Object.values(REASONS)[0], issue: 7 }] };
  const card = await run(UP, await mainnetState(), { files: { ...siteFiles(), scamReports } });
  assert.equal(card.reasons[0].id, 'reported');
  assert.match(card.reasons[0].detail, /checked report #7/);
  assert.equal(card.grade.letter, 'F');
  assert.equal(card.swap, null);
  const other = await run(KOIN, await mainnetState(), { files: { ...siteFiles(), scamReports } });
  assert.equal(byId(other, 'reported'), undefined, 'only the reported token');
});

test('scam reports: the same rare code as a reported scam is a red warning', () => {
  const family = { codeSha256: 'ab'.repeat(32), confidence: 'unknown', members: 2, addresses: [UP, KOIN] };
  const report = { kind: 'token', target: KOIN, reason: Object.values(REASONS)[0], issue: 7 };
  const reports = new Map([[KOIN, report]]);
  const scamCodes = scamCodeIndex(reports, { byAddress: new Map([[KOIN, family]]) });
  const r = reportedReason({ reports, scamCodes }, UP, family);
  assert.equal(r.level, 'bad');
  assert.equal(r.fail, undefined);
  assert.equal(reportedReason({ reports, scamCodes }, UP, null), null);
});
