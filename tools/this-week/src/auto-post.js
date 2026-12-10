// This week, posted for you (item 155, an upgrade of This week on Koinos): once a week a run by hand (never a GitHub Action) posts a short
// "This week on Koinos" to a Koinos Tools Telegram channel and Discord server, with a link back to the page.
//
// The text is built only from the site's own week.json, in plain words (no Markdown, no HTML), and names a contract
// only when its name is from our own checked lists: names read from the chain (anyone can call a contract "KOIN")
// are left out, and so are fund proposal titles. Discord gets allowed_mentions = none, so nothing can ping anyone.
//
// The channel keys are GitHub secrets Carl sets once (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DISCORD_WEBHOOK_URL):
// they go only to Telegram's and Discord's own addresses and are never printed. With no keys set, nothing is posted.

import { KOIN, isAddr, labelOf, summarizeWeek } from './this-week.js';

export const PAGE = 'https://bawcejawn.github.io/Koinos-Tools/this-week/';
export const MAX_TEXT = 1000;
const TELEGRAM = 'https://api.telegram.org/';
const DISCORD = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,200}$/;

const nice = (n) => Number(n).toLocaleString('en-US');
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
// Plain words only: no control characters, no @ (no pings), no Markdown or HTML marks.
const plain = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/[@<>*_`~|[\]#]/g, '').replace(/\s+/g, ' ').trim();

/** Who a contract is, for the post: our own checked name, else the short address. */
export function postName(data, id) {
  const c = data?.labels?.[id];
  if (id === KOIN) return 'KOIN';
  if (c && c.kind === 'known') return plain(labelOf(data, id)).slice(0, 40) || short(id);
  return short(id);
}

/** The post: a few plain lines about the last 7 days, with the link. Null when the file has no week yet. */
export function postText(data, { now = Date.now(), link = PAGE } = {}) {
  const w = summarizeWeek(data, now);
  if (!w || w.stale) return null;
  const lines = [`📅 This week on Koinos (${day(w.from)} to ${day(w.to)})`, `• ${nice(w.tx)} transactions from ${nice(w.wallets)} wallets`];
  const top = w.busiest.filter((b) => isAddr(b.id)).slice(0, 3).map((b) => `${postName(data, b.id)} (${nice(b.n)})`);
  if (top.length) lines.push(`• Busiest contracts: ${top.join(', ')}`);
  if (Array.isArray(w.fund)) lines.push(`• Koinos Fund: ${w.fund.length} proposal${w.fund.length === 1 ? '' : 's'} open`);
  if (w.system.length) lines.push(`• ${w.system.length} system change${w.system.length === 1 ? '' : 's'} on chain this week`);
  lines.push(`See the whole week: ${link}`);
  return lines.join('\n').slice(0, MAX_TEXT);
}

/**
 * Posts the text where keys are set. env: { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DISCORD_WEBHOOK_URL }.
 * Returns [{ where, ok, note }]; never puts a key in a note or an error.
 */
export async function sendPost(text, env, { fetchImpl = globalThis.fetch } = {}) {
  const out = [];
  const hide = (s) => {
    let t = String(s ?? '');
    for (const v of [env.TELEGRAM_BOT_TOKEN, env.DISCORD_WEBHOOK_URL]) if (v) t = t.split(v).join('[key]');
    return t.slice(0, 200);
  };
  const post = async (where, url, body) => {
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      out.push({ where, ok: res.ok, note: res.ok ? 'posted' : `refused (HTTP ${res.status})` });
    } catch (e) {
      out.push({ where, ok: false, note: `did not answer (${hide(e?.message)})` });
    }
  };
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  const chat = env.TELEGRAM_CHAT_ID ?? '';
  if (token || chat) {
    if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token) || !/^(-?\d{5,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(chat)) out.push({ where: 'Telegram', ok: false, note: 'the bot key or channel id is not in the usual form: nothing sent' });
    else await post('Telegram', `${TELEGRAM}bot${token}/sendMessage`, { chat_id: chat, text, disable_notification: false });
  } else out.push({ where: 'Telegram', ok: true, note: 'not set up (no keys): skipped' });
  const hook = env.DISCORD_WEBHOOK_URL ?? '';
  if (hook) {
    if (!DISCORD.test(hook)) out.push({ where: 'Discord', ok: false, note: 'the webhook address is not a Discord webhook: nothing sent' });
    else await post('Discord', hook, { content: text, allowed_mentions: { parse: [] } });
  } else out.push({ where: 'Discord', ok: true, note: 'not set up (no webhook): skipped' });
  return out;
}
