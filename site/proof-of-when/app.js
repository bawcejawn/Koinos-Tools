// Proof of when: the page. A stamp is signed only in the person's own wallet (Kondor or Pocket Signer), after a
// "Check before you sign" box says in plain words what will happen. The file is read only to make its fingerprint,
// here in the browser; it is never sent. Text only: everything from the chain or the person is shown with textContent.

import { NETWORKS, createReader } from '../lib/tools/kit/src/chain-read.js';
import { TimeoutProvider, explainError } from '../lib/tools/koilib-fixes/src/index.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { utils } from 'koilib';
import {
  LIMITS, STAMP_TO, checkProof, describeStamp, fileWords, fingerprint, proofLink, proofWords, readProofLink,
} from '../lib/tools/proof-of-when/src/proof-of-when.js';
import { sendStamp } from '../lib/tools/proof-of-when/src/stamp.js';

const $ = (id) => document.getElementById(id);
const ui = {
  where: $('where'), connect: $('connect'), walletStatus: $('wallet-status'), reviewStatus: $('review-status'), network: $('network'),
  file: $('file'), fileStatus: $('file-status'), label: $('label'), review: $('review'), reviewBox: $('review-box'),
  reviewLines: $('review-lines'), sign: $('sign'), status: $('status'), done: $('done'), proofLink: $('proof-link'), openProof: $('open-proof'),
  koinRow: $('koin-row'), koin: $('koin'), checkCard: $('check-card'), checkLabel: $('check-label'), checkStatus: $('check-status'), checkFile: $('check-file'), checkMatch: $('check-match'),
};
const state = { address: null, sha: null, fileName: '', busy: false };
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

const params = new URLSearchParams(location.search);
// A link can pick the local test chain only on this computer: on the real site, a proof is always checked on mainnet.
if (params.get('network') === 'local' && ['127.0.0.1', 'localhost'].includes(location.hostname)) {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
const net = () => (ui.network.value === 'local' ? 'local' : 'mainnet');
// The local test chain kit has no name service, so it cannot say where its KOIN is: the person pastes it (or a link
// opened on this computer carries ?koin=). Mainnet always uses the real KOIN.
const onThisComputer = ['127.0.0.1', 'localhost'].includes(location.hostname);
if (onThisComputer && ADDRESS.test(params.get('koin') ?? '')) ui.koin.value = params.get('koin');
async function koinFor(network) {
  if (network === 'mainnet') return NETWORKS.mainnet.koin;
  const named = await readSystemAddress(NETWORKS.local.nodes[0], 'koin').catch(() => null);
  if (named) return named;
  const typed = ui.koin.value.trim();
  if (!ADDRESS.test(typed)) throw new Error('This test chain cannot say where its KOIN is: paste its KOIN address under Advanced.');
  return typed;
}

function showWhere() {
  ui.koinRow.hidden = net() !== 'local';
  const strong = document.createElement('strong');
  strong.textContent = NETWORKS[net()].label;
  ui.where.replaceChildren('🔌 Runs on ', strong, '.');
}

function say(node, text, kind = '') {
  node.textContent = text;
  node.className = kind ? `result ${kind}` : 'result';
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

function resetReview() {
  ui.reviewBox.hidden = true;
  ui.sign.disabled = true;
}

ui.network.addEventListener('change', () => {
  showWhere();
  resetReview();
});
showWhere();

/** The fingerprint of a picked file, read here in the browser. */
async function fileSha(file) {
  if (file.size > LIMITS.fileBytes) throw new Error('That file is over 2 GB: too big to fingerprint in a browser.');
  return fingerprint(await file.arrayBuffer());
}

// A stamp the block refused was sent and used Mana: its own words say so.
const words = (e) => (e?.revertedInBlock ? e.message : explainError(e)?.message ?? String(e?.message ?? e));

// ---- stamp ----

// The header's Connect wallet presses this button too (assets/wallet.js). Accounts come from kondorAccounts()
// (Kondor or Pocket Signer), never from window.kondor directly.
ui.connect.addEventListener('click', async () => {
  if (!walletReady()) {
    say(ui.walletStatus, 'No wallet found. Install Kondor, or use Pocket Signer (Connect wallet at the top), then reload this page.', 'bad');
    return;
  }
  say(ui.walletStatus, 'Waiting for your wallet… pick an account there.');
  try {
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Your wallet did not answer. Unlock it, reload this page and try again.');
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find((a) => ADDRESS.test(String(a))) : undefined;
    if (!address) throw new Error('Your wallet shared no account.');
    state.address = address;
    resetReview();
    say(ui.walletStatus, `Connected: ${address}`, 'good');
  } catch (e) {
    say(ui.walletStatus, words(e), 'bad');
  }
});

ui.file.addEventListener('change', async () => {
  resetReview();
  state.sha = null;
  const file = ui.file.files?.[0];
  if (!file) return;
  say(ui.fileStatus, 'Making the fingerprint… (the file stays here)');
  try {
    const sha = await fileSha(file);
    if (ui.file.files?.[0] !== file) return; // another file was picked meanwhile
    state.sha = sha;
    state.fileName = file.name;
    say(ui.fileStatus, `Fingerprint: ${sha}`, 'good');
  } catch (e) {
    if (ui.file.files?.[0] !== file) return; // another file was picked meanwhile
    say(ui.fileStatus, e.message, 'bad');
  }
});

ui.review.addEventListener('click', () => {
  resetReview();
  try {
    if (!state.address) throw new Error('Connect your wallet first (step 2).');
    if (!state.sha) throw new Error('Pick your file first (step 1).');
    if (state.address === STAMP_TO) throw new Error('This wallet is the stamp address itself: stamp from another wallet.');
    const lines = describeStamp({ from: state.address, sha: state.sha, fileName: state.fileName });
    ui.reviewLines.replaceChildren(...lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    ui.reviewBox.hidden = false;
    ui.sign.disabled = false;
    say(ui.reviewStatus, '');
    say(ui.status, 'Read the box, then press Stamp it.');
  } catch (e) {
    say(ui.reviewStatus, e.message, 'bad'); // beside the button: step 3 is not on screen yet
  }
});

// The wallet's signer, handed plain data (Kondor cannot receive class instances) and koilib's built-in token ABI
// for KOIN, so the wallet shows "transfer" with its details in words.
function plainSigner(address, koin) {
  const inner = walletSigner(address);
  const abi = JSON.parse(JSON.stringify(utils.tokenAbi));
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), { [koin]: abi })));
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

