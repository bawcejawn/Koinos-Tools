// Report a scam: the page. It reads only this site's own reports.json, never the chain, and never sends anything:
// "Open the report form" opens a new GitHub issue in a new tab, filled in, for the person to send themselves.
// Everything from the file or the person is shown as text (textContent), never as HTML.

import { REASON_WORDS, cleanTarget, findReport, indexReports, reportUrl, validateReports, warningText } from '../lib/tools/report-scam/src/report-scam.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const ui = {
  q: $('q'), status: $('status'), list: $('reports'), updated: $('updated'),
  kind: $('kind'), target: $('target'), reason: $('reason'), open: $('open'), copyWarning: $('copy-warning'), reportStatus: $('report-status'),
};
const KIND_WORDS = { token: 'Token', contract: 'Contract', wallet: 'Wallet', site: 'Website' };
const ISSUES = 'https://github.com/bawcejawn/Koinos-Tools/issues/';
let reports = null;
let index = new Map(); // indexReports(reports)
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

function el(tag, { text, cls, ...attrs } = {}, ...children) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function say(box, text, kind = '') {
  box.textContent = text;
  box.className = kind ? `result ${kind}` : 'result';
}

function row(r) {
  return el('li', { cls: 'scam-row' },
    el('span', { cls: 'scam-kind', text: KIND_WORDS[r.kind] ?? r.kind }),
    el('code', { cls: 'scam-target', text: r.target }),
    el('span', { cls: 'scam-why', text: `Reported as ${REASON_WORDS[r.reason] ?? 'a scam'}${r.reported ? `, ${r.reported}` : ''}.` }),
    el('a', { href: `${ISSUES}${r.issue}`, target: '_blank', rel: 'noopener noreferrer', text: `Report #${r.issue}` }));
}

function show() {
  if (!reports) return;
  if (ui.q.value.length <= 80) keepInAddress({ q: ui.q.value });
  const typed = ui.q.value.trim();
  const hit = typed ? findReport(index, typed) : null;
  const all = reports.reports;
  const found = typed ? all.filter((r) => r === hit || r.target.toLowerCase().includes(typed.toLowerCase())) : all;
  ui.list.replaceChildren(...found.slice(0, 200).map(row));
  if (!typed) {
    say(ui.status, all.length ? `${all.length} checked report${all.length === 1 ? '' : 's'}.` : 'No checked reports yet. Be the first to warn everyone.', '');
  } else if (hit) {
    say(ui.status, `Reported as a scam${hit.kind === 'site' && cleanTarget('site', typed) !== hit.target ? ` (it is part of ${hit.target})` : ''}. Do not send to it, approve it or open it.`, 'bad');
  } else if (found.length) {
    say(ui.status, `${found.length === 1 ? 'A checked report looks' : `${found.length} checked reports look`} like what you typed. Compare every letter, or paste the whole address or link.`, 'warn');
  } else {
    say(ui.status, 'Not reported here. That does not make it safe: check it with the tools below, and report it if it took coins.', 'warn');
    ui.target.value = typed.slice(0, 300);
    fitKind();
  }
}

// The kind that fits what is in the box: an address is never a website, and a web address is always one. A kind
// the person picked for an address (token, contract, wallet) is kept.
function fitKind() {
  const text = ui.target.value.trim();
  if (ADDRESS.test(text)) {
    if (ui.kind.value === 'site') ui.kind.value = 'token';
  } else if (/^https?:\/\/|^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(text)) ui.kind.value = 'site';
  checkLinks(text);
}

// "Check it first" opens each tool with what was typed already filled in.
function checkLinks(text) {
  const address = ADDRESS.test(text) ? text : '';
  const value = { address, link: address ? '' : text };
  for (const a of document.querySelectorAll('a[data-check]')) {
    const v = value[a.dataset.param];
    a.href = `../${a.dataset.check}/${v ? `?${a.dataset.param}=${encodeURIComponent(v)}` : ''}`;
  }
}

async function load() {
  say(ui.status, 'Loading the checked reports…');
  try {
    const res = await fetch('reports.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    const file = await res.json();
    if (validateReports(file).length) throw new Error('damaged');
    reports = file;
    index = indexReports(file);
    ui.updated.textContent = file.updated ? `List updated ${file.updated}.` : '';
    show();
  } catch {
    say(ui.status, 'The list of reports did not load. Reload the page in a minute.', 'bad');
  }
}

// What the form holds, or null after saying what is missing.
function readForm() {
  const kind = ui.kind.value;
  const target = cleanTarget(kind, ui.target.value);
  if (target) return { kind, target, reason: ui.reason.value };
  say(ui.reportStatus, kind === 'site' ? 'Paste the website\'s address, like scam-site.com.' : 'Paste the Koinos address (it starts with 1).', 'bad');
  return null;
}

// For people without a GitHub account: a warning to paste where the scam is going round. Nothing is sent.
async function copyWarning() {
  const report = readForm();
  if (!report) return;
  const text = warningText(report);
  try {
    await navigator.clipboard.writeText(text);
    say(ui.reportStatus, 'Copied. Paste it in the group or chat where you saw the scam. It does not reach our list.', 'good');
  } catch {
    say(ui.reportStatus, `Your browser did not allow copying. Select this and copy it: ${text}`, 'warn');
  }
}

function openForm() {
  const report = readForm();
  if (!report) return;
  const { kind, target, reason } = report;
  if (reports?.reports.some((r) => r.target === target)) {
    return say(ui.reportStatus, 'This one is already reported and checked. Thank you!', 'good');
  }
  // With noopener, window.open always returns null: GitHub never gets a handle on this page.
  window.open(reportUrl({ kind, target, reason }), '_blank', 'noopener,noreferrer');
  say(ui.reportStatus, 'GitHub opened in a new tab. Add what happened, then press Create issue.', 'good');
}

const params = new URLSearchParams(location.search);
if (params.get('q')) ui.q.value = params.get('q').slice(0, 300);
ui.q.addEventListener('input', show);
ui.target.addEventListener('input', fitKind);
ui.open.addEventListener('click', openForm);
ui.copyWarning.addEventListener('click', copyWarning);
load();
