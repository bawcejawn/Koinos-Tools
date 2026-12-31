// The "Upgrades" box on the pages of the contracts Koinos Tools runs for everyone (gift links, airdrop claims, the
// site's egg basket, the Mana Station). Carl, 2026-12-16: these contracts can be upgraded, but only openly: the
// upgrade wallet (a separate Kondor account used only for upgrades) announces the new code's fingerprint on chain,
// and it can land 2 days later. Everyone sees the state in one plain line; the upgrade wallet also sees its buttons.
// The rules and the checks live in tools/kit/src/upgrade.js; this file only draws them. Text from the chain goes in
// with textContent only. Only builds this site publishes can be announced or uploaded.

import {
  NOTICE_MS, describeUpgrade, readUpgrade, sendUpgradeAction,
} from '../lib/tools/kit/src/upgrade.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { plainError } from './errors.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
};

async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const STEP_WORDS = {
  check: 'Checking the contract\'s upgrade rule on the chain…',
  estimate: 'Kondor opens for a free test run: accept it to measure the Mana…',
  sign: 'Kondor opens again: check it is the upgrade wallet, then approve…',
  wait: 'Sent. Waiting for a block…',
  confirm: 'Reading the result back from the chain…',
};

/**
 * Draws the box into `root` and returns { refresh }. opts:
 *  - abi, codes (sha256 -> template of the builds this site publishes), codeUrl (the newest build's .wasm on this site);
 *  - contract(): the contract address shown on the page; provider(); network(): 'mainnet' or 'test';
 *  - accounts(): the Kondor accounts the person shared; signerFor(address): a signer for one of them;
 *  - onNote(level, text): optional, to show the plain line elsewhere on the page too.
 */
