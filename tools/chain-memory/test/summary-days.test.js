// The day of an upload on the chain memory page: exact when known, "about" when worked out, nothing when unknown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadDay } from '../src/summary.js';

test('uploadDay: exact from the block time, about from the block number, blank when unknown', () => {
  const index = { generatedAt: '2026-12-22T13:43:00Z', scannedTo: 42_000_000 };
  assert.equal(uploadDay(index, { height: 41_999_000, time: Date.UTC(2026, 11, 22, 1) }), 'Dec 22, 2026');
  assert.equal(uploadDay(index, { height: 42_000_000 - 28_800 * 365 }), 'about Dec 2025');
  const timed = [{ height: 41_000_000, time: Date.parse(index.generatedAt) - 1_000_000 * 3100 }];
  assert.equal(uploadDay(index, { height: 1 }, timed), 'about Nov 2022', 'at the measured pace; 3 seconds flat would say December');
  assert.equal(uploadDay(index, { height: 1 }, [{ height: 41_999_999, time: 5 }]), 'about Dec 2022', 'a pace that cannot be right is not used');
  assert.equal(uploadDay(index, { height: 42_000_001 }), '', 'after the memory ends');
  assert.equal(uploadDay({ scannedTo: 5 }, { height: 1 }), '', 'no time to count back from');
});
