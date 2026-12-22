// Report a scam: turning GitHub issues into the open reports file, and the checks on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { warningText } from '../src/report-scam.js';
import {
  CONFIRMED, REJECTED, STANDARD, buildReports, cleanTarget, findReport, formFields, indexReports, reportLine, reportOf, reportUrl, validateReports,
} from '../src/report-scam.js';
import { main } from '../src/cli.js';
import { publishCommands } from '../../../scripts/test-plan.js';

const SCAM = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC'; // a real address shape, only as text
const body = ({ kind = 'A token', target = SCAM, reason = 'Fake airdrop or giveaway', details = 'my key is 5Kxxx, it took my KOIN' } = {}) =>
  `### What is it?\n\n${kind}\n\n### Address or link\n\n${target}\n\n### What kind of scam?\n\n${reason}\n\n### What happened?\n\n${details}`;
const issue = (number, labels, b = body(), extra = {}) => ({ number, labels: labels.map((name) => ({ name })), body: b, created_at: '2026-12-08T10:00:00Z', ...extra });

test('formFields reads the sections of a GitHub issue form', () => {
  assert.deepEqual(formFields(body()), {
    'What is it?': 'A token', 'Address or link': SCAM, 'What kind of scam?': 'Fake airdrop or giveaway', 'What happened?': 'my key is 5Kxxx, it took my KOIN',
  });
  assert.deepEqual(formFields(''), {});
  assert.deepEqual(formFields(null), {});
});

test('cleanTarget: addresses as they are, sites as a bare host name, anything else refused', () => {
  assert.equal(cleanTarget('token', ` ${SCAM} `), SCAM);
  assert.equal(cleanTarget('wallet', `${SCAM} is the one`), SCAM);
  assert.equal(cleanTarget('token', '0x1234'), null);
  assert.equal(cleanTarget('token', '1I0lO'), null);
  assert.equal(cleanTarget('site', 'https://www.K0inDX.com/airdrop?x=1'), 'k0indx.com');
  assert.equal(cleanTarget('site', 'claim-koin.xyz'), 'claim-koin.xyz');
  assert.equal(cleanTarget('site', 'javascript:alert(1)'), null);
  assert.equal(cleanTarget('site', 'ftp://scam.com'), null);
  assert.equal(cleanTarget('site', 'localhost'), null);
  assert.equal(cleanTarget('site', '_No response_'), null);
  assert.equal(cleanTarget('site', '<img src=x>.com'), null);
});

test('only issues labelled scam-confirmed become reports, and never the reporter\'s own words', () => {
  const r = reportOf(issue(7, ['scam-report', CONFIRMED]));
  assert.deepEqual(r, { kind: 'token', target: SCAM, reason: 'fake-airdrop', issue: 7, reported: '2026-12-08' });
  assert.doesNotMatch(JSON.stringify(r), /5Kxxx|took my/);
  assert.equal(reportOf(issue(8, ['scam-report'])), null, 'not checked yet');
  assert.equal(reportOf(issue(9, [CONFIRMED, REJECTED])), null, 'rejected wins');
  assert.equal(reportOf(issue(10, [CONFIRMED], body(), { pull_request: {} })), null, 'pull requests are not reports');
  assert.equal(reportOf({ ...issue(11, []), labels: [CONFIRMED] })?.issue, 11, 'labels as plain strings work too');
  assert.equal(reportOf(issue(12, [CONFIRMED], body({ kind: 'A cat' }))), null, 'unknown kind');
  assert.equal(reportOf(issue(13, [CONFIRMED], body({ reason: 'I do not like it' }))), null, 'unknown reason');
  assert.equal(reportOf(issue(14, [CONFIRMED], body({ target: 'not an address' }))), null, 'bad target');
  assert.equal(reportOf(issue(15, [CONFIRMED], body({ kind: 'A website', target: 'https://k0indx.com' }))).target, 'k0indx.com');
  assert.equal(reportOf(null), null);
});

