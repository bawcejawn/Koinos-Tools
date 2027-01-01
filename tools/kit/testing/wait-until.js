// Waits until an async question asked inside a page is answered with yes. Playwright's waitForFunction can't do that: it
// takes the promise an async function gives back for a yes and goes on at once (2027-01-01, the games' offline test).
export async function waitUntil(page, question, arg, { timeout = 30_000 } = {}) {
  for (const until = Date.now() + timeout; ;) {
    const answer = await page.evaluate(question, arg);
    if (answer) return answer;
    if (Date.now() > until) throw new Error(`waited ${timeout / 1000} seconds for a yes to: ${question}`);
    await new Promise((done) => { setTimeout(done, 50); });
  }
}
