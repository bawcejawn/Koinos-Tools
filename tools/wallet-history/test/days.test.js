import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel } from '../src/days.js';

test('day headings: today, yesterday, a date, unknown', () => {
  const now = new Date(2026, 11, 11, 15, 0);
  assert.equal(dayLabel(new Date(2026, 11, 11, 0, 5).getTime(), now), 'Today');
  assert.equal(dayLabel(new Date(2026, 11, 10, 23, 59).getTime(), now), 'Yesterday');
  assert.equal(dayLabel(new Date(2026, 11, 1, 12).getTime(), now, 'en-US'), 'Tue, Dec 1, 2026');
  assert.equal(dayLabel(new Date(2027, 0, 1).getTime(), new Date(2027, 0, 2), 'en-US'), 'Yesterday');
  assert.equal(dayLabel(null, now), null);
  assert.equal(dayLabel(Number.NaN, now), null);
});