test('buildReports: the oldest report of each target wins, sorted, and the file passes its own check', () => {
  const file = buildReports([
    issue(20, [CONFIRMED], body({ reason: 'Rug pull (makers took the money)' })),
    issue(5, [CONFIRMED]),
    issue(6, [CONFIRMED], body({ kind: 'A website', target: 'www.k0indx.com', reason: 'Fake website' })),
    issue(30, ['scam-report']),
  ], { updated: '2026-12-08' });
  assert.equal(file.standard, STANDARD);
  assert.equal(file.updated, '2026-12-08');
  assert.deepEqual(file.reports.map((r) => [r.target, r.issue, r.reason]), [[SCAM, 5, 'fake-airdrop'], ['k0indx.com', 6, 'fake-site']]);
  assert.deepEqual(validateReports(file), []);
  assert.deepEqual(buildReports([]).reports, []);
});

test('validateReports refuses a damaged or tampered file', () => {
  const good = buildReports([issue(5, [CONFIRMED])]);
  assert.deepEqual(validateReports({ ...good, standard: 'x' }), ['wrong standard']);
  assert.deepEqual(validateReports({ standard: STANDARD }), ['no reports']);
  const bad = (r) => validateReports({ ...good, reports: [{ ...good.reports[0], ...r }] });
  assert.deepEqual(bad({ kind: 'cat' }), ['bad kind']);
  assert.match(bad({ target: '<b>x</b>' })[0], /bad target/);
  assert.deepEqual(bad({ reason: 'mean' }), ['bad reason']);
  assert.deepEqual(bad({ issue: 0 }), ['bad issue number']);
  assert.deepEqual(validateReports(null), ['wrong standard', 'no reports']);
});

test('indexReports and reportLine', () => {
  const file = buildReports([issue(5, [CONFIRMED], body({ reason: 'Takes coins (drainer, fake approval)' }))]);
  const r = indexReports(file).get(SCAM);
  assert.equal(r.issue, 5);
  assert.equal(reportLine(r), 'Reported as a scam: it takes coins (a drainer or fake approval) (checked report #5).');
  assert.equal(indexReports(null).size, 0);
});

test('reportUrl opens the GitHub issue form with the report filled in, by the form\'s field ids', () => {
  const u = new URL(reportUrl({ kind: 'site', target: 'k0indx.com', reason: 'fake-site' }));
  assert.equal(u.origin + u.pathname, 'https://github.com/bawcejawn/Koinos-Tools/issues/new');
  assert.equal(u.searchParams.get('template'), 'scam-report.yml');
  assert.equal(u.searchParams.get('title'), 'Scam report: k0indx.com');
  assert.equal(u.searchParams.get('kind'), 'A website');
  assert.equal(u.searchParams.get('target'), 'k0indx.com');
  assert.equal(u.searchParams.get('reason'), 'Fake website');
  const form = readFileSync(new URL('../../../.github/ISSUE_TEMPLATE/scam-report.yml', import.meta.url), 'utf8');
  for (const id of ['kind', 'target', 'reason']) assert.match(form, new RegExp(`id: ${id}\\n`), id);
  const blank = new URL(reportUrl({ target: 'x\ny' }));
  assert.equal(blank.searchParams.get('target'), 'x y');
  assert.equal(blank.searchParams.get('kind'), null);
});

test('issue form: its kinds and reasons are the ones the code reads', () => {
  const form = readFileSync(new URL('../../../.github/ISSUE_TEMPLATE/scam-report.yml', import.meta.url), 'utf8');
  for (const label of ['What is it?', 'Address or link', 'What kind of scam?']) assert.ok(form.includes(`label: ${label}`), label);
  const options = [...form.matchAll(/^\s+- (A .+|Fake .+|Takes .+|Pretends .+|Rug .+|Something else)$/gm)].map((m) => m[1]);
  assert.deepEqual(options.sort(), [
    'A contract', 'A token', 'A wallet address', 'A website', 'Fake airdrop or giveaway', 'Fake copy of a real token or app', 'Fake website',
    'Pretends to be a person or team', 'Rug pull (makers took the money)', 'Something else', 'Takes coins (drainer, fake approval)',
  ]);
  for (const id of ['id: kind', 'id: target', 'id: reason']) assert.ok(form.includes(id), id);
});

