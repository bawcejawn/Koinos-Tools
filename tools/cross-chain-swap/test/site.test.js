// The cross-chain swaps page: text only, no key fields, signs only in the person's wallets, links carry no nodes,
// and the site build ships what it imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/cross-chain-swap/index.html');
const app = read('site/cross-chain-swap/app.js');
const libs = ['swap.js', 'evm.js', 'koinos.js', 'chains.js', 'keccak.js', 'claim.js'].map((f) => read(`tools/cross-chain-swap/src/${f}`));

test('chain, link and person data are shown as text only, and there are no key or seed fields', () => {
  for (const code of [app, ...libs]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|sessionStorage|eth_sign\b|personal_sign|signTypedData/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea)\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(fields.length >= 10);
  for (const f of fields) assert.doesNotMatch(f, /seed|phrase|password|mnemonic|secret|wif|private/i, f);
  assert.match(page, /never asks for a\s+private key or seed phrase/);
});

test('fix 1: the swap secret is never put in the browser\'s storage; the maker saves a backup before locking', () => {
  // localStorage keeps only the offer notes (no secret), and removes the old secret entries of version 1
  assert.deepEqual([...new Set([...app.matchAll(/localStorage\.(\w+)\b/g)].map((m) => m[1]))].sort(), ['getItem', 'key', 'length', 'removeItem', 'setItem']);
  const sets = [...app.matchAll(/localStorage\.setItem\(([^;]+)\);/g)].map((m) => m[1]);
  // AB-149: plus the note that a taker lock was sent for a hashlock (time and transaction hash only)
  assert.deepEqual(sets, ['`${NOTE_PREFIX}${hashlock}`, JSON.stringify({ offer: note.offer, sent: note.sent === true })', '`${SENT_PREFIX}${hashlock}`, JSON.stringify(sent)']);
  assert.match(app, /const sent = \{ at: Date\.now\(\), hash: .+\? hash : '' \};/);
  assert.doesNotMatch(app, /saveNote\([^)]*secret/);
  assert.doesNotMatch(app, /indexedDB|document\.cookie|caches\.open/);
  assert.match(app, /const OLD_SECRET_PREFIX = 'koinos-tools:cross-chain-swap:secret:';/);
  assert.match(app, /for \(const k of old\) localStorage\.removeItem\(k\);/);
  assert.doesNotMatch(app, /searchParams\.set\('(secret|s|backup)'/);
  // the backup is shown (download + copy) at the review, and the lock needs the ticked "I saved my swap backup"
  const review = app.indexOf('showBackup(backup, hashlock);');
  const gate = app.indexOf("if (!$('backup-saved').checked) {");
  const lock = app.indexOf('await lockOn(f.give');
  assert.ok(review > 0 && review < gate && gate < lock);
  assert.match(page, /id="backup-download"[^>]*download/);
  assert.match(page, /data-copy="backup"/);
  // the maker is whoever loaded the backup, and its terms (not the reply link's) are trusted
  assert.match(app, /const made = state\.backups\.get\(offer\.hashlock\);/);
  assert.match(app, /if \(isMaker && !sameTerms\(made\.offer, offer\)\) \{\s*throw/);
  assert.match(app, /const b = await decodeBackup\(text\);/);
});

test('the taker locks only for one of their own wallets, after the payment checks, and unknown tokens need a ticked warning', () => {
  assert.match(app, /const role = isMaker \? 'maker' : isMine\(give, offer\.takerReceive\) \? 'taker' : 'viewer';/);
  assert.match(app, /if \(!isMine\(s\.give, s\.offer\.takerReceive\)\)/);
  assert.match(app, /take: async \(\) => \{\s*riskAccepted\(\);/);
  assert.match(app, /'claim-want': async \(\) => \{[^}]*?let sent = false;[\s\S]*?try \{\s*riskAccepted\(\);/);
  assert.match(page, /id="risk-box" hidden/);
  const take = app.slice(app.indexOf('take: async () => {'), app.indexOf("'claim-want': async"));
  assert.ok(take.indexOf('payableProblems(') < take.indexOf('lockOn('), 'fix 3: a frozen receiver is caught before locking');
});

test('fix 2 and 3: which buttons show comes from planActions; claims go through the one wrappable claim step', () => {
  assert.match(app, /const plan = planActions\(/);
  assert.match(app, /import \{ claimSwap, payOutSwap \} from '\.\.\/lib\/tools\/cross-chain-swap\/src\/claim\.js';/);
  assert.doesNotMatch(app, /buildEvmClaim/, 'no claim is built outside claim.js');
  assert.match(app, /'refund-give': async/);
  assert.match(app, /'refund-want': async/);
  assert.match(app, /'payout-want': async/);
});

test('mainnet: the page switch is off and disabled unless chains.js switches mainnet on with contracts listed', () => {
  assert.match(page, /<input type="radio" name="network" id="net-test" checked>/);
  assert.match(page, /<input type="radio" name="network" id="net-main" disabled>/);
  assert.match(page, /<input type="checkbox" id="mainnet-ok" disabled>/);
  assert.match(app, /return MAINNET\.swaps === true && chainsFor\('mainnet'\)\.length >= 2;/);
  assert.match(app, /if \(network === 'mainnet' && \(!mainnetReady\(\) \|\| !\$\('mainnet-ok'\)\.checked\)\) \{/);
  assert.match(app, /assertCanLock\(chain, \{ contract \}\);\s*if \(!sameAddress\(token, NATIVE\)\)/);
  // AFP-O01: an offer's contracts are checked against the listed ones on a mainnet before anything is read
  assert.match(app, /async function checkContract\(chain, address\) \{\s*\/\/[^\n]*\n\s*try \{\s*assertListedContract\(chain, address\);/);
  assert.match(app, /if \(isMainnet\(chain\) && !\$\('deploy-mainnet-ok'\)\.checked\) throw/);
});

test('links carry the offer only: never a node, so nobody can point the page at a node that lies', () => {
  const sets = [...app.matchAll(/searchParams\.set\('([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(sets, ['offer', 'taker']);
  const gets = [...app.matchAll(/(?:searchParams|params)\.get\('([^']+)'\)/g)].map((m) => m[1]);
  for (const g of gets) assert.ok(['offer', 'taker'].includes(g), g);
});

test('signing: Kondor for Koinos, the EIP-1193 wallet for EVM; reads never go through the wallet', () => {
  assert.match(app, /walletSigner\(/);
  assert.match(app, /sendEvmTx\(\{ wallet: window\.ethereum,/);
  assert.doesNotMatch(app, /submit_transaction|eth_sendRawTransaction/);
  assert.doesNotMatch(app, /ethereum\.request\(\{ method: 'eth_(call|getBalance|getCode)'/);
  // EVM approvals are for the exact amount, never unlimited
  assert.match(app, /buildEvmApprove\(token, contract, amount\)/);
  assert.doesNotMatch(app, /MaxUint|2n \*\* 256n|ffffffffffffffff/i);
});

test('every swap contract is checked by its code fingerprint before use', () => {
  assert.match(app, /readEvmHtlc\(/);
  assert.match(app, /readKoinosHtlc\(/);
  const koinos = libs[2];
  assert.match(koinos, /const codes = codesOf\(lockRules\);\n\s*const template = Object\.hasOwn\(codes, state\.codeSha256\) \?/, 'read');
  assert.match(koinos, /const codes = codesOf\(lockRules\);\n\s*const template = Object\.hasOwn\(codes, sha\) \?/, 'deploy');
  assert.match(libs[1], /RUNTIME_CODE\[/);
});

test('scripts: pinned bundles from this site, the koilib import map, no inline code except the hashed import map', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /'sha256-AVX2gRJQGtKH3HeqtHLA\/bOSHL2xzMBpOeHg27Bjj7M='/);
});

test('every element the script uses is on the page', () => {
  const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, id] of app.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(id), id);
});

test('the site build copies the library and everything it imports', () => {
  for (const code of libs) {
    for (const [, dir] of code.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)) assert.ok(TOOL_SOURCES.includes(`tools/${dir}/src`), dir);
  }
  for (const [, dir] of app.matchAll(/from '\.\.\/lib\/(tools\/[^/]+\/src)\//g)) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('deploy: the published builds come from this site; the Koinos one is checked against its fingerprint first', async () => {
  const { BUILT_CODE } = await import('../../../scripts/build-site.js');
  assert.match(app, /fetch\('\.\.\/lib\/cross-chain-swap\/htlc\.wasm'\)/);
  assert.match(app, /if \(sha !== TEMPLATE_SHA256\) throw/);
  assert.match(app, /fetch\('\.\.\/lib\/cross-chain-swap\/HtlcSwap\.json'\)/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/cross-chain-swap/contract/build/htlc.wasm' && to === 'cross-chain-swap/htlc.wasm'));
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/cross-chain-swap/evm/build/HtlcSwap.json' && to === 'cross-chain-swap/HtlcSwap.json'));
  assert.match(app, /Pick a NEW account, not your own wallet/);
  const pages = publishCommands().join('\n');
  assert.ok(pages.indexOf('npm run build:htlc-contract') < pages.indexOf('npm run build:site'));
  assert.ok(pages.indexOf('npm run build:htlc-evm') < pages.indexOf('npm run build:site'));
});

test('review 2 and 3: "a claim was sent" is kept in memory only, and set only once the claim left the wallet', () => {
  assert.match(app, /claimTried: isMaker && state\.claimsSent\.has\(offer\.hashlock\)/);
  assert.match(app, /const mark = \(\) => \{ sent = true; state\.claimsSent\.add\(offer\.hashlock\); s\.claimTried = true; \};/);
  assert.match(app, /if \(x === 'send' \|\| x === 'wait'\) mark\(\);/);
  // EVM: once the wallet was asked, anything but a clear "no" counts as sent (review 2.3)
  assert.match(app, /if \(!sent && asked && !\/You said no in your wallet\/\.test\(walletError\(e\)\)/);
  assert.doesNotMatch(app, /claimTried: true/);
  assert.match(page, /id="claim-sent-box" hidden/);
  // a first claim passes the backup's offer to the claim step, which checks the lock against it
  assert.match(app, /s\.secret, retry, marking, backupOffer\(offer\)\);/);
  assert.match(app, /const b = state\.backups\.get\(offer\.hashlock\);\s*return b \? checkOffer\(\{ makerLock: '1', makerDeadline: 1, \.\.\.b\.offer \}\) : null;/);
});

test('review 5: a mainnet offer opens even with the switch off (claims and refunds), only a new lock needs it', () => {
  assert.doesNotMatch(app, /MAINNET \(real money\) offer. Pick/);
  assert.match(app, /canLock: !mainnet \|\| mainnetReady\(\)/);
});

test('UX fix 13: practice-only notice at the top, under Advanced in the menus, and no mainnet names while swaps are off', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../../../site/cross-chain-swap/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../../site/cross-chain-swap/app.js', import.meta.url), 'utf8');
  const topics = readFileSync(new URL('../../../site/assets/topics.js', import.meta.url), 'utf8');
  assert.match(page.slice(page.indexOf('<main'), page.indexOf('<div class="intro">')), /Practice only for now[\s\S]*two wallets/);
  assert.match(topics, /\{ id: 'advanced', label: 'Advanced \(practice only\)', ids: \['cross-chain-swap'\] \}/);
  assert.match(app, /if \(isMainnet\(c\) && !withMainnets\) continue;/);
  assert.match(app, /function hideMainnetChoices\(\) \{\s*if \(mainnetReady\(\)\) return;/);
  assert.match(app, /^hideMainnetChoices\(\);$/m);
});

test('AB-148, AB-149: the page reads the other lock on a second node before a first claim or a lock, and never locks twice', () => {
  // the taker's lock: the maker's lock is confirmed on the second node, then the existing-lock search, then the lock
  const take = app.slice(app.indexOf('    take: async () => {'), app.indexOf("    'claim-want': async () => {"));
  const order = ['readLock(s.give', 'confirmOnSecondNode(s.give', 'takerProblems(s, fresh, giveNow)', 'findMyLock(s.want', 'lockSentNote(offer.hashlock, s.want)', 'lockOn(s.want', 'noteLockSent(offer.hashlock'];
  let at = -1;
  for (const o of order) {
    const i = take.indexOf(o);
    assert.ok(i > at, `${o} out of order in take`);
    at = i;
  }
  // every claim the page makes passes the chain's second node (claimSwap requires one for a first claim on a mainnet)
  assert.match(app, /secondNodeUrl: second, secondProvider: kProvider\(second\)/);
  assert.match(app, /secondUrl: second/);
  assert.match(app, /const secondRpc = \(chain\) => SECOND_RPC\[chain\.key\] \?\? '';/);
  // a reopened offer link shows the taker's own lock found on the chain
  assert.match(app, /const mine = await findMyLock\(want, offer\.want\.contract, offer\.hashlock\)\.catch\(\(\) => \(\{ unknown: true \}\)\);/);
  // review: the "lock sent" note is written only for the lock itself, once the node took it, never for the approval
  const lockOnFn = app.slice(app.indexOf('async function lockOn('), app.indexOf('// The claim step is one function'));
  assert.match(lockOnFn, /buildEvmApprove\(token, contract, amount\), onStep \}\)/, 'the approval gets the plain step');
  assert.match(lockOnFn, /buildEvmLock\([^)]+\), onStep: \(x, info\) => \{ if \(x === 'wait'\) onLockSent\(info\?\.hash\);/);
  assert.match(lockOnFn, /onStep: \(x\) => \{ if \(x === 'wait'\) onLockSent\(\);/);
  // review: a note whose lock failed or never showed up is dropped
  assert.match(app, /failed = r\?\.status === '0x0' \|\| \(r === null && Date\.now\(\) - Number\(n\.at\) > NOTE_STALE_MS\);/);
  // review: the deploy says "mainnet" only from the ticked real-money box
  assert.match(app, /network: isMainnet\(chain\) && \$\('deploy-mainnet-ok'\)\.checked \? 'mainnet' : 'test'/);
});

test('AB-148: the page may reach every mainnet second node (CSP)', async () => {
  const { SECOND_RPC } = await import('../src/second-node.js');
  const html = readFileSync(new URL('../../../site/cross-chain-swap/index.html', import.meta.url), 'utf8');
  const csp = html.match(/connect-src ([^;]+);/)[1].split(' ');
  for (const url of Object.values(SECOND_RPC)) assert.ok(csp.includes(new URL(url).origin), url);
});

test('a claim that failed after it was sent: the next press is a retry', () => {
  const claim = app.slice(app.indexOf("'claim-want': async"), app.indexOf("'claim-give': async"));
  assert.match(claim, /const mark = \(\) => \{[^}]*state\.claimsSent\.add\(offer\.hashlock\);[^}]*s\.claimTried = true;/);
  // a lock its block refused leaves no "you already sent your lock" note
  assert.match(app, /e\?\.revertedInBlock\) forgetLockSent\(offer\.hashlock\)/);
});

test('a maker who already sent a claim keeps the warning whatever fails next, and sees a claim that landed after all', () => {
  const claim = app.slice(app.indexOf("'claim-want': async"), app.indexOf("'claim-give': async"));
  // the lock is read inside the try, so a node that is down on the second press can't replace the warning
  assert.ok(claim.indexOf('try {') < claim.indexOf('await readLock('));
  assert.match(claim, /if \(!sent && !before\) throw e;/);
  assert.match(claim, /if \(fresh\.state === 2\) return paid\(fresh\.payout === 2\);/);
  assert.match(app, /what === 'claim-want' && state\.swap\?\.claimTried \? ' Do it right away/);
  // a lock whose send got no answer may be on the chain: the "already sent" note is kept for it too
  assert.match(app, /if \(e\?\.unconfirmed\) onLockSent\(\); throw e;/);
});

// The page's real claim step, run with stand-ins for the chains and the wallet.
async function pressClaim({ tried = false, claimError = null, sentSteps = [], lock = {}, nodeDown = false, risk = null, now = 1000 } = {}) {
  const body = app.slice(app.indexOf("'claim-want': async"), app.indexOf("'claim-give': async"));
  const offer = { hashlock: '0xh', makerReceive: '1Me', want: { contract: 'c' } };
  const s = { offer, want: { kind: 'koinos' }, takerLock: { id: 1, state: 1, deadline: 9_000_000 }, claimTried: tried, secret: 'x' };
  const down = () => { throw new Error('Failed to fetch'); };
  const env = {
    s, offer, state: { claimsSent: new Set() }, step: () => {}, riskAccepted: () => { if (risk) throw new Error(risk); },
    readLock: async () => (nodeDown ? down() : { ...s.takerLock, ...lock }), nowOn: async () => (nodeDown ? down() : now),
    planActions: () => ({ actions: [{ id: 'claim-want' }], warnings: [] }), secretMayBePublic: (x) => x.claimTried, backupOffer: () => null,
    claim: async (c, k, i, x, r, marking) => { for (const y of sentSteps) marking(y); if (claimError) throw new Error(claimError); return { payout: 'paid' }; },
    walletError: (e) => e.message, timeLeft: () => '2 h',
  };
  const run = new Function(...Object.keys(env), `return ({ ${body} })['claim-want'];`)(...Object.values(env));
  try { return { said: await run(), s }; } catch (e) { return { error: e.message, s }; }
}

test('the claim step, run: once a claim was sent, every later failure keeps "press Claim again"', async () => {
  const again = /secret may be public now: press Claim again right away/;
  const no = 'You said no in your wallet. Nothing was sent.';
  const first = await pressClaim({ sentSteps: ['sign', 'send'], claimError: 'It failed on chain.' });
  assert.match(first.error, again);
  assert.equal(first.s.claimTried, true);
  // a first press that never left the wallet is a plain error
  assert.equal((await pressClaim({ sentSteps: ['sign'], claimError: no })).error, no);
  // later presses: a wallet "no", a node that is down, the risk box, a node that lags and says "no such lock"
  assert.match((await pressClaim({ tried: true, claimError: no })).error, again);
  const down = await pressClaim({ tried: true, nodeDown: true });
  assert.match(down.error, again);
  assert.doesNotMatch(down.error, /no longer open|\(2 h left\)/, 'nothing is claimed about time from this device\'s clock');
  assert.match((await pressClaim({ tried: true, risk: 'Tick the box first. Nothing was sent.' })).error, again);
  assert.match((await pressClaim({ tried: true, lock: { state: 0, deadline: 0 }, claimError: 'no such lock' })).error, again);
});

test('the claim step, run: a claim that landed says Done, and a closed lock never says "press Claim again"', async () => {
  assert.match((await pressClaim({ tried: true, lock: { state: 2 } })).said, /^Done: you got the coins at 1Me/);
  assert.match((await pressClaim({ tried: true, lock: { state: 2, payout: 2 } })).said, /^Claimed: .*refused to pay you right now/);
  for (const o of [{ lock: { state: 3 } }, { now: 9_000_000 }]) {
    const r = await pressClaim({ tried: true, claimError: 'closed', ...o });
    assert.match(r.error, /no longer open to claim/);
    assert.doesNotMatch(r.error, /press Claim again/);
  }
});
