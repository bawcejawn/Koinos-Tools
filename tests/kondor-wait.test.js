// The way out when Kondor never answers a signing request (site/assets/kondor-wait.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STOPPED, orStop, stoppable } from '../site/assets/kondor-wait.js';
import { TEST_COPY_NOTE } from '../tools/koilib-fixes/src/index.js';
import { describeError as escrow } from '../tools/escrow/src/escrow.js';
import { describeError as tokenLock } from '../tools/token-lock/src/lock.js';
import { describeError as payLinks } from '../tools/pay-links/src/pay.js';
import { describeError as names } from '../tools/names/src/create.js';
import { describeError as tokenLaunch } from '../tools/token-launch/src/launch.js';
import { describeError as allowances } from '../tools/allowances/src/allowances.js';
import { describeActionError as koincity } from '../tools/koincity-stakes/src/actions.js';
import { describeSendError as airdrop } from '../tools/airdrop/src/send.js';

test('an answer in time passes through, good or bad, with no bar', async () => {
  let shown = 0;
  const show = () => { shown += 1; return () => {}; };
  assert.equal(await orStop(Promise.resolve('signed'), { afterMs: 50, show }), 'signed');
  await assert.rejects(orStop(Promise.reject(new Error('denied')), { afterMs: 50, show }), /denied/);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(shown, 0);
});

test('no answer: the bar shows, Stop waiting gives the page back, and a late answer is dropped', async () => {
  let stop;
  let hidden = 0;
  let late;
  const wait = orStop(new Promise((r) => { late = r; }), { afterMs: 1, show: (s) => { stop = s; return () => { hidden += 1; }; } });
  await new Promise((r) => setTimeout(r, 20));
  stop();
  late('signed after all');
  await assert.rejects(wait, { message: STOPPED });
  assert.ok(hidden >= 1);
});

test('a slow answer takes the bar away', async () => {
  let hidden = 0;
  const v = await orStop(new Promise((r) => setTimeout(() => r('ok'), 30)), { afterMs: 1, show: () => () => { hidden += 1; } });
  assert.equal(v, 'ok');
  assert.equal(hidden, 1);
});

test('the signer stays the same signer: same answers, arguments and other methods, own or inherited', async () => {
  class Inner {
    constructor() { this.who = 'me'; }
    getAddress() { return this.who; }
    async signTransaction(...args) { return [this.who, ...args]; }
  }
  const inner = new Inner();
  const s = stoppable(inner);
  assert.equal(s.getAddress(), 'me');
  assert.deepEqual(await s.signTransaction('tx', { abi: 1 }), ['me', 'tx', { abi: 1 }]);
  assert.equal(s.signMessage, undefined);
  assert.equal(stoppable({ getAddress: () => 'x', signMessage: async (m) => m }).getAddress(), 'x');
});

test('every page that sends: "Stopped waiting", never "You said no", and the test-copy note after the free test run', () => {
  const error = (more) => Object.assign(new Error(STOPPED), { fromWallet: true, ...more });
  for (const [name, describe] of Object.entries({ escrow, tokenLock, payLinks, names, tokenLaunch, allowances, koincity, airdrop })) {
    const before = describe(error(), 'sign');
    assert.match(before, /^Stopped waiting for Kondor\..*(Nothing was sent|Nothing more was sent)/, name);
    const after = describe(error({ afterTestRun: true }), 'sign');
    assert.match(after, /^Stopped waiting for Kondor\./, name);
    assert.ok(after.includes(TEST_COPY_NOTE), `${name}: ${after}`);
    for (const words of [before, after]) assert.doesNotMatch(words, /said no|undefined/, name);
  }
  assert.match(airdrop(error({ afterTestRun: true })), /Batches already sent stay sent/);
});

test('the wait itself never touches a key, the network or the page as HTML', () => {
  const code = readFileSync(new URL('../site/assets/kondor-wait.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /innerHTML|fetch\(|localStorage|sendTransaction|privateKey/);
});
