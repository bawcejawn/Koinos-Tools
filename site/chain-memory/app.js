// Chain memory page. READ ONLY: it reads this site's own files (the chain memory, the known contracts
// list and the verified token list). No node, no wallet, nothing signed or sent. Every text from the
// chain (token names and symbols) is shown with textContent, never as HTML.

import { KOINOS_ADDRESS, auditFamilies, blockAge, uploadDay, knownLabels, latestUploads, lookup, mostUpgraded, namedFamilies, newContractsOverTime, parseUploads, summarize, topFamilies } from '../lib/tools/chain-memory/src/summary.js';
import { describeFamily, indexAudit, validateAudit } from '../lib/tools/contract-audit/src/lookup.js';
import { report } from '../assets/viewer.js';
import { plainError } from '../assets/errors.js';

const DATA = '../lib/chain-memory/mainnet/';
const ABIS = '../lib/contract-audit/'; // + family.abi (abis/<sha>.json)
const CONFIDENCE_WORDS = {
  known: 'Named from its source or a known build',
  likely: 'Likely, from the functions its code answers',
  unknown: 'Not named yet',
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), lookup: $('lookup'), result: $('result'), overview: $('overview'), families: $('families'), upgraded: $('upgraded'), latest: $('latest') };
const n = (x) => Number(x).toLocaleString('en-US');

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

let loadFailed = false; // the files did not load: nothing can be looked up until a reload
let memory = null; // { index, uploads, labels, families (codeSha256 -> audit facts), audit (bySha) }

// A link that looks up an address on this page (and works as a plain link too).
function pick(address) {
  const a = el('a', { class: 'addr', href: `?address=${encodeURIComponent(address)}`, text: address });
  a.addEventListener('click', (e) => {
    e.preventDefault();
    ui.address.value = address;
    show(address);
    ui.address.scrollIntoView({ block: 'center' });
  });
  return a;
}

function times(count) {
  return count === 1 ? 'once' : `${n(count)} times`;
}