export function mountUpgradePanel(root, opts) {
  const status = el('p', { className: 'result', role: 'status' });
  const busy = { on: false };
  const result = el('p', { className: 'result', role: 'status' });
  result.setAttribute('aria-live', 'polite');
  const offerInput = el('input', { type: 'text', placeholder: '1... (the new upgrade wallet)', autocomplete: 'off', spellcheck: false, maxLength: 40 });
  const sealInput = el('input', { type: 'text', placeholder: 'type SEAL', autocomplete: 'off', spellcheck: false, maxLength: 10 });
  const btn = (text, action) => {
    const b = el('button', { type: 'button', className: 'secondary', textContent: text });
    b.dataset.upgradeAction = action;
    b.addEventListener('click', () => run(action));
    return b;
  };
  const owner = el('div', { hidden: true },
    el('p', { className: 'hint', textContent: `Upgrade wallet only. An upgrade is announced first; the announced build can be uploaded ${NOTICE_MS / 86_400_000} days later, for 7 days. Only builds this site publishes can be announced.` }),
    el('p', { className: 'actions' }, btn('Announce the newest build', 'announce'), ' ', btn('Upload the announced build', 'upload'), ' ', btn('Cancel the announcement', 'cancel')),
    el('label', { textContent: 'Hand the upgrade role to another wallet (it takes it with its own signature)' }), offerInput,
    el('p', { className: 'actions' }, btn('Offer the role', 'offer')),
    el('label', { textContent: 'Seal the code for good (nobody can ever upgrade it again; can not be undone)' }), sealInput,
    el('p', { className: 'actions' }, btn('Seal for good', 'seal')),
  );
  const offered = el('p', { className: 'actions', hidden: true }, btn('Take the offered upgrade role', 'accept'));
  root.replaceChildren(status, owner, offered, result);
  let last = null; // { address, u }: the state read last, and the contract it belongs to
  let reads = 0;
  let drawn = null; // the contract the box was last about

  async function newestCode() {
    const res = await fetch(opts.codeUrl);
    if (!res.ok) throw new Error(`The newest build could not be loaded (HTTP ${res.status}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sha = await sha256Hex(bytes);
    if (!opts.codes[sha]) throw new Error('The newest build on this site does not match a published fingerprint. Reload the page.');
    return { bytes, sha };
  }

  async function refresh() {
    const address = opts.contract();
    const seq = ++reads;
    last = null;
    if (address !== drawn) { // another contract: what was typed or done for the last one says nothing about it
      drawn = address;
      sealInput.value = offerInput.value = '';
      if (!busy.on) result.textContent = '';
    }
    owner.hidden = true;
    offered.hidden = true;
    if (!address) {
      status.textContent = 'Pick a contract above to see who can upgrade it.';
      return null;
    }
    try {
      const provider = opts.provider();
      const u = await readUpgrade({ provider, contract: address, abi: opts.abi });
      const head = await provider.getHeadInfo();
      const mainnet = isMainnetChainId(await provider.getChainId());
      if (seq !== reads) return null; // another contract (or a newer read) is on its way: this answer is old
      const said = describeUpgrade(u, { now: Number(head?.head_block_time ?? Date.now()), codes: opts.codes, mainnet });
      status.className = `result${said.level === 'danger' ? ' bad' : ''}`;
      status.textContent = said.text;
      opts.onNote?.(said.level, said.text);
      const mine = opts.accounts();
      owner.hidden = !(u.upgrader && mine.includes(u.upgrader));
      offered.hidden = !(u.offeredUpgrader && mine.includes(u.offeredUpgrader));
      last = { address, u };
      return u;
    } catch (e) {
      if (seq !== reads) return null;
      status.className = 'result';
      status.textContent = `Could not read who can upgrade this contract (${plainError(e)}). Try again in a moment.`;
      return null;
    }
  }

  async function run(action) {
    if (busy.on) return;
    busy.on = true;
    let about = '';
    try {
      // Everything below is for this one contract, whatever is picked on the page while the wallet is open.
      const address = opts.contract();
      about = address;
      const provider = opts.provider();
      const network = opts.network();
      if (drawn !== address) { // the page moved on and the box still tells about the last contract: show this one first
        await refresh();
        throw new Error('Another contract is picked on this page now. Read the lines above, then press again.');
      }
      const u = last && last.address === address ? last.u : await refresh();
      if (!u || !address || opts.contract() !== address) throw new Error('Pick the contract first.');
      const signerAddress = action === 'accept' ? u.offeredUpgrader : u.upgrader;
      if (!opts.accounts().includes(signerAddress)) throw new Error(`Connect the ${action === 'accept' ? 'offered' : ''} upgrade wallet (${signerAddress}) in Kondor first.`);
      const extra = {};
      if (action === 'announce' || action === 'upload') {
        const code = await newestCode();
        extra.hash = code.sha;
        extra.bytecode = code.bytes;
      }
      if (action === 'offer') extra.upgrader = offerInput.value.trim();
      if (action === 'seal' && sealInput.value.trim() !== 'SEAL') throw new Error('Type SEAL in the box first: sealing can never be undone.');
      const r = await sendUpgradeAction({
        provider, signer: opts.signerFor(signerAddress), contract: address, abi: opts.abi, network,
        action, codes: opts.codes, ...extra,
        onStep: (s) => {
          result.className = 'result';
          result.textContent = STEP_WORDS[s] ?? 'Working…';
        },
      });
      result.className = 'result ok';
      result.textContent = `Done for ${address} (block ${r.blockNumber}).`;
      sealInput.value = '';
      await refresh();
    } catch (e) {
      // After a send, the words come from the sender itself: "check your internet, try again" would invite a second one.
      const wasSent = e?.revertedInBlock || e?.unconfirmed;
      result.className = 'result bad';
      result.textContent = `${about && about !== opts.contract() ? `${about}: ` : ''}${wasSent ? e.message : plainError(e)}`;
      if (wasSent) await refresh();
    } finally {
      busy.on = false;
    }
  }

  refresh();
  return { refresh };
}
