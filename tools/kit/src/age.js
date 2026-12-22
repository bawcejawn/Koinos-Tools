// How old saved data is, in the same words on every page that shows a file this site published.
// Browser-safe, no dependencies. Pages show the text with textContent.

const HOUR = 3600_000;
export const OLD_MS = 48 * HOUR; // a daily-or-better list older than this is called old

/** "just now", "12 min ago", "5 hours ago", "16 days ago"; '' when there is no time. */
export function ageWords(time, now = Date.now()) {
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** True when saved data is older than `after` (or has no time at all): the page should say so before the data. */
export const isOld = (time, { now = Date.now(), after = OLD_MS } = {}) => !Number.isFinite(time) || now - time > after;
