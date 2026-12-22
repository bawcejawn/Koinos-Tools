// For tests of code that waits between tries ("ask again in 2 seconds"): skipWaits(t) makes those waits take no
// time for this one test, so the retry logic still runs in full but nobody sits through it. Waits longer than
// `upTo` keep their real length: those are time limits (give up after 15 seconds), and must not fire early.
// The waits skipped are returned, so a test can also check how long the code meant to wait.
export function skipWaits(t, { upTo = 10_000 } = {}) {
  const real = globalThis.setTimeout;
  const skipped = [];
  globalThis.setTimeout = (fn, ms = 0, ...args) => {
    if (ms > upTo) return real(fn, ms, ...args);
    if (ms > 0) skipped.push(ms);
    return real(fn, 0, ...args);
  };
  t.after(() => { globalThis.setTimeout = real; });
  return skipped;
}
