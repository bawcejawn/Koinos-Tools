// Chain memory page. Reads only this site's own files (summary.json, contracts.json,
// families.json). Everything from them is shown as text (textContent), never as HTML: token names
// and symbols are anyone's text.

const $ = (id) => document.getElementById(id);
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/i;
const MAX_ROWS = 200;
const TIER = { verified: 'verified token', 'known-code': 'known code', unreviewed: 'unreviewed', lookalike: 'LOOK-ALIKE, not the real token' };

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

function copyButton(text) {
  return el('button', { type: 'button', class: 'secondary copy-small', 'data-copy-text': text, text: 'Copy' });
}

async function copyClicked(event) {
  const button = event.target.closest('[data-copy-text]');
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset.copyText);
    button.textContent = 'Copied ✓';
  } catch {
    button.textContent = 'Select and press Ctrl+C';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 2000);
}

async function getJson(name) {
  const res = await fetch(name, { cache: 'no-cache' });
  if (!res.ok) throw Object.assign(new Error(`${name}: HTTP ${res.status}`), { status: res.status });
  return res.json();
}

const short = (hash) => `${hash.slice(0, 10)}…`;

function contractRow(c) {
  const what = el('td');
  what.append(el('strong', { text: c.token ? `${c.token.symbol}` : (c.label ?? 'Contract') }));
  if (c.token && c.token.name && c.token.name !== c.token.symbol) what.append(` ${c.token.name}`);
  if (!c.token && c.label) what.append(el('div', { class: 'hint', text: 'not a token' }));
  if (c.tokenList) what.append(el('div', { class: c.tokenList.tier === 'lookalike' ? 'bad' : c.tokenList.tier === 'verified' ? 'ok' : 'hint', text: `Token list: ${TIER[c.tokenList.tier] ?? c.tokenList.tier}` }));
  else if (c.token) what.append(el('div', { class: 'hint', text: 'Not in the token list yet' }));

  const address = el('td', {}, el('code', { text: c.address }), ' ', copyButton(c.address), ' ',
    el('a', { href: EXPLORER(c.address), target: '_blank', rel: 'noopener noreferrer', text: 'KoinosScan' }));

  const code = el('td');
  if (!c.codeSha256) code.append('no code now');
  else {
    code.append(el('code', { text: short(c.codeSha256), title: c.codeSha256 }));
    if (c.codeFamily?.name) code.append(el('div', { text: c.codeFamily.name }));
    if (c.codeFamily?.size > 1) code.append(el('div', { class: 'hint', text: `same code as ${c.codeFamily.size - 1} other contract${c.codeFamily.size > 2 ? 's' : ''}` }));
    if (c.codeFamily?.sourceVerified) code.append(el('div', { class: 'ok', text: 'Source verified' }));
  }

  const uploads = el('td', { text: `${c.uploads} (first in block ${c.firstUpload.height.toLocaleString('en-US')})` });
  if (c.upgraded) uploads.append(el('div', { class: 'warn', text: 'Code changed' }));
  if (c.overrides?.includes('upload_contract')) uploads.append(el('div', { class: 'warn', text: 'Approves its own upgrades' }));
  return el('tr', {}, what, address, code, uploads);
}

// Finds contracts for what a person typed.
export function find(contracts, query) {
  const q = query.trim();
  if (!q) return [];
  if (q.toLowerCase() === 'changed') return contracts.filter((c) => c.upgraded);
  if (ADDRESS.test(q)) return contracts.filter((c) => c.address === q);
  if (FINGERPRINT.test(q)) return contracts.filter((c) => c.codeSha256 === q.toLowerCase());
  const lower = q.toLowerCase();
  const bySymbol = contracts.filter((c) => c.token?.symbol.toLowerCase() === lower);
  const byName = contracts.filter((c) => !bySymbol.includes(c) && [c.token?.name, c.label, c.codeFamily?.name]
    .some((s) => typeof s === 'string' && s.toLowerCase().includes(lower)));
  // Listed tokens first, look-alikes last.
  const rank = (c) => ({ verified: 0, 'known-code': 1, unreviewed: 2, lookalike: 4 })[c.tokenList?.tier] ?? 3;
  return [...bySymbol.sort((a, b) => rank(a) - rank(b)), ...byName.sort((a, b) => rank(a) - rank(b))];
}