function show(raw) {
  const address = String(raw ?? '').trim();
  if (!memory) {
    ui.result.replaceChildren(el('p', { class: 'hint', text: loadFailed
      ? 'The chain memory did not load, so nothing was looked up. Reload the page to try again.'
      : 'Still loading the chain memory. Wait a moment, then press Look it up again.' }));
    return;
  }
  history.replaceState(null, '', address ? `?address=${encodeURIComponent(address)}` : location.pathname);
  if (!address) {
    ui.result.replaceChildren(el('p', { class: 'hint', text: 'Type a contract address above, or tap Try KOIN or Try A Few Pools. Then press Look it up.' }));
    return;
  }
  if (!KOINOS_ADDRESS.test(address)) {
    ui.result.replaceChildren(el('p', { class: 'bad', text: 'That is not a Koinos address. It starts with 1 and has 26 to 35 letters and numbers.' }));
    return;
  }
  const found = lookup(memory.index, memory.uploads, address, memory.labels, memory.families);
  if (!found) {
    ui.result.replaceChildren(el('div', { class: 'card' },
      el('h3', { text: 'Not a contract in the memory' }),
      el('p', { text: `No contract was uploaded at this address up to block ${n(memory.index.scannedTo)}. It may be a plain wallet, a typo, or a contract made after that block.` }),
      el('p', {}, el('a', { href: `../address-book/?address=${encodeURIComponent(address)}`, text: 'Check this address in the address book' }))));
    return;
  }
  const { contract, what, familySize, family, sameCode, history: ups, upgrades, sharedSymbol, codeKnown } = found;
  const warn = sharedSymbol.length > 0 || upgrades > 0;
  const next = [{ label: upgrades > 0 ? 'Compare its versions, and who can change it' : 'Who can change it', href: `../contract-diff/?a=${encodeURIComponent(contract.address)}`, primary: true }];
  if (contract.token) next.push({ label: 'Token report card', href: `../token-report-card/?token=${encodeURIComponent(contract.address)}` });
  const age = blockAge(memory.index, contract.firstUpload.height);
  const summary = report(el('div'), {
    items: [
      { value: age ? age.replace('about ', '') : `Block ${n(contract.firstUpload.height)}`, label: age ? `old, about (first uploaded at block ${n(contract.firstUpload.height)})` : 'first uploaded', tone: 'info' },
      { value: upgrades === 0 ? 'Never' : n(upgrades), label: upgrades === 0 ? 'changed since' : (upgrades === 1 ? 'upgrade' : 'upgrades'), tone: upgrades === 0 ? 'good' : 'warn' },
      { value: codeKnown ? n(familySize) : 'Not yet', label: codeKnown ? (familySize === 1 ? 'contract with this code (only this one)' : 'contracts with this exact code') : 'code fingerprint (left out of the code families)', tone: codeKnown ? 'info' : 'warn' },
    ],
    says: sharedSymbol.length
      ? `${sharedSymbol.length} other ${sharedSymbol.length === 1 ? 'contract calls itself' : 'contracts call themselves'} ${contract.token.symbol} too. Check you have the right one before you buy or accept it.`
      : upgrades > 0
        ? `Its code was replaced ${times(upgrades)}. Whoever controls it can change what it does: check who with the button below.`
        : 'Its code has never changed since it was uploaded.',
    mood: warn ? 'warn' : 'good',
    next,
  });
  const card = el('div', { class: 'card' },
    el('h3', { text: what }),
    el('p', {}, el('a', { class: 'addr', href: EXPLORER(contract.address), target: '_blank', rel: 'noopener noreferrer', text: contract.address })),
    el('p', { class: 'dev-big', text: `${age ? `On Koinos for ${age}` : 'On Koinos'}, ${upgrades === 0 ? 'and never changed since' : `changed ${times(upgrades)}`}${sharedSymbol.length ? `, and ${n(sharedSymbol.length)} more use its name` : ''}.` }),
    summary);
  if (!codeKnown) {
    card.append(el('p', { text: 'This contract’s code fingerprint has not been read yet, so it is left out of the “same code” lists. Its upload history below is still right. Check again after the next update, or open Contract finder.' }));
    card.append(el('p', {}, el('a', { href: `../contract-finder/?q=${encodeURIComponent(contract.address)}`, text: 'Search for it in Contract finder' })));
  }
  card.append(codeBox(contract, family));
  if (contract.token) {
    card.append(el('p', { class: 'hint', text: `It answers like a token: ${contract.token.name} (${contract.token.symbol}), ${contract.token.decimals} decimals. That is what the token says about itself.` }));
  }
  if (sharedSymbol.length) {
    card.append(el('h4', { text: `Others called ${contract.token.symbol}` }), el('ul', {}, ...sharedSymbol.slice(0, 10).map((a) => el('li', {}, pick(a)))));
  }
  if (sameCode.length) {
    card.append(el('h4', { text: 'Some contracts with the same code' }), el('ul', {}, ...sameCode.map((a) => el('li', {}, pick(a)))));
  }
  card.append(el('h4', { text: 'Upload history' }), el('ol', {}, ...ups.slice(-10).map((u, i, list) => el('li', { text: `${[uploadDay(memory.index, u, memory.uploads), `block ${n(u.height)}`].filter(Boolean).join(', ')}${u === ups[0] ? ' (first upload)' : ''}` + (i === list.length - 1 && ups.length > 10 ? ` (last ${list.length} of ${ups.length} shown)` : '') }))));
  ui.result.replaceChildren(card);
}

// What its code is (item 58) and every function it answers (item 59), from the contract audit.
function codeBox(contract, family) {
  const box = el('section', { class: `cm-code is-${family?.confidence ?? 'unknown'}` }, el('h4', { text: 'What its code is' }));
  if (!family) {
    box.append(el('p', { class: 'hint', text: 'The contract audit has not read this code yet (it is newer than the audit, or the audit file did not load).' }));
    return box;
  }
  const full = memory.audit?.bySha.get(contract.codeSha256);
  const said = full ? describeFamily(full) : null;
  box.append(
    el('p', {}, el('strong', { text: family.confidence === 'unknown' ? 'No name yet' : family.name }), ' ',
      el('span', { class: `cm-badge is-${family.confidence}`, text: CONFIDENCE_WORDS[family.confidence] ?? '' })),
  );
  // Named from its source or a known build, but its functions are not listed yet: one plain line, not "not read" twice.
  const named = family.confidence === 'known';
  for (const line of (said?.lines ?? []).slice(1, 5).filter((l) => !(named && l === 'Its code has not been read yet.'))) box.append(el('p', { class: 'hint', text: line }));
  if (family.methods.length) {
    box.append(el('p', { class: 'cm-fn-title', text: `Functions its code answers (${family.methods.length}):` }),
      el('ul', { class: 'cm-fns' }, ...family.methods.map((m) => el('li', {},
        el('a', { href: `../contract-finder/?q=${encodeURIComponent(m)}`, title: `Every contract that answers ${m}`, text: m })))));
  } else {
    box.append(el('p', { class: 'hint', text: family.confidence === 'known' ? 'We know which code this is, but have not listed its functions yet.' : 'We could not read which functions its code answers.' }));
  }
  if (family.abi) box.append(el('p', {}, el('a', { href: ABIS + family.abi, download: `${contract.address}-abi.json`, text: 'Download the ABI it was uploaded with' }), el('span', { class: 'hint', text: ' (to call it from your own code)' })));
  return box;
}

