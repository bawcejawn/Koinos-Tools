// What this site's other lists say about a contract: checked scam reports, code shared with a reported scam, and
// names copied from a verified token. The five answers come from its code; these come from who it is, so the page
// never looks calm about an address another page here warns about. Pure: no network. Everything is plain text.

import { checkToken } from '../../token-list/src/token-list.js';
import { templateOf } from '../../contract-diff/src/templates.js';
import { reportLine, sameCodeLine, sameCodeReport } from '../../report-scam/src/report-scam.js';

/**
 * result: checkContract's answer. knowledge: the wallet scanner's buildKnowledge(...), or null. symbol: the token's
 * symbol, when it is a token. Returns [{ level: 'danger' | 'info', text }], worst first.
 */
export function listAlerts(result, knowledge, { symbol } = {}) {
  const out = [];
  if (!knowledge) return out;
  const { address } = result;
  const report = knowledge.reports?.get(address);
  if (report) out.push({ level: 'danger', text: `${reportLine(report)} Do not approve it or send it anything.` });
  const same = report ? null : sameCodeReport(knowledge.scamCodes, knowledge.audit?.bySha.get(result.codeSha256), address);
  if (same) out.push({ level: 'danger', text: sameCodeLine(same) });
  const check = knowledge.tokenList && result.kind === 'contract' ? checkToken(knowledge.tokenList, { address, symbol }) : null;
  if (check?.status === 'known-lookalike' || check?.status === 'lookalike') {
    out.push({ level: 'danger', text: check.real
      ? `This is not the real ${check.real.symbol}: it copies the name. The real ${check.real.symbol} is at ${check.real.address}.`
      : 'This is a known copy of a real token.' });
  }
  if (check?.near) out.push({ level: 'warning', text: `Its symbol is almost ${check.near.symbol}, but it is a different token. The real ${check.near.symbol} is at ${check.near.address}.` });
  const template = templateOf(result.codeSha256);
  if (template && !result.system) out.push({ level: 'info', text: `It runs the ${template.name}. ${template.options.join(' ')}` });
  return out;
}

/** How the top line should look: 'bad', 'warn', 'good' or 'info'. Code one key can swap overnight is never green. */
export function moodOf(result, alerts = []) {
  if (alerts.some((a) => a.level === 'danger') || result.level === 'watch') return 'bad';
  if (result.kind === 'wallet') return 'info';
  if (result.level === 'unknown') return 'warn';
  return result.questions.some((q) => q.id === 'change' && q.answer === 'key') ? 'warn' : 'good';
}
