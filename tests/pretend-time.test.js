// scripts/pretend-time.js moves the clock for a whole test run (npm run full-check -- --at <time>).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { offsetFor, pretendEnv } from '../scripts/pretend-time.js';

const AT = '2027-01-01T00:03:00.000Z';
const run = (code) => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: pretendEnv(AT), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('the program and the programs it starts see the pretended time, and it keeps ticking', () => {
  const out = run(`import { execFileSync } from 'node:child_process';
const a = Date.now(); await new Promise((r) => setTimeout(r, 30));
console.log(JSON.stringify({ a, later: Date.now() - a, now: new Date().toISOString(), child: execFileSync(process.execPath, ['-p', 'Date.now()'], { encoding: 'utf8' }).trim() }));`);
  const got = JSON.parse(out);
  const start = Date.parse(AT);
  for (const [k, v] of [['a', got.a], ['now', Date.parse(got.now)], ['child', Number(got.child)]]) assert.ok(v >= start && v < start + 60_000, `${k}: ${new Date(v).toISOString()}`);
  assert.ok(got.later >= 25 && got.later < 30_000);
});

test('dates given in full are untouched, and a test can still set and restore Date.now', () => {
  assert.equal(run(`const real = Date.now; Date.now = () => 5; const five = [Date.now(), +new Date()]; Date.now = () => real() + 1; Date.now(); Date.now = real;
console.log(new Date(0).toISOString(), Date.UTC(2020, 0), new Date(2020, 0, 2) instanceof Date, five.join(), Date.now() > 1.7e12);`), '1970-01-01T00:00:00.000Z 1577836800000 true 5,5 true');
});

test('anything that is not a time is refused in plain words', () => {
  assert.throws(() => offsetFor('midnight'), /"midnight" is not a time\. Use one like/);
  assert.equal(offsetFor('1970-01-01T00:00:10Z', 4000), 6000);
});