// What a code family is, in a few words. A family is many contracts, so a label of one of them is
// shown as "includes ...", never as the name of the whole family.
function familyText(f) {
  if (f.family && f.family.confidence !== 'unknown') return f.family.confidence === 'likely' ? `likely ${f.family.name}` : f.family.name;
  if (f.symbols.length === 1 && f.symbols[0] === 'KOINDX-LP') return 'KoinDX pool shares (one per pair)';
  if (f.label) return f.count === 1 ? f.label : `includes ${f.label}`;
  if (f.symbols.length) return `tokens, e.g. ${f.symbols.slice(0, 4).join(', ')}${f.symbols.length > 4 ? '…' : ''}`;
  return 'no name yet';
}

// Bars of new contracts per bucket of blocks. Heights are set through the style object (allowed by the
// page's CSP, which only forbids inline style attributes in the HTML).
function timeline(index) {
  const buckets = newContractsOverTime(index, 20);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const box = $('timeline');
  box.setAttribute('aria-label', `New contracts over time: ${buckets.map((b) => b.count).join(', ')}`);
  box.replaceChildren(...buckets.map((b) => {
    const bar = el('span', { class: b.count ? 'bar' : 'bar empty', title: `Blocks ${n(b.from)} to ${n(b.to)}: ${n(b.count)} new contracts` });
    bar.style.height = `${Math.max(2, Math.round((b.count / max) * 100))}%`;
    return bar;
  }));
  $('timeline-end').textContent = `Block ${n(index.scannedTo)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function updatedWords(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

function showUpdated(iso) {
  const when = updatedWords(iso);
  $('updated').textContent = when
    ? `Data last updated ${when}. New contracts are added when the chain memory is refreshed.`
    : 'The file did not say when it was last updated. The lists below are still safe to read.';
}

function listOr(node, items, empty) {
  node.replaceChildren(...(items.length ? items : [el('li', { text: empty })]));
}

function overview() {
  const { index, uploads, labels, families } = memory;
  const s = summarize(index, uploads);
  const named = namedFamilies(index, families);
  const skipped = s.missingFingerprints
    ? ` ${n(s.missingFingerprints)} ${s.missingFingerprints === 1 ? 'contract has' : 'contracts have'} no code fingerprint yet, so ${s.missingFingerprints === 1 ? 'it is' : 'they are'} left out of the code families below. A look-up of that address still works.`
    : '';
  const biggest = s.biggestFamilies.reduce((a, b) => a + b, 0);
  const copies = s.biggestFamilies.length
    ? `Most contracts are copies: the ${s.biggestFamilies.length} biggest codes are used by ${n(biggest)} contracts.`
    : 'No code fingerprints to group yet.';
  showUpdated(index.generatedAt);
  report(ui.overview, {
    items: [
      { value: n(s.contracts), label: 'contracts ever uploaded', tone: 'info' },
      { value: n(s.upgraded), label: 'were upgraded at least once', tone: 'warn' },
      { value: n(s.codeFamilies), label: families.size ? `different codes, ${n(named.known + named.likely)} of them named` : 'different codes', tone: 'info' },
      { value: n(s.otherTokens), label: `tokens, plus ${n(s.koindxPairs)} KoinDX pool shares`, tone: 'info' },
    ],
    says: `This counts every contract ever uploaded to Koinos, up to block ${n(s.scannedTo)}. ${copies}${skipped}`,
  });
  timeline(index);
  listOr(ui.families, topFamilies(index, labels, 10, families).map((f) => el('li', {},
    el('strong', { text: `${n(f.count)} contracts` }), ' ',
    el('span', { text: `· ${familyText(f)} ` }),
    el('span', { class: 'hint', text: 'e.g. ' }), pick(f.example))),
  'No code families to show yet. Look up an address above.');
  listOr(ui.upgraded, mostUpgraded(index, 10).map((c) => el('li', {},
    el('strong', { text: `${n(c.uploads)} uploads` }), ' ', el('span', { text: `· ${labels.get(c.address)?.name ?? (c.token ? `${c.token.symbol}` : 'no name yet')} ` }), pick(c.address))),
  'No upgrades to show yet.');
  listOr(ui.latest, latestUploads(uploads, 10).map((u) => el('li', {},
    el('span', { text: `Block ${n(u.height)} · ` }), pick(u.contract))),
  'No uploads to show yet.');
}

function loadError(e) {
  const raw = String(e?.message ?? e ?? '');
  const text = /cannot read propert|is not a function|of undefined|of null/i.test(raw)
    ? 'The chain memory has a gap this page could not read. Reload the page. If it stays blank, use Contract finder. Nothing was sent.'
    : plainError(e, 'Could not read the chain memory. ');
  ui.overview.replaceChildren(
    el('p', { class: 'bad', text: text }),
    el('p', {}, el('a', { href: '../contract-finder/', text: 'Search contracts in Contract finder instead' })),
  );
  if (!$('updated').textContent || $('updated').textContent.startsWith('Loading')) {
    $('updated').textContent = 'The chain memory did not finish loading.';
  }
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`could not read ${url} (HTTP ${res.status})`);
  return res.json();
}

// Koinos facts for AI helpers (item 66): how many lessons, by topic. Only numbers and our own topic
// words are shown; nothing from the file is put into the page as HTML.
const TOPIC_WORDS = { tokens: 'Tokens', 'json-rpc': 'Reading the chain', mana: 'Mana', transactions: 'Transactions', contracts: 'Smart contracts', security: 'Security', wallets: 'Wallets', apps: 'Apps' };
async function showFactsPack() {
  try {
    const facts = await getJson(`${DATA}koinos-facts.json`);
    if (facts?.standard !== 'koinos-ai-facts/1' || !Array.isArray(facts.lessons)) return;
    const counts = new Map();
    for (const l of facts.lessons) if (TOPIC_WORDS[l?.topic]) counts.set(l.topic, (counts.get(l.topic) ?? 0) + 1);
    $('facts-count').textContent = n(facts.lessons.length);
    $('facts-topics').replaceChildren(...[...counts].map(([topic, count]) => el('li', { text: `${TOPIC_WORDS[topic]}: ${n(count)}` })),
      el('li', { text: `${n(facts.tokens?.length ?? 0)} verified tokens` }), el('li', { text: `${n(facts.systemContracts?.length ?? 0)} system contracts` }));
  } catch {
    // The download links still work; the list just stays empty.
  }
}
showFactsPack();

ui.lookup.addEventListener('click', () => show(ui.address.value));
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') show(ui.address.value); });
$('demos').addEventListener('click', (event) => {
  const button = event.target.closest('[data-demo]');
  if (!button) return;
  ui.address.value = button.dataset.demo;
  show(button.dataset.demo);
});

// Fill the box from the link first, so a problem in the overview never leaves a shared link blank.
const asked = new URLSearchParams(location.search).get('address');
if (asked && asked.length <= 40) ui.address.value = asked;

try {
  const [index, uploadsText, known, tokenList, auditFile] = await Promise.all([
    getJson(`${DATA}contract-index.json`),
    fetch(`${DATA}uploads.jsonl`, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('could not read uploads.jsonl'); return r.text(); }),
    getJson('../known-contracts/mainnet.json').catch(() => null),
    getJson('../token-list/mainnet.json').catch(() => null),
    getJson('../known-contracts/code-audit.json').catch(() => null),
  ]);
  // The contract audit names code families and lists their functions; left out when missing or damaged.
  const audit = auditFile && auditFile.chainId === index.chainId && !validateAudit(auditFile).length ? auditFile : null;
  if (index?.standard !== 'koinos-contract-index/1' || !Array.isArray(index.contracts)) throw new Error('The chain memory file is damaged.');
  memory = {
    index, uploads: parseUploads(uploadsText), labels: knownLabels({ known, tokenList, audit }),
    families: auditFamilies(audit), audit: audit ? indexAudit(audit) : null,
  };
  try {
    overview();
  } catch (e) {
    loadError(e);
  }
  if (asked && asked.length <= 40) show(asked);
} catch (e) {
  loadFailed = true;
  loadError(e);
  if (asked && asked.length <= 40) {
    ui.result.replaceChildren(
      el('p', { class: 'bad', text: 'This address could not be looked up because the chain memory did not load.' }),
      el('p', {}, el('a', { href: `../contract-finder/?q=${encodeURIComponent(asked)}`, text: 'Try this address in Contract finder' })),
    );
  }
}