ui.sign.addEventListener('click', async () => {
  if (state.busy || ui.sign.disabled) return;
  state.busy = true;
  ui.sign.disabled = true;
  ui.done.hidden = true;
  const steps = {
    check: 'Checking the network…',
    estimate: 'Your wallet opens for a free test run (nothing goes in a block). Accept it to measure the Mana…',
    sign: 'Your wallet opens again: this is the real one. Check it says transfer 0.00000001 KOIN, and accept…',
    send: 'Sending…',
    wait: 'Sent. Waiting for the next block…',
  };
  const sha = state.sha;
  let network;
  let koin;
  const showLink = (tx) => {
    const link = new URL(proofLink({ tx, sha, label: ui.label.value }, new URL('./', location.href).href));
    if (network === 'local') {
      link.searchParams.set('network', 'local');
      link.searchParams.set('koin', koin);
    }
    ui.proofLink.textContent = link.href;
    ui.openProof.href = link.href;
    ui.done.hidden = false;
  };
  try {
    network = net();
    const nodes = [...NETWORKS[network].nodes];
    koin = await koinFor(network);
    const r = await sendStamp({
      provider: new TimeoutProvider(nodes), signer: plainSigner(state.address, koin), from: state.address, sha,
      network: network === 'mainnet' ? 'mainnet' : 'test', koin, onStep: (s) => say(ui.status, steps[s] ?? s),
    });
    showLink(r.transactionId);
    say(ui.status, `Stamped in block ${r.blockNumber}. Keep the link and the file.`, 'good');
  } catch (e) {
    if (e?.sentId) {
      // Sent, only not confirmed: keep the link, and leave the button off so nobody pays twice.
      showLink(e.sentId);
      say(ui.status, e.message, 'warn');
    } else {
      say(ui.status, words(e), 'bad');
      ui.sign.disabled = false;
    }
  } finally {
    state.busy = false;
  }
});

// ---- check a proof (from its link) ----

const proof = readProofLink(location.search);
if (proof) {
  ui.checkCard.hidden = false;
  if (proof.label) {
    ui.checkLabel.textContent = `Name given by whoever made the link (not checked): ${proof.label}`;
    ui.checkLabel.hidden = false;
  }
  let result = null;
  let fileMatch = null; // true / false once a file is dropped
  let fileSaid = ''; // that file's fingerprint
  const show = () => {
    const w = proofWords({ ...result, matches: fileMatch });
    const answer = $('check-answer');
    answer.className = `answer ${{ good: 'good', warn: 'unsure' }[w.level] ?? 'danger'}`;
    const line = (cls, text) => Object.assign(document.createElement('p'), { className: cls, textContent: text });
    answer.replaceChildren(line('answer-big', `${w.level === 'bad' ? '❌' : fileMatch && w.level === 'good' ? '✅' : '🕒'} ${w.big}`), ...(w.note ? [line('', w.note)] : []));
    say(ui.checkStatus, '');
    const details = [...w.details, ...(fileSaid ? [`Fingerprint of your file: ${fileSaid}`] : [])];
    $('check-details').replaceChildren(...details.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
    $('check-more').hidden = !details.length;
    if (fileSaid) {
      const f = fileWords({ sha: fileSaid, linkSha: proof.sha, result });
      say(ui.checkMatch, f.text, f.level);
    }
  };
  (async () => {
    say(ui.checkStatus, 'Reading the stamp from the chain…');
    try {
      const network = net();
      const koin = await koinFor(network);
      result = await checkProof(createReader({ network }), { tx: proof.tx, sha: proof.sha }, { koin });
      // The link's fingerprint must be the stamp's own: otherwise the link was changed.
      if (result.ok && !result.matches) result = { ok: false, why: 'The link\'s fingerprint is not the one in that stamp: the link was changed.' };
      show();
    } catch (e) {
      say(ui.checkStatus, `Could not read the stamp: ${words(e)} Try again in a minute.`, 'bad');
    }
  })();
  ui.checkFile.addEventListener('change', async () => {
    // The last file's answer goes first: "Proven" must never stand beside another file.
    fileMatch = null;
    fileSaid = '';
    say(ui.checkMatch, '');
    if (result) show();
    const file = ui.checkFile.files?.[0];
    if (!file) return;
    say(ui.checkMatch, 'Making the fingerprint… (the file stays here)');
    try {
      const sha = await fileSha(file);
      if (ui.checkFile.files?.[0] !== file) return;
      fileMatch = sha === proof.sha;
      fileSaid = sha;
      if (result) show();
      else {
        const f = fileWords({ sha, linkSha: proof.sha, result: null });
        say(ui.checkMatch, f.text, f.level);
      }
    } catch (e) {
      if (ui.checkFile.files?.[0] !== file) return; // another file was picked meanwhile
      say(ui.checkMatch, e.message, 'bad');
    }
  });
}
