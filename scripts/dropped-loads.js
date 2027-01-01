// Names, in a test's log, every file a page did not get because the computer's network changed while it loaded.
//
// full-check runs several tests side by side. When one of them starts or stops a local chain, Docker adds or removes a
// network, and Chromium then drops every open request (ERR_NETWORK_CHANGED). A page that misses one of its script files
// this way does nothing at all and reports no error, so its test only said "timed out" (the upgrade rehearsal,
// 2026-12-31). With the cause in the log, full-check knows it and gives that test its second run, alone.
// Loaded into the browser tests by full-check --jobs (droppedLoadsEnv); it changes nothing else.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ON = 'NAME_DROPPED_LOADS';

/** Makes every page a Playwright browser opens tell `say` about the files it lost that way. */
export function nameDroppedLoads(chromium, say = console.error) {
  const watched = new WeakSet();
  const watch = (context) => {
    if (watched.has(context)) return;
    watched.add(context);
    context.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? '';
      if (why.includes('ERR_NETWORK_CHANGED')) say(`${why}: ${r.url().split(/[?#]/)[0]}`);
    });
  };
  const launch = chromium.launch;
  chromium.launch = async function (...args) {
    const browser = await launch.apply(this, args);
    const { newContext, newPage } = browser;
    browser.newContext = async function (...a) {
      const context = await newContext.apply(this, a);
      watch(context);
      return context;
    };
    browser.newPage = async function (...a) {
      const page = await newPage.apply(this, a);
      watch(page.context());
      return page;
    };
    return browser;
  };
}

/** The environment that loads this file into every `node` a child program starts. */
export function droppedLoadsEnv(env = process.env) {
  const file = fileURLToPath(import.meta.url).replaceAll('\\', '/');
  return { ...env, [ON]: '1', NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --import "file://${file.startsWith('/') ? '' : '/'}${file.replaceAll(' ', '%20')}"`.trim() };
}

if (process.env[ON] && process.argv.some((x) => x.endsWith('.e2e.js'))) {
  // The same copy the test imports: the one of the folder the test runs in.
  let playwright;
  try { playwright = createRequire(`${process.cwd()}/package.json`)('playwright'); } catch { /* not installed: that test opens no page */ }
  if (playwright) nameDroppedLoads(playwright.chromium);
}