let contractsPromise = null;
const loadContracts = () => { contractsPromise ??= getJson('contracts.json').then((d) => d.contracts); return contractsPromise; };

async function runSearch(query) {
  const body = $('results');
  body.replaceChildren(el('tr', {}, el('td', { colspan: '4', text: 'Searching…' })));
  try {
    const hits = find(await loadContracts(), query);
    $('found').textContent = hits.length > MAX_ROWS ? `${hits.length} found; showing the first ${MAX_ROWS}.` : `${hits.length} found.`;
    body.replaceChildren(...(hits.length ? hits.slice(0, MAX_ROWS).map(contractRow) : [el('tr', {}, el('td', { colspan: '4', text: 'Nothing found.' }))]));
  } catch (e) {
    body.replaceChildren(el('tr', {}, el('td', { colspan: '4', text: `Could not load the data: ${e.message}` })));
  }
}

function showSummary(s) {
  const n = (x) => Number(x).toLocaleString('en-US');
  const rows = [
    ['Contracts ever uploaded', s.counts.contracts],
    ['Of those, tokens', s.counts.tokens],
    ['Tokens not in the token list yet', s.counts.tokensNotInTokenList],
    ['Different codes', s.counts.codeFamilies],
    ['Contracts that share their code with others', s.counts.contractsInSharedFamilies],
    ['Contracts uploaded more than once', s.counts.uploadedMoreThanOnce],
    ['Contracts whose code changed', s.counts.codeChanged],
    ['Contracts that approve their own upgrades', s.counts.approveOwnUpgrades],
    ['Contracts with verified source', s.counts.sourceVerified],
  ];
  $('counts').replaceChildren(...rows.map(([k, v]) => el('tr', {}, el('td', { text: k }), el('td', {}, el('strong', { text: n(v) })))));
  $('families').replaceChildren(...s.largestFamilies.map((f) => el('tr', {},
    el('td', {}, f.name ? el('strong', { text: f.name }) : 'Not named yet', f.sourceVerified ? el('div', { class: 'ok', text: 'Source verified' }) : null),
    el('td', { text: n(f.size) }),
    el('td', { text: n(f.tokens) }),
    el('td', {}, el('code', { text: short(f.codeSha256), title: f.codeSha256 }), ' ', copyButton(f.codeSha256)))));
  $('updated').textContent = `Scanned up to block ${n(s.scannedTo)}${s.scanGeneratedAt ? ` (${s.scanGeneratedAt.slice(0, 10)})` : ''}.`;
}

async function start() {
  if (typeof document === 'undefined') return; // loaded by a test in Node
  document.addEventListener('click', copyClicked);
  $('search').addEventListener('click', () => runSearch($('query').value));
  $('query').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch($('query').value); });
  $('demos').addEventListener('click', (e) => {
    const demo = e.target.closest('[data-demo]');
    if (!demo) return;
    $('query').value = demo.dataset.demo;
    runSearch(demo.dataset.demo);
  });
  try {
    showSummary(await getJson('summary.json'));
  } catch (e) {
    const waiting = e.status === 404;
    $('status').textContent = waiting
      ? 'The first full scan of the chain is running on a Koinos node now. This page fills in when it is done.'
      : `Could not load the data: ${e.message}`;
    $('status').className = 'result warn';
    $('counts').replaceChildren(el('tr', {}, el('td', { text: waiting ? 'Waiting for the first scan.' : 'Not available.' })));
  }
}

start();
