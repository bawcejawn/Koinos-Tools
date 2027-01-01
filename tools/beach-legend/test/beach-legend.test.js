// Operation Beach Legend: its files, its reminders, and that it stays apart from the Koinos tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DAYS, HOURS, OUT, calendar } from '../src/reminders.js';

const APP = new URL('../../../site/apps/beach-legend/', import.meta.url);
const read = (f) => readFileSync(new URL(f, APP), 'utf8');

test('the manifest opens it as an app and every icon has the size it says', () => {
  const m = JSON.parse(read('app.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.scope, './');
  const sizes = [...m.icons.filter((i) => i.type === 'image/png').map((i) => [i.src, i.sizes]), ['apple-touch-icon.png', '180x180']];
  for (const [src, size] of sizes) {
    const png = readFileSync(new URL(src, APP));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, size, src);
  }
});

test('reminder files: in step (run: node tools/beach-legend/src/reminders.js), one weekly alert per workout day', () => {
  assert.deepEqual(readdirSync(OUT).sort(), HOURS.map((h) => `${h}.ics`));
  for (const h of HOURS) assert.equal(read(`remind/${h}.ics`).replace(/\r?\n/g, '\r\n'), calendar(h), h);
  const names = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  for (const [date, day] of DAYS) {
    assert.equal(names[new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T00:00:00Z`).getUTCDay()], day, date);
  }
  assert.equal(calendar('07').match(/BEGIN:VALARM/g).length, 6);
  assert.doesNotMatch(calendar('07'), /BYDAY=SU/, 'Sunday is rest');
});

test('every time on the page has its file, and every reminder is named like the workout in the app', () => {
  const page = read('index.html');
  assert.deepEqual([...page.matchAll(/<option value="(\d\d)"/g)].map((m) => m[1]), HOURS);
  for (const [, , name] of DAYS) assert.ok(read('app.js').includes(`['${name}'`), name);
});

test('it never touches a wallet, a node, another site or another app\'s saved data', () => {
  const code = read('app.js');
  assert.doesNotMatch(code, /^\s*import\b|\bimport\(|\bfetch\(|XMLHttpRequest|WebSocket|kondor|ethereum|eval\(/m);
  const keys = [...code.matchAll(/localStorage\.\w+\(([^,)]+)/g)].map((m) => m[1]);
  assert.ok(keys.length > 0);
  for (const k of keys) assert.match(k, /^KEY(\+'-go')?$/);
  assert.match(code, /KEY='beachlegend'/);
});

test('the offline copy only lists its own files, and they all exist', () => {
  const files = [...read('sw.js').match(/FILES = \[(.*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(files[0], './');
  for (const f of files.slice(1)) assert.ok(readFileSync(new URL(f, APP)).length > 0, f);
});
