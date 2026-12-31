// The contract source verification page. Reads a contract's code fingerprint from a Koinos node
// and looks for a verification record on this site. Read only: no wallet, no keys, no transactions.
// Everything from the chain, a record or a file is shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { NETWORKS, MAINNET_CHAIN_ID, assertNetwork, parseNodeUrl } from '../lib/tools/allowances/src/allowances.js';
import {
  checkContract, hasEdits, isAddress, isWebLink, looksLikeWasm, registry, sha256Hex, sourceLinks, MAX_WASM_BYTES,
} from '../lib/tools/source-verification/src/verify.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const el = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), address: $('address'),
  check: $('check'), status: $('status'), result: $('result'), verdict: $('verdict'), fingerprint: $('fingerprint'),
  details: $('details'), wasm: $('wasm'), fileStatus: $('file-status'), fileBox: $('file-box'), fileFingerprint: $('file-fingerprint'),
};
const records = registry(new URL('./records/', document.baseURI).href);
let last = null; // { address, codeSha256 } of the last contract checked
let checking = false;

function say(target, text, kind = '') {
  target.replaceChildren();
  const span = document.createElement('span');
  if (kind) span.className = kind;
  span.textContent = text;
  target.append(span);
}

function node(tag, text, attrs = {}) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function link(href, text) {
  // Only https links to GitHub come from records (the record check enforces it); checked again here.
  const url = new URL(href);
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') return node('span', text);
  return node('a', text, { href: url.href, rel: 'noopener noreferrer' });
}

// A link to a contract's own app or demo (any https site): shows where it goes.
function appLink(href, text) {
  if (!isWebLink(href)) return node('span', text);
  const url = new URL(href);
  return node('a', `${text} (${url.hostname})`, { href: url.href, rel: 'noopener noreferrer' });
}

function appLinks(app) {
  const box = node('span');
  if (!app) return box;
  box.append(appLink(app.url, 'Open the app'));
  if (app.demo) box.append(' · ', appLink(app.demo, 'Try the demo'));
  if (app.site) box.append(' · ', appLink(app.site, 'Project website'));
  return box;
}

function row(list, label, value) {
  const li = node('li');
  li.append(node('strong', `${label}: `));
  if (value instanceof Node) li.append(value); else li.append(String(value));
  list.append(li);
}

let copyId = 0;
function codeBox(text) {
  const id = `copy-box-${copyId += 1}`;
  const box = node('div', undefined, { class: 'code' });
  const button = node('button', 'Copy', { type: 'button', class: 'copy', 'data-copy': id });
  const pre = node('pre', text, { id });
  box.append(button, pre);
  return box;
}

async function pickNode() {
  const choice = el.network.value;
  if (choice === 'custom') {
    const url = parseNodeUrl(el.customUrl.value);
    const provider = new TimeoutProvider([url]);
    const chainId = await provider.getChainId();
    return { provider, network: isMainnetChainId(chainId) ? 'mainnet' : 'test' };
  }
  const preset = NETWORKS[choice];
  if (!preset) throw new Error('pick a network');
  const provider = new TimeoutProvider([...preset.rpc]);
  await assertNetwork(provider, preset.network);
  return { provider, network: preset.network };
}

function showResult(result) {
  el.details.replaceChildren();
  const edited = result.status === 'verified' && hasEdits(result.record);
  $('plainly').textContent = edited
    ? 'We built its public source code again with one small change, shown below, and that is exactly what this contract runs. The project has not published that change; we worked it out from the code on chain. Anyone can read what it does. That does not mean it is safe.'
    : result.status === 'verified'
    ? 'Its public source code was built again, and it is exactly what this contract runs. Anyone can read what it does. That does not mean it is safe.'
    : '';
  el.fingerprint.textContent = result.codeSha256;
  const list = node('ul');
  if (result.status === 'verified') {
    const r = result.record;
    const links = sourceLinks(r);
    if (result.knownDeployment) {
      say(el.verdict, `Verified: ${r.name}`, 'ok');
      el.verdict.prepend(node('span', '✓ VERIFIED', { class: 'verified-stamp', 'aria-label': 'Verified source' }), ' ');
    } else {
      say(el.verdict, `Verified code: the same code as "${r.name}"`, 'ok');
      el.details.append(node('p', r.deployments?.length
        ? 'Careful: this address is NOT one of its known addresses. Anyone can deploy a copy of public code, so this may be a copy. Its app links are not shown.'
        : 'The record lists no addresses, so we cannot tell whether this is the original or a copy. Its app links are not shown here; see the list below.'));
    }
    if (r.description) row(list, 'What it does', r.description);
    if (r.app && result.knownDeployment) row(list, 'App', appLinks(r.app));
    row(list, 'Source', link(links.tree, `${r.source.repo.replace('https://github.com/', '')} at ${r.source.commit.slice(0, 12)}`));
    row(list, 'License', r.license);
    row(list, 'Built in', r.build.image);
    el.details.append(list);
    if (edited) {
      const changes = node('details', undefined, { id: 'edits', open: '' });
      changes.append(node('summary', 'What differs from the public source'));
      for (const e of r.source.edits) {
        changes.append(node('p', `In ${e.file}, this:`), codeBox(e.find), node('p', 'is this in the code that runs:'), codeBox(e.replace));
      }
      el.details.append(changes);
    }
    const how = node('details');
    how.append(node('summary', 'How it was built'), node('p', 'Each line runs inside that image, in order:'));
    const lines = [...(r.build.workdir === '.' ? [] : [`cd ${r.build.workdir}`]), ...r.build.install.map((s) => s.join(' ')), r.build.command.join(' ')];
    how.append(codeBox(lines.join('\n')), node('p', `It makes ${r.build.output}, whose fingerprint is the one below.`));
    el.details.append(how);
  } else if (result.status === 'changed') {
    say(el.verdict, 'Not verified: this contract\'s code has changed since it was verified.', 'bad');
    for (const e of result.earlier) row(list, 'Verified before as', e.name);
    el.details.append(list);
    el.details.append(node('p', result.system ? 'Block producers voted in new code for it. We have not found public source that makes this code.' : 'Its owner uploaded new code. Nobody has published the source for the new code yet.'));
  } else {
    say(el.verdict, 'Not verified: there is no public source on file for this code.', 'bad');
    el.details.append(node('p', 'That does not mean it is bad, only that nobody can check what it does. If it is your contract, see "Get your contract verified" below.'));
  }
  if (result.system) el.details.append(node('p', 'This is a system contract (part of Koinos itself).'));
  el.result.hidden = false;
}

