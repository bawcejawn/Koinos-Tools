// The big first line of an explanation: what the transaction does, in a few words with no long addresses
// ("Lets someone we do not know take ALL your KOIN"). It only shortens a sentence the explainer already wrote, and
// only when that sentence can be trusted as it stands; in every other case it returns null and the page shows the
// explainer's own verdict big. The verdict, every warning and the full addresses always stay on the page too.

const ADDRESS = '[1-9A-HJ-NP-Za-km-z]{25,35}';
const TOKEN = '[A-Za-z][A-Za-z0-9]{0,11}';
const ONE_ADDRESS = new RegExp(`^${ADDRESS}$`);
const NAMED = new RegExp(`^(.{1,40}) \\(${ADDRESS}\\)$`);
const APPROVE = new RegExp(`^Allow (.+) to spend (an unlimited amount of|[\\d.,]+) (${TOKEN}) from (${ADDRESS}), without asking again\\.$`);
const CANCEL = new RegExp(`^Cancel the allowance ${ADDRESS} had on ${ADDRESS}'s ${TOKEN} \\(set it to 0\\)\\.$`);
const SEND = new RegExp(`^Send ([\\d.,]+) (${TOKEN}) from (${ADDRESS}) to (.+)\\.$`);
// A warning about the token itself (a copy, not verified, not read) or about how we read the call: then its name and
// amount are not repeated in big letters.
const NOT_SURE = /^(This token|This contract|Read with|This one operation)/;
const RANK = ['danger', 'warning', 'info', 'ok'];

const nameOf = (who, stranger) => (ONE_ADDRESS.test(who) ? stranger : NAMED.exec(who)?.[1] ?? null);

/** What one operation does, in a few words, or null. payer: the account that signs. sent: it already happened. */
export function effectOf(op, { payer = null, sent = false } = {}) {
  if (!op || (op.warnings ?? []).some((w) => NOT_SURE.test(w.text))) return null;
  const text = String(op.text ?? '');
  if (CANCEL.test(text)) return sent ? 'It took back a spending right' : 'It takes back a spending right';
  if (op.kind === 'upload') return text.startsWith('Puts program code on your own account') ? (sent ? 'It put program code in charge of this account' : 'It puts program code in charge of your account') : null;
  const a = APPROVE.exec(text);
  if (a) {
    const who = nameOf(a[1], 'someone we do not know');
    if (!who) return null;
    const mine = a[4] === payer && !sent ? 'your' : 'this wallet\'s';
    const what = a[2].startsWith('an unlimited') ? `ALL ${mine} ${a[3]}` : `up to ${a[2]} of ${mine} ${a[3]}`;
    return `It ${sent ? 'let' : 'lets'} ${who} take ${what}`;
  }
  const s = SEND.exec(text);
  if (s) {
    const who = nameOf(s[4], 'the address below');
    return who ? `It ${sent ? 'sent' : 'sends'} ${s[1]} ${s[2]} to ${who}` : null;
  }
  return null;
}

/** The big line for a whole report (explainTransaction), or null when the verdict should be the big line. */
export function headline(report, { sent = false } = {}) {
  const ops = report?.operations ?? [];
  const findings = report?.findings ?? [];
  if (!ops.length || findings.some((f) => f.where === 'result')) return null; // it failed: nothing it says happened
  // A list did not load, so a copied token could look like the real one: no names or amounts in big letters.
  if (findings.some((f) => f.where === 'lists' && f.level !== 'info')) return null;
  const worst = (op) => Math.min(RANK.length, ...(op.warnings ?? []).map((w) => RANK.indexOf(w.level)));
  const at = ops.reduce((best, op, i) => (worst(op) < worst(ops[best]) ? i : best), 0);
  // A red warning about anything else (the header, the accounts, another operation) must not hide behind this line.
  if (findings.some((f) => f.level === 'danger' && f.where !== `operation ${at + 1}`)) return null;
  const payer = report.header?.find((h) => h.label === 'Paid by (Mana)')?.value ?? null;
  const effect = effectOf(ops[at], { payer, sent });
  if (!effect) return null;
  const level = report.verdict?.level;
  const line = ops.length === 1 ? `${effect}.` : `It ${sent ? 'did' : 'does'} ${ops.length} things. One of them: ${effect[0].toLowerCase()}${effect.slice(1)}.`;
  return `${level === 'danger' ? (sent ? '🛑 ' : '🛑 Do not sign. ') : level === 'warning' ? '⚠️ ' : ''}${line}`;
}
