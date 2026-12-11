// Wallet history: day headings (upgrade pass, 2026-12-11). "Today", "Yesterday", or the date, in the person's
// own time zone. No dependencies; runs in Node.js and the browser.

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** The heading for a time (ms): 'Today', 'Yesterday', a date like 'Mon, Dec 8, 2026', or null when unknown. */
export function dayLabel(time, now = new Date(), locale = undefined) {
  if (!time) return null;
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return null;
  if (dayKey(d) === dayKey(now)) return 'Today';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return 'Yesterday';
  return d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