el.network.addEventListener('change', () => { el.customRow.hidden = el.network.value !== 'custom'; });

el.check.addEventListener('click', async () => {
  if (checking) return;
  const address = el.address.value.trim();
  el.result.hidden = true;
  last = null;
  if (!isAddress(address)) {
    say(el.status, 'That is not a Koinos address. It starts with 1 and has 26 to 35 letters and numbers.', 'bad');
    return;
  }
  checking = true;
  el.check.disabled = true;
  say(el.status, 'Reading the contract from the node…');
  try {
    const { provider, network } = await pickNode();
    const result = await checkContract({ provider, address, records, network });
    if (result.status === 'not-a-contract') {
      say(el.status, 'This address has no contract. It is a normal wallet.', 'bad');
      return;
    }
    last = { address, codeSha256: result.codeSha256 };
    say(el.status, '');
    showResult(result);
    compareFile();
  } catch (error) {
    say(el.status, `Could not check: ${String(error?.message ?? error).slice(0, 300)}`, 'bad');
  } finally {
    checking = false;
    el.check.disabled = false;
  }
});

for (const b of document.querySelectorAll('[data-try]')) {
  b.addEventListener('click', () => { // these are mainnet contracts
    el.network.value = 'mainnet'; el.customRow.hidden = true; el.address.value = b.dataset.try; el.check.click();
  });
}

let fileSha = null;
function compareFile() {
  if (!fileSha) return;
  if (!last) {
    say(el.fileStatus, 'Fingerprint of your file is below. Check a contract above to compare.');
  } else if (fileSha === last.codeSha256) {
    say(el.fileStatus, `Same code: your file is exactly what ${last.address} runs.`, 'ok');
  } else {
    say(el.fileStatus, `Different code: your file is not what ${last.address} runs.`, 'bad');
  }
}

el.wasm.addEventListener('change', async () => {
  fileSha = null;
  el.fileBox.hidden = true;
  const file = el.wasm.files?.[0];
  if (!file) return;
  try {
    if (file.size > MAX_WASM_BYTES) throw new Error('that file is too big to be a contract.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!looksLikeWasm(bytes)) throw new Error('that is not a .wasm file.');
    fileSha = await sha256Hex(bytes);
    el.fileFingerprint.textContent = fileSha;
    el.fileBox.hidden = false;
    compareFile();
  } catch (error) {
    say(el.fileStatus, `Could not read the file: ${error.message}`, 'bad');
  }
});

// The list of verified contracts, from the record index on this site.
async function showVerifiedList() {
  const list = $('verified-list');
  try {
    const index = await records.index();
    list.replaceChildren();
    for (const r of index.records) {
      const li = node('li');
      li.append(node('strong', r.name));
      if (r.edited) li.append(' (public source plus a small change)');
      if (r.app) li.append(' · ', appLinks(r.app));
      for (const d of r.deployments) {
        li.append(node('br'), node('code', d.address));
        if (d.network !== 'mainnet' || !isAddress(String(d.address))) continue;
        const pick = node('button', 'Check it', { type: 'button', class: 'secondary pick-verified' });
        pick.addEventListener('click', () => { // one tap fills the box and checks it on mainnet
          el.network.value = 'mainnet'; el.customRow.hidden = true; el.address.value = d.address;
          el.address.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.check.click();
        });
        li.append(' ', pick);
      }
      li.append(node('br'), node('span', `Fingerprint ${r.codeSha256.slice(0, 16)}…`, { class: 'hint' }));
      list.append(li);
    }
    if (!index.records.length) list.append(node('li', 'None yet.'));
  } catch (error) {
    list.replaceChildren(node('li', `Could not load the list: ${error.message}`));
  }
}
showVerifiedList();

// Copy buttons (also the ones added with a result).
document.addEventListener('click', async (event) => {
  const button = event.target.closest?.('button.copy');
  if (!button) return;
  const label = 'Copy';
  const text = document.getElementById(button.dataset.copy)?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied ✓';
  } catch {
    button.textContent = 'Select the text and press Ctrl+C';
  }
  setTimeout(() => { button.textContent = label; }, 2500);
});
