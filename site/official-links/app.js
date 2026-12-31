// Official links: the page. It reads only this site's own files (links.json and the scam reports) and never opens the link a
// person pastes. Everything from the file or the person is shown as text (textContent), never as HTML.

import { checkLink, owns, projectOfContract, validateDirectory, parseSite } from '../lib/tools/official-links/src/official-links.js';
import { reportLine } from '../lib/tools/report-scam/src/report-scam.js';
import { showMessage } from './message.js';
import { REPORTS_MISSING, reports } from './reports.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const ui = { link: $('link'), check: $('check'), status: $('status'), verdict: $('verdict'), filter: $('filter'), projects: $('projects') };
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const KIND_WORDS = { chain: 'Koinos', wallet: 'Wallet', trade: 'Trade', games: 'Games', bridge: 'Bridge', staking: 'Staking', nft: 'NFTs', explorer: 'Explorer', tools: 'Tools', token: 'Token' };
const LEVEL = { official: ['Real site', 'pill-ok', 'good'], danger: ['Fake', 'pill-danger', 'bad'], reported: ['Reported scam', 'pill-danger', 'bad'], warning: ['Be careful', 'pill-warning', 'warn'], unknown: ['Not on our list', '', 'info'] };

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
const outLink = (href, text) => el('a', { href, text, target: '_blank', rel: 'noopener noreferrer' });

// A project with a warning (hacked, paused): its address is there to compare with, not to press.
const siteOf = (p, s) => (p.warning ? el('span', { text: `${parseSite(s).host}${parseSite(s).path}` }) : outLink(s, `${parseSite(s).host}${parseSite(s).path}`));

let directory = null;

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

function showVerdict(level, text, project = null) {
  const [label, pill, mood] = LEVEL[level] ?? LEVEL.unknown;
  ui.verdict.className = `link-verdict ${mood}`;
  // replaceChildren() writes a null as the text "null" (seen live 2026-12-16), so leave it out.
  ui.verdict.replaceChildren(...[
    el('p', {}, el('span', { class: `pill ${pill}`, text: label }), ' ', el('strong', { text })),
    project ? el('p', { class: 'hint' }, el('span', { text: `${owns(project.name)} real sites: ` }), ...project.sites.flatMap((s, i) => [i ? ', ' : '', siteOf(project, s)])) : null,
  ].filter(Boolean));
  ui.verdict.hidden = false;
}

function check() {
  const text = ui.link.value.trim();
  ui.verdict.hidden = true;
  if (!directory) return say('The list did not load. Reload the page.', 'bad');
  if (!text) return say('Paste a link or a message first, or press an example.', 'bad');
  say(reports ? '' : REPORTS_MISSING, reports ? '' : 'warn');
  // One box: anything with a space or a new line in it is a message, the rest is one link or address.
  if (/\s/.test(text)) {
    try {
      showMessage(ui.verdict, text, directory, reports);
    } catch (e) {
      say(e.message, 'bad');
    }
    return undefined;
  }
  if (ADDRESS.test(text)) {
    const report = reports?.get(text);
    if (report) return showVerdict('reported', `${reportLine(report)} Do not send to it or approve it.`);
    const found = projectOfContract(text, directory);
    return found
      ? showVerdict(found.project.warning ? 'warning' : 'official', `This is ${found.contract.name}, a contract of ${found.project.name}.${found.project.warning ? ` About ${found.project.name}: ${found.project.warning}` : ''}`, found.project)
      : showVerdict('unknown', 'This contract is not on our list. Check it with the contract safety check before you use it.');
  }
  const r = checkLink(text, directory, reports);
  showVerdict(r.report ? 'reported' : r.level, r.text, r.project ?? null);
}

function renderProjects() {
  keepInAddress({ find: ui.filter.value });
  const q = ui.filter.value.trim().toLowerCase();
  const list = directory.projects.filter((p) => !q || [p.name, p.about, ...p.sites, ...p.contracts.map((c) => `${c.name} ${c.address}`)].join(' ').toLowerCase().includes(q));
  ui.projects.replaceChildren(...list.map((p) => el('article', { class: 'project-card' },
    el('p', { class: 'project-kind', text: KIND_WORDS[p.kind] ?? p.kind }),
    el('h3', { text: p.name }),
    el('p', { class: 'hint', text: p.about }),
    p.warning ? el('p', { class: 'result warn project-warning', text: `Careful: ${p.warning}` }) : null,
    el('ul', { class: 'project-sites' }, ...p.sites.map((s) => el('li', {}, siteOf(p, s)))),
    p.contracts.length ? el('details', {}, el('summary', { text: `${p.contracts.length} contract${p.contracts.length === 1 ? '' : 's'}` }),
      el('ul', {}, ...p.contracts.map((c) => el('li', {}, el('span', { text: `${c.name}: ` }), el('a', { class: 'addr', href: `../contract-safety/?address=${encodeURIComponent(c.address)}`, text: c.address }))))) : null)));
  if (!list.length) ui.projects.replaceChildren(el('p', { class: 'hint', text: 'No project matches. Anything not on the list is unknown, not necessarily fake.' }));
}

ui.check.addEventListener('click', check);
// Enter checks a single link; in a message it starts a new line, as in any big box.
ui.link.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || /\s/.test(ui.link.value.trim())) return;
  e.preventDefault();
  check();
});
$('demos').addEventListener('click', (event) => {
  const b = event.target.closest('[data-demo]');
  if (!b) return;
  ui.link.value = b.dataset.demo;
  check();
});
ui.filter.addEventListener('input', () => directory && renderProjects());

try {
  const res = await fetch('links.json', { cache: 'no-cache' });
  const file = res.ok ? await res.json() : null;
  if (!file || validateDirectory(file).length) throw new Error('damaged');
  directory = file;
  ui.filter.value = (new URLSearchParams(location.search).get('find') ?? '').slice(0, 80);
  renderProjects();
  const asked = new URLSearchParams(location.search).get('link');
  if (asked) {
    ui.link.value = asked.slice(0, 300);
    check();
  }
} catch {
  say('The list of official links did not load. Reload the page.', 'bad');
}
