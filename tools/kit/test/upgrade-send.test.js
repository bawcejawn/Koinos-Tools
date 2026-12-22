// An upgrade step the chain refused, or nobody could confirm, must never read as done: sendUpgradeAction returns only
// when the block kept the transaction and the contract itself shows the change. A pretend node, random keys, no chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Contract, Signer, utils } from 'koilib';
import { NOTICE_MS, WINDOW_MS, sendUpgradeAction } from '../src/upgrade.js';

const abi = JSON.parse(readFileSync(new URL('../../mana-sponsor/contract/mana-sponsor-abi.json', import.meta.url), 'utf8'));
const CHAIN = Buffer.from([0x12, 0x20, ...new Array(32).fill(7)]).toString('base64url');
const NOW = 1_800_000_000_000;
const newSigner = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const CONTRACT = newSigner().getAddress();
const BUILD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const SHA = createHash('sha256').update(BUILD).digest('hex');
const CURRENT = 'b'.repeat(64);
const codes = { [SHA]: 'the next build' };
const LOG = 'transaction reverted: insufficient rc';

const wallet = newSigner();
const next = newSigner();
const U = wallet.getAddress();
const N = next.getAddress();
const base = { upgrader: U, notice_ms: String(NOTICE_MS), window_ms: String(WINDOW_MS), current_hash: `0x${CURRENT}` };
const pending = (readyAt) => ({ pending_hash: `0x${SHA}`, announced_at: String(readyAt - NOTICE_MS), ready_at: String(readyAt), expires_at: String(readyAt + WINDOW_MS) });

// Each action: who signs, what the contract says before, and what it says once it worked.
const ACTIONS = {
  announce: { before: base, after: { ...base, ...pending(NOW + NOTICE_MS) }, args: { hash: SHA } },
  cancel: { before: { ...base, ...pending(NOW + 1000) }, after: base },
  upload: { before: { ...base, ...pending(NOW - 1000) }, after: { ...base, ...pending(NOW - 1000), current_hash: `0x${SHA}` }, args: { bytecode: BUILD } },
  offer: { before: base, after: { ...base, offered_upgrader: N }, args: { upgrader: N } },
  accept: { signer: next, before: { ...base, offered_upgrader: N }, after: { ...base, upgrader: N } },
  seal: { before: base, after: { ...base, upgrader: '', sealed: true } },
};

const encode = async (info) => {
  const c = new Contract({ id: CONTRACT, abi });
  return utils.encodeBase64url(await c.serializer.serialize(info, abi.methods.get_upgrade.return));
};

// block: 'good' | 'reverted' | 'missing' (no receipt) | 'down' (the block can't be read) | 'silent' (wait never ends) |
//   'lost' (the node broke off while taking the transaction)
// shows: how many reads after the send still give the old answer (Infinity: it never changes); 'error': reads fail
function node({ before, after }, { block = 'good', shows = 0 } = {}) {
  const sent = [];
  let reads = 0;
  return {
    sent,
    getChainId: async () => CHAIN,
    getNextNonce: async () => 'KAE=',
    getNonce: async () => 0,
    getAccountRc: async () => '1000000000',
    getHeadInfo: async () => ({ head_topology: { id: '0xhead', height: '9' }, head_block_time: String(NOW) }),
    readContract: async () => {
      if (!sent.length) return { result: await encode(before) };
      if (shows === 'error') throw new Error('Failed to fetch');
      return { result: await encode(reads++ < shows ? before : after) };
    },
    call: async (method) => {
      if (!method.startsWith('block_store.')) return {};
      if (block === 'down') throw new Error('timeout');
      const reverted = block === 'reverted';
      return { block_items: [{ receipt: { transaction_receipts: block === 'missing' ? [] : sent.map((id) => ({ id, reverted, logs: reverted ? [LOG] : [] })) } }] };
    },
    sendTransaction: async (transaction, broadcast = true) => {
      if (broadcast) sent.push(transaction.id);
      if (broadcast && block === 'lost') throw Object.assign(new Error('The node did not confirm the transaction (timeout)'), { name: 'SubmitUnknownError', txId: transaction.id });
      const wait = async () => { if (block === 'silent') throw new Error('timed out'); return { blockId: '0xblock', blockNumber: 9 }; };
      return { transaction: { ...transaction, wait }, receipt: { id: transaction.id, rc_used: '1000', reverted: false, events: [], logs: [] } };
    },
  };
}

const run = (provider, action) => sendUpgradeAction({
  provider, signer: ACTIONS[action].signer ?? wallet, contract: CONTRACT, abi, network: 'test', action, codes, waitMs: 1000, confirmTries: 3, confirmPauseMs: 1, ...ACTIONS[action].args,
});

for (const [action, states] of Object.entries(ACTIONS)) {
  test(`${action}: works, and a node one read behind is waited for`, async () => {
    for (const shows of [0, 2]) {
      const r = await run(node(states, { shows }), action);
      assert.equal(r.blockNumber, 9);
      assert.ok(r.upgrade);
    }
  });

  test(`${action}: refused by the block is a failure with its reason, even if the contract happens to show the change`, async () => {
    for (const shows of [0, Infinity]) {
      const p = node(states, { block: 'reverted', shows });
      await assert.rejects(run(p, action), (e) => {
        assert.equal(e.revertedInBlock, true);
        assert.match(e.message, /^It failed on chain, so nothing changed .*insufficient rc$/);
        return true;
      });
      assert.equal(p.sent.length, 1, 'it really was sent');
    }
  });

  test(`${action}: the contract never shows the change, so it is not done`, async () => {
    for (const block of ['good', 'missing']) {
      const p = node(states, { block, shows: Infinity });
      await assert.rejects(run(p, action), (e) => {
        assert.equal(e.unconfirmed, true);
        assert.ok(e.message.includes(p.sent[0]), 'says which transaction');
        assert.match(e.message, /not confirmed.*before you try again/);
        return true;
      });
    }
  });
}

test('sent but unreadable afterwards: "sent, not confirmed", sent once, never "try again in a minute"', async () => {
  for (const how of [{ block: 'silent' }, { block: 'down' }, { block: 'lost' }, { shows: 'error' }]) {
    const p = node(ACTIONS.announce, how);
    await assert.rejects(run(p, 'announce'), (e) => {
      assert.equal(e.unconfirmed, true, JSON.stringify(how));
      assert.match(e.message, /^It was sent.*before you try again/);
      return true;
    });
    assert.equal(p.sent.length, 1);
  }
});

test('refused before anything was sent keeps its own words', async () => {
  const p = node(ACTIONS.announce);
  await assert.rejects(sendUpgradeAction({ provider: p, signer: next, contract: CONTRACT, abi, network: 'test', action: 'announce', hash: SHA, codes }), (e) => /Only the upgrade wallet.*Nothing was sent/.test(e.message) && !e.unconfirmed && !e.revertedInBlock);
  assert.equal(p.sent.length, 0);
});

test('the Upgrades box shows those words as they are, and "Done" only after the send returned', () => {
  const panel = readFileSync(new URL('../../../site/assets/upgrade-panel.js', import.meta.url), 'utf8');
  assert.match(panel, /const wasSent = e\?\.revertedInBlock \|\| e\?\.unconfirmed;/);
  assert.match(panel, /wasSent \? e\.message : plainError\(e\)/);
  assert.ok(panel.indexOf('await sendUpgradeAction(') < panel.indexOf('`Done (block'));
});
