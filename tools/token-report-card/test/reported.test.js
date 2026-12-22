// Token report card and checked scam reports (site/report-scam/reports.json), against a pretend node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeReason, grade, reportCard, reportedReason } from '../src/report.js';
import { REASONS, scamCodeIndex } from '../../report-scam/src/report-scam.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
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
  assert.equal(grade([r, { id: 'code', level: 'good' }]).letter, 'D', 'never better than a D, however good the rest looks');
  assert.equal(grade([r, { id: 'name', level: 'bad', fail: true }]).letter, 'F', 'a cap never lifts a grade');
  assert.equal(reportedReason({ reports, scamCodes }, UP, null), null);
});

test('code: a copy of checked code at an address nobody knows never says "source verified"', () => {
  const contract = { isContract: true, state: {}, verified: { name: 'BUN' } };
  const copy = codeReason({ ...contract, byAddress: false }, null);
  assert.equal(copy.level, 'info');
  assert.match(copy.title, /a copy of checked code \(BUN\)/);
  assert.match(copy.detail, /not one we know/);
  assert.equal(codeReason({ ...contract, byAddress: true }, null).level, 'good');
});

test('report card: a token running verified code at an unlisted address is a copy, on the real card', async () => {
  const files = siteFiles();
  const sha = files.sourceIndex.records[0].codeSha256;
  const state = await mainnetState();
  const before = await run(UP, state);
  state.code[UP].sha = sha;
  const listed = await run(UP, state, { files });
  assert.notEqual(byId(listed, 'code').title, byId(before, 'code').title);
  assert.doesNotMatch(byId(listed, 'code').title, /a copy/, 'UP is on our lists');
  const COPY = addr('a copy');
  state.code[COPY] = { ...state.code[UP] };
  state.tokens[COPY] = { ...state.tokens[UP] };
  const card = await run(COPY, state, { files });
  assert.match(byId(card, 'code').title, /^Code: a copy of checked code/);
});