test('the committed reports file is valid', () => {
  const file = JSON.parse(readFileSync(new URL('../../../site/report-scam/reports.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateReports(file), []);
});

test('npm run scam-reports: builds the file from saved issues', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scam-'));
  writeFileSync(join(dir, 'issues.json'), JSON.stringify([[issue(5, [CONFIRMED])], [issue(6, ['scam-report'])]]));
  const lines = [];
  const file = await main(['--issues', join(dir, 'issues.json'), '--out', join(dir, 'out.json')], { log: (l) => lines.push(l), now: new Date('2026-12-08T12:00:00Z') });
  assert.equal(file.reports.length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')).updated, '2026-12-08');
  assert.match(lines[0], /1 confirmed scam report/);
  await assert.rejects(main([]), /--github/);
  await assert.rejects(main(['--what']), /Unknown option/);
  writeFileSync(join(dir, 'bad.json'), '{}');
  await assert.rejects(main(['--issues', join(dir, 'bad.json'), '--out', join(dir, 'x.json')]), /not a list/);
});

test('AB-143: a confirmed report filed through the page\'s own GitHub link is read from GitHub and published', async () => {
  const { reportUrl, reportOf, fetchGithubIssues, REPO } = await import('../src/report-scam.js');
  const SCAM = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
  const u = new URL(reportUrl({ kind: 'token', target: SCAM, reason: 'fake-copy' }));
  assert.equal(`${u.origin}${u.pathname}`, 'https://github.com/bawcejawn/Koinos-Tools/issues/new');
  assert.equal(u.searchParams.get('template'), 'scam-report.yml');
  assert.equal(u.searchParams.get('kind'), 'A token');
  assert.equal(u.searchParams.get('target'), SCAM);
  assert.equal(u.searchParams.get('reason'), 'Fake copy of a real token or app');
  // What GitHub's form makes of those fields: "### Label" sections in the body.
  const body = ['### What is it?', 'A token', '### Address or link', SCAM, '### What kind of scam?', 'Fake copy of a real token or app', '### What happened?', 'x'].join('\n\n');
  const gh = { number: 7, body, labels: [{ name: CONFIRMED }], created_at: '2026-12-10T10:00:00Z', state: 'open' };
  assert.deepEqual(reportOf(gh), { kind: 'token', target: SCAM, reason: 'fake-copy', issue: 7, reported: '2026-12-10' });
  assert.equal(reportOf({ ...gh, labels: [{ name: CONFIRMED }, { name: 'scam-rejected' }] }), null);
  assert.equal(reportOf({ ...gh, pull_request: {} }), null, 'a pull request is never a report');
  assert.equal(reportOf({ ...gh, number: 0 }), null);
  // read only, this repo only, only the confirmed label, paged
  const urls = [];
  const pages = [Array.from({ length: 100 }, (_, i) => ({ ...gh, number: 100 + i })), [gh]];
  const fetchFn = async (url, init) => { urls.push([url, init?.method, init?.headers?.authorization]); return { ok: true, json: async () => pages[urls.length - 1] }; };
  assert.equal((await fetchGithubIssues({ fetchFn })).length, 101);
  assert.equal(urls.length, 2);
  for (const [url, m, auth] of urls) {
    assert.ok(url.startsWith(`https://api.github.com/repos/${REPO}/issues?labels=${CONFIRMED}&state=all&per_page=100&page=`), url);
    assert.equal(m, undefined, 'GET only');
    assert.equal(auth, undefined, 'no token');
  }
  const dir = mkdtempSync(join(tmpdir(), 'scam-gh-'));
  const out = join(dir, 'out.json');
  const file = await main(['--github', '--out', out], { log: () => {}, fetchFn: async () => ({ ok: true, json: async () => [gh] }) });
  assert.equal(file.reports[0].target, SCAM);
  // GitHub down: --keep-on-fail keeps the file and does not fail; without it, it fails
  writeFileSync(out, 'kept');
  const down = async () => ({ ok: false, status: 503 });
  assert.equal(await main(['--github', '--keep-on-fail', '--out', out], { log: () => {}, fetchFn: down }), null);
  assert.equal(readFileSync(out, 'utf8'), 'kept');
  await assert.rejects(main(['--github', '--out', out], { log: () => {}, fetchFn: down }), /503/);
});

test('a publish reads only confirmed reports, read only, with the CLI, and keeps going if it cannot', () => {
  const steps = publishCommands().filter((c) => /scam-reports/.test(c));
  assert.deepEqual(steps, ['npm run scam-reports --github --keep-on-fail']);
  assert.doesNotMatch(steps[0], /gh api|-X|--method|POST|PATCH|TOKEN/);
});

test('findReport: the site itself, any part of it, and an address; never a site that only looks similar', () => {
  const index = indexReports(buildReports([issue(5, [CONFIRMED]), issue(6, [CONFIRMED], body({ kind: 'A website', target: 'fake-koin.com', reason: 'Fake website' }))]));
  for (const t of ['fake-koin.com', 'app.fake-koin.com', 'https://a.b.fake-koin.com/claim', 'Fake-Koin.com.', 'www.fake-koin.com.']) assert.equal(findReport(index, t)?.issue, 6, t);
  assert.equal(findReport(index, ` ${SCAM} `)?.issue, 5);
  // On a site many people share, a report is about one account or page, never everyone there.
  for (const [typed, target] of [['https://t.me/Scammer?x=1', 't.me/scammer'], ['t.me/s/scammer/12', 't.me/scammer'], ['t.me/%73cammer', 't.me/scammer'], ['https://mobile.twitter.com/Bad', 'x.com/bad'], ['sites.google.com/view/fake-koin', 'sites.google.com/view/fake-koin'], ['t.me/%', null], ['github.com/bad/repo', 'github.com/bad'], ['https://chromewebstore.google.com/detail/fake/abc', 'chromewebstore.google.com/detail/fake/abc'], ['scam.pages.dev/x', 'scam.pages.dev'], ['t.me', null], ['github.io', null], ['https://pages.dev/', null]]) {
    assert.equal(cleanTarget('site', typed), target, typed);
    if (target) assert.equal(cleanTarget('site', target), target, 'cleaning twice changes nothing');
  }
  const shared = indexReports(buildReports([issue(8, [CONFIRMED], body({ kind: 'A website', target: 'https://t.me/scammer', reason: 'Fake website' }))]));
  assert.equal(findReport(shared, 'https://t.me/scammer/5')?.issue, 8);
  assert.equal(findReport(shared, 'https://t.me/someone'), null);
  for (const t of ['notfake-koin.com', 'fake-koin.com.example.org', 'fake-koin', 'com', '', null]) assert.equal(findReport(index, t), null, String(t));
});

test('warningText: a site cannot be tapped, the reason is from our list, and it says nobody checked it', () => {
  const site = warningText({ kind: 'site', target: 'fake-koin.xyz', reason: 'fake-site' });
  assert.match(site, /fake-koin\[\.\]xyz/);
  assert.doesNotMatch(site, /fake-koin\.xyz/);
  assert.match(site, /may be a scam[\s\S]*a fake website[\s\S]*nobody has checked it yet/);
  const wallet = warningText({ kind: 'wallet', target: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', reason: '<b>made up</b>' });
  assert.match(wallet, /This wallet may be a scam: 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK\nWhy: a scam\./);
  assert.match(wallet, /Do not send to it or approve it/);
});
