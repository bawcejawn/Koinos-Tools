// Savings goals for the portfolio page. Pure: no storage, no network, no keys.
// The page keeps one goal in the browser (a name and a number). Nothing here is sent anywhere.

export const GOAL_STORAGE_KEY = 'koinos-tools.portfolio-goal';
export const GOAL_NAME_LIMIT = 40;

const SECRET = /seed|phrase|password|mnemonic|private|secret|\bwif\b/i;

function cleanName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Name the goal, like “Reach 500 KOIN”.');
  if (name.length > GOAL_NAME_LIMIT) throw new Error(`Keep the name under ${GOAL_NAME_LIMIT} characters.`);
  if (SECRET.test(name)) throw new Error('Do not put backup words or a password in the goal name. It stays on this computer, but it is still a bad place for them.');
  if (/[<>]/.test(name)) throw new Error('Leave < and > out of the name.');
  return name;
}

/** { name, target, unit: 'koin' | 'usd' }. Throws in plain words. */
export function parseGoal(input) {
  const src = input && typeof input === 'object' ? input : {};
  const unit = src.unit === 'usd' ? 'usd' : src.unit === 'koin' || src.unit === undefined ? 'koin' : null;
  if (!unit) throw new Error('Count the goal in KOIN or in US dollars.');
  const raw = String(src.target ?? '').trim().replace(/[$,]/g, '');
  const target = Number(raw);
  if (!Number.isFinite(target) || target <= 0 || target > 1e12) throw new Error('Type a target greater than 0.');
  return { name: cleanName(src.name), target, unit };
}

/** Progress from a saved goal and an amount already held. `held` may be missing. */
export function goalProgress(goal, held) {
  const target = goal.target;
  const current = Number(held);
  const safe = Number.isFinite(current) && current > 0 ? current : 0;
  const ratio = target > 0 ? safe / target : 0;
  const percent = Math.round(Math.max(0, Math.min(1, ratio)) * 1000) / 10;
  const left = Math.max(0, target - safe);
  const reached = safe >= target;
  return {
    percent,
    current: safe,
    left,
    reached,
    cheer: reached ? 'You reached this goal. Nice work.' : '',
  };
}

export function formatGoalAmount(amount, unit) {
  const n = Number(amount);
  const safe = Number.isFinite(n) ? n : 0;
  const text = safe.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return unit === 'usd' ? `$${text}` : `${text} KOIN`;
}
