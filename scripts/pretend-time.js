// Runs the tests as if it were another moment, to find tests that only fail at some times of day or year (one
// failed for 10 minutes after every midnight UTC until 2026-12-22). Used through full-check:
//   npm run full-check -- --at 2027-01-01T00:03:00Z --only this-week,trivia-daily
// or by hand:
//   PRETEND_TIME=2027-01-01T00:03:00Z NODE_OPTIONS="--import ./scripts/pretend-time.js" npm test
//
// It moves the clock (Date only: timers run normally) in Node and in every Playwright page by the same amount, so the
// clock still ticks. Tests that start a local chain in Docker can't use it: the chain keeps the real time.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Source of the patch, run in Node and in each page: Date moves by `offset` milliseconds. */
export const shiftDate = (offset) => {
  const Real = globalThis.Date;
  if (Real.pretendOffset !== undefined) return;
  const realNow = Real.now.bind(Real);
  let now = () => realNow() + offset; // a test may put its own Date.now in place, and put this one back
  globalThis.Date = new Proxy(Real, {
    construct: (T, args, target) => Reflect.construct(T, args.length ? args : [now()], target === globalThis.Date ? T : target),
    apply: () => new Real(now()).toString(),
    get: (T, key) => (key === 'now' ? now : key === 'pretendOffset' ? offset : Reflect.get(T, key)),
    set: (T, key, value) => { if (key === 'now') now = value; else T[key] = value; return true; },
  });
};

/** How far to move the clock so that `realNow` becomes `at`. Throws in plain words when `at` is not a time. */
export function offsetFor(at, realNow = Date.now()) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) throw new Error(`"${at}" is not a time. Use one like 2027-01-01T00:03:00Z`);
  return t - realNow;
}

if (process.env.PRETEND_TIME) {
  // Set once by the first process, so programs a test starts are moved by the same amount.
  process.env.PRETEND_TIME_OFFSET ??= String(offsetFor(process.env.PRETEND_TIME));
  const offset = Number(process.env.PRETEND_TIME_OFFSET);
  shiftDate(offset);
  let playwright;
  // Only the browser tests need Playwright's pages moved too (loading it for all 376 test files takes a minute).
  if (process.argv.some((x) => x.endsWith('.e2e.js'))) {
    // The same copy the test imports: the one of the folder the test runs in.
    try { playwright = createRequire(`${process.cwd()}/package.json`)('playwright'); } catch { /* not installed: only Node's clock moves */ }
  }
  if (playwright) {
    const script = `(${shiftDate})(${offset})`;
    const launch = playwright.chromium.launch;
    playwright.chromium.launch = async function (...args) {
      const browser = await launch.apply(this, args);
      const newContext = browser.newContext;
      browser.newContext = async function (...a) {
        const context = await newContext.apply(this, a);
        await context.addInitScript({ content: script });
        return context;
      };
      const newPage = browser.newPage;
      browser.newPage = async function (...a) {
        const page = await newPage.apply(this, a);
        await page.addInitScript({ content: script });
        return page;
      };
      return browser;
    };
  }
}

/** The environment that makes a child `node` or `npm run` pretend it is `at`. */
export function pretendEnv(at, env = process.env) {
  offsetFor(at);
  const file = fileURLToPath(import.meta.url).replaceAll('\\', '/');
  return { ...env, PRETEND_TIME: at, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --import "file://${file.startsWith('/') ? '' : '/'}${file.replaceAll(' ', '%20')}"`.trim() };
}
