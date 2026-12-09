// Easter egg hunt: the page. Transactions are signed only in the person's own wallet (Kondor or Pocket Signer), after a
// "Check before you sign" box says in plain words what will happen. Text only: everything from the
// chain or the person is shown with textContent.
//
// TODO(new-tool): build the transaction. The repo's pattern (see site/allowances/app.js):
//   - signer = walletSigner(address) from ../assets/wallet.js (Kondor or Pocket Signer, whichever the person
//     connected; never window.kondor directly); provider = new TimeoutProvider(nodes) from koilib-fixes;
//   - a koilib Contract with an ABI BUILT INTO THIS REPO (never one read from the chain or typed in:
//     CVE-2026-41242); add this file to tests/browser-abi-safety.test.js if it decodes;
//   - estimateMana / sendWithManaEstimate from koilib-fixes, and explainError for plain-words errors;
//   - check amounts and units (satoshi vs KOIN) in src/, with tests; e2e on the local test chain only;
//   - an INDEPENDENT REVIEW before merging (CLAUDE.md hard rule 1).

import { NETWORKS, parseUnits, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { explainError } from '../lib/tools/koilib-fixes/src/index.js';
import { kondorAccounts } from '../assets/wallet.js';
import { describeAction } from '../lib/tools/egg-hunt/src/egg-hunt.js';

const $ = (id) => document.getElementById(id);
const ui = {
  where: $('where'), connect: $('connect'), walletStatus: $('wallet-status'), network: $('network'), amount: $('amount'),
  review: $('review'), reviewBox: $('review-box'), reviewLines: $('review-lines'), sign: $('sign'), status: $('status'),
};
const state = { address: null };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}

function showWhere() {
  const strong = document.createElement('strong');
  strong.textContent = NETWORKS[ui.network.value].label;
  ui.where.replaceChildren('🔌 Runs on ', strong, '.');
}
ui.network.addEventListener('change', showWhere);
showWhere();

function say(node, text, kind = '') {
  node.textContent = text;
  node.className = kind ? `result ${kind}` : 'result';
}

const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(message)), ms))]);

// The header's Connect wallet presses this button too (assets/wallet.js). Accounts always come from
// kondorAccounts(), never from window.kondor directly (tests/wallet-bar.test.js). If this page ever fills a
// field that RECEIVES coins, skip it when lastAnswerFromMemory() is true (an address from memory).
ui.connect.addEventListener('click', async () => {
  try {
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.address = accounts?.[0]?.address ?? null;
    if (!state.address) throw new Error('Kondor shared no account.');
    say(ui.walletStatus, `Connected: ${state.address}`, 'good');
  } catch (e) {
    say(ui.walletStatus, explainError(e)?.message ?? String(e?.message ?? e), 'bad');
  }
});

ui.review.addEventListener('click', () => {
  ui.reviewBox.hidden = true;
  try {
    if (!state.address) throw new Error('Connect your wallet first (step 1).');
    const amount = parseUnits(ui.amount.value, 8);
    const plan = describeAction({ from: state.address, amount });
    ui.reviewLines.replaceChildren(...plan.lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    ui.reviewBox.hidden = false;
    ui.sign.disabled = false;
    say(ui.status, `You will sign as ${state.address}, for ${formatUnits(amount, 8)}.`);
  } catch (e) {
    say(ui.status, e.message, 'bad');
  }
});

ui.sign.addEventListener('click', () => {
  say(ui.status, 'TODO(new-tool): signing is not built yet.', 'bad');
});
