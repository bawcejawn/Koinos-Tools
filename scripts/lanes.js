// Runs jobs side by side without letting two that need the same port, folder or Docker project overlap. Used by
// full-check (tests) and build:pages (contract builds).

/** Runs `names` in `lanes` at once: work(name, lane) -> promise. Two names that claim the same thing never overlap. */
export async function runInLanes(names, lanes, claimsOf, work) {
  const waiting = names.map((name) => ({ name, needs: claimsOf(name) }));
  const busy = new Set();
  let wake = [];
  const lane = async (l) => {
    while (waiting.length) {
      const i = waiting.findIndex((w) => ![...w.needs].some((n) => busy.has(n)));
      if (i < 0) { await new Promise((r) => wake.push(r)); continue; } // something running now holds what every one left needs
      const [{ name, needs }] = waiting.splice(i, 1);
      for (const n of needs) busy.add(n);
      try { await work(name, l); } finally {
        for (const n of needs) busy.delete(n);
        const go = wake; wake = [];
        for (const f of go) f();
      }
    }
  };
  await Promise.all(lanes.map(lane));
}
