// Journeys (item 135): short guided paths across several tools, "Step 2 of 5", for one goal each.
// Fixed text only: no network, nothing saved, nothing signed. Runs in Node.js 22+ and in the browser.
// A journey's step opens the tool's own page with ?journey=<id>.<step>; the site shell then shows a small bar
// with the step, what to do there, Back, Next and Leave (site/assets/journey-bar.js). Every step is a LIVE tool
// (checked by the tests).

export const JOURNEYS = Object.freeze([
  {
    id: 'safe',
    icon: '🛡️',
    title: 'Stay safe',
    for: 'Check your wallet, clean up old permissions, and know a scam when you see one.',
    steps: [
      { tool: 'wallet-scanner', do: 'Paste your address (or connect) and press Scan. Read anything red first.' },
      { tool: 'allowances', do: 'See which contracts may still spend your coins. Take back any you don\'t use.' },
      { tool: 'address-book', do: 'Before you send, check the address: is it new, a look-alike, a known scam?' },
      { tool: 'official-links', do: 'Paste a link someone sent you. See if it is a project\'s real site or a copy.' },
      { tool: 'got-hacked', do: 'Read this once now, so you know the first steps if something ever goes wrong.' },
    ],
  },
  {
    id: 'token',
    icon: '🔍',
    title: 'Check a token before you buy',
    for: 'Is it the real one, who made it, who holds it, and can you sell it again?',
    steps: [
      { tool: 'token-list', do: 'Type the token\'s name. Make sure the address is the real one, not a copy.' },
      { tool: 'token-report-card', do: 'Paste the address. Read the grade and every red or amber line.' },
      { tool: 'token-holders', do: 'See who holds it. A few wallets holding most of it is a big risk.' },
      { tool: 'pool-depth', do: 'Check how much KOIN sits in its pools. Thin pools make big price jumps.' },
      { tool: 'swap-links', do: 'Still happy? Swap on A Few Pools, starting small.' },
    ],
  },
  {
    id: 'paid',
    icon: '💸',
    title: 'Get paid',
    for: 'Share one link or card, take tips, split bills, and keep records for tax time.',
    steps: [
      { tool: 'koinos-card', do: 'Make your card: name, address and QR code on one page to share.' },
      { tool: 'pay-links', do: 'Make a "Pay me" link with the amount and a note. Send it, or show its QR code.' },
      { tool: 'tip-jar', do: 'Add a tip button to your site or profile, with one line.' },
      { tool: 'split-bill', do: 'Out with friends? Split the bill and send each person a pay link.' },
      { tool: 'tax-report', do: 'Once a year, save every payment as a spreadsheet for your accountant.' },
    ],
  },
  {
    id: 'community',
    icon: '🗳️',
    title: 'Run a community',
    for: 'Ask your members, pick winners fairly, reward holders and share a treasury.',
    steps: [
      { tool: 'community-polls', do: 'Ask a question and let members vote, counted on chain.' },
      { tool: 'raffle', do: 'Pick winners in a way anyone can check afterwards.' },
      { tool: 'token-holders', do: 'See who holds your token, or who held it at a past block, for a fair airdrop.' },
      { tool: 'airdrop', do: 'Send tokens to a list or to every holder, in batches.' },
      { tool: 'multisig', do: 'Keep the treasury in a wallet that needs 2 of 3 people to agree.' },
    ],
  },
  {
    id: 'build',
    icon: '🛠️',
    title: 'Build an app',
    for: 'From an empty folder to a working Koinos app that is safe for its users.',
    steps: [
      { tool: 'starter-app', do: 'Copy the one command. You get a small working app on your computer.' },
      { tool: 'code-cookbook', do: 'Find the recipe for what you need: read a balance, send, listen for events.' },
      { tool: 'connect-button-kit', do: 'Add a Connect button that works with Kondor and phone wallets.' },
      { tool: 'sign-preview', do: 'Add one line so users see plain words before they sign.' },
      { tool: 'event-decoder', do: 'Check what your contract did: its events in plain words.' },
      { tool: 'predeploy-check', do: 'Before you upload a contract, run the checklist for old traps.' },
    ],
  },
]);

/** The journey and step (0-based) a ?journey=<id>.<n> link asks for (n is 1-based), or null. */
export function journeyFromLink(value, journeys = JOURNEYS) {
  const m = /^([a-z]{1,20})(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const journey = journeys.find((j) => j.id === m[1]);
  if (!journey) return null;
  const n = m[2] === undefined ? 1 : Number(m[2]);
  if (n < 1 || n > journey.steps.length) return null;
  return { journey, index: n - 1 };
}

/**
 * The link to one step of a journey, from any page one folder deep (../<page>/?journey=<id>.<n>).
 * tools = site-map.js's TOOLS or tools.json's list. Throws for a tool that is not live.
 */
export function stepHref(journey, index, tools) {
  const step = journey.steps[index];
  if (!step) throw new Error(`${journey.id} has no step ${index + 1}`);
  const tool = tools.find((t) => t.id === step.tool);
  if (!tool || (tool.status ?? 'live') !== 'live' || !tool.page) throw new Error(`The journey ${journey.id} links to ${step.tool}, which is not live`);
  return `../${tool.page}/?journey=${journey.id}.${index + 1}`;
}

/** The step's tool name, for "Next: <name>". */
export function stepName(journey, index, tools) {
  const step = journey.steps[index];
  return tools.find((t) => t.id === step?.tool)?.name ?? step?.tool ?? '';
}
