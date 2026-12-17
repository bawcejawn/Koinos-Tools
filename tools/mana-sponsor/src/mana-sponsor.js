// Mana sponsor (Mana Station) page helpers: plain-words lines for the station card and for the "Check before you
// sign" box. Pure functions (no DOM, no network), tested in Node and used by site/mana-sponsor/app.js.

import { formatAmount } from '../../token-launch/src/settings.js';
import { DAY_MS, limitToday, manaText, planPrice, priceFor, senderStatus } from './sponsor.js';

const when = (ms) => `${new Date(Number(ms)).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
const mana = (v) => `${manaText(v)} Mana`;
const money = (v, t) => `${formatAmount(v, t?.decimals ?? 8)} ${t?.symbol ?? ''}`.trim();

/** The station in a few lines. info: normalizeInfo(); rc: its Mana now (base units). */
export function stationLines(info, rc, nowMs = Date.now()) {
  const r = info.rules;
  const today = BigInt(Math.floor(nowMs / DAY_MS));
  const freeUsed = info.freeDay === today ? info.freeUsed : 0n;
  const giftUsed = info.freeDay === today ? info.giftUsed : 0n;
  return [
    info.paused ? '⏸ Paused: it pays for nothing and sells nothing right now.' : '✅ Open.',
    `Owner: ${info.owner}`,
    `Mana now: ${mana(rc)} (it always keeps ${mana(r.keepMana)}).`,
    `Free wallets today: ${mana(freeUsed)} of ${mana(r.freeDayCap)}. Gifts today: ${mana(giftUsed)} of ${mana(r.giftDayCap)}.`,
    `Plans sold: ${mana(info.sold)} a day of ${mana(r.sellCap)}${r.minPlanMana > 0n ? ` (smallest plan ${mana(r.minPlanMana)} a day)` : ''}.`,
    `Big-upload tickets open: ${mana(info.bigOpen)} of ${mana(r.bigCap)}.`,
    `Most per transaction: ${mana(r.maxRc)}.`,
    `Payments go to: ${r.treasury || `the owner (${info.owner})`}.`,
  ];
}

/**
 * The station as meters for the page (Carl, 2026-12-17: "improve the total UI and visuals"): what is used today
 * out of each daily cap. Each: { icon, label, used, cap, text, permille } (permille 0..1000 for a <progress>).
 */
export function stationGauges(info, nowMs = Date.now()) {
  const r = info.rules;
  const today = BigInt(Math.floor(nowMs / DAY_MS));
  const freeUsed = info.freeDay === today ? info.freeUsed : 0n;
  const giftUsed = info.freeDay === today ? info.giftUsed : 0n;
  return [
    gauge('🆓', 'Free wallets today', freeUsed, r.freeDayCap),
    gauge('🎁', 'Gifts today', giftUsed, r.giftDayCap),
    gauge('🏷️', 'Plans sold (a day)', info.sold, r.sellCap),
    gauge('📦', 'Big-upload tickets', info.bigOpen, r.bigCap),
  ];
}

/** The connected wallet's day as one meter, or null when the wallet is not on the station. */
export function walletGauge(plan, nowMs = Date.now()) {
  if (senderStatus(plan, nowMs) === 'none') return null;
  return gauge('⚡', 'Your Mana today', usedOfLimit(plan, nowMs), limitToday(plan, nowMs));
}

function gauge(icon, label, used, cap) {
  const u = used < 0n ? 0n : used;
  const permille = cap > 0n ? Number(u >= cap ? 1000n : (u * 1000n) / cap) : 0;
  return { icon, label, used: u, cap, permille, text: cap > 0n ? `${mana(u)} of ${mana(cap)}` : 'off' };
}

/** One price row in words. token: { symbol, decimals } or null. */
export function priceLine(p, token) {
  const parts = [];
  for (const [days, label] of [[1, '1 day'], [7, '7 days'], [30, '30 days']]) {
    const v = planPrice(p, 1_000n * 100_000_000n, days);
    if (v !== null) parts.push(`${label} ${money(v, token)}`);
  }
  const plans = parts.length ? `1,000 Mana a day: ${parts.join(', ')}` : 'no plans';
  const big = p.bigPer1000 > 0n ? `; big upload ${money(p.bigPer1000, token)} per 1,000 Mana (at least ${mana(p.bigMinMana)})` : '';
  const max = p.maxPerPurchase > 0n ? `; at most ${money(p.maxPerPurchase, token)} a purchase` : '';
  return `${p.active ? '' : '(not on sale) '}${token?.symbol || p.token}: ${plans}${big}${max}.`;
}

/** Mana used today out of today's limit, counted the way the station does: own Mana and gift apart. */
export function usedOfLimit(plan, nowMs = Date.now()) {
  const base = plan.until === 0 || nowMs < plan.until ? plan.manaPerDay : 0n;
  const gift = plan.giftUntil > nowMs ? plan.giftPerDay : 0n;
  const used = plan.usedToday ?? 0n;
  const giftUsed = (plan.giftUsedToday ?? 0n) < used ? (plan.giftUsedToday ?? 0n) : used;
  const baseUsed = used - giftUsed;
  return (giftUsed < gift ? giftUsed : gift) + (baseUsed < base ? baseUsed : base);
}

/** What the station gives one wallet, in lines. plan: normalizePlan(); ticket: normalizeTicket(). */
export function walletLines(plan, ticket, nowMs = Date.now()) {
  const lines = [];
  const status = senderStatus(plan, nowMs);
  if (status === 'none') lines.push('This wallet is not on the station.');
  else {
    const limit = limitToday(plan, nowMs);
    lines.push(`Today: ${mana(usedOfLimit(plan, nowMs))} used of ${mana(limit)}${plan.label ? ` (${plan.label})` : ''}.`);
    if (plan.paid) lines.push(plan.until > nowMs ? `Plan: ${mana(plan.manaPerDay)} a day until ${when(plan.until)}.` : `Plan: ended ${when(plan.until)}.`);
    else if (plan.manaPerDay > 0n) lines.push(`Free: ${mana(plan.manaPerDay)} a day${plan.until ? ` until ${when(plan.until)}` : ''}, from the owner.`);
    if (plan.giftUntil > nowMs) lines.push(`Gift: ${mana(plan.giftPerDay)} more a day until ${when(plan.giftUntil)}.`);
    if (plan.contracts.length) lines.push(`Only for: ${plan.contracts.join(', ')}.`);
    if (!plan.allowTransfers) lines.push('Token transfers, approvals and burns are not paid for.');
    lines.push(`All time: ${mana(plan.usedTotal)} in ${plan.txCount} transaction(s).`);
  }
  if (ticket?.payee && ticket.until > nowMs) lines.push(`Big-upload ticket: ${mana(ticket.remaining)} left until ${when(ticket.until)}.`);
  return lines;
}

/** "Check before you sign" lines for buying a plan. */
export function planReview({ station, wallet, manaPerDay, days, price, until, token }) {
  return [
    `Station: ${station}`,
    `For your wallet: ${wallet} (you pay and agree with one signature)`,
    `Mana a day: ${mana(manaPerDay)}, for ${days} day(s), until ${when(until)}`,
    `You pay: ${money(price, token)}, straight to the station's owner. No refunds.`,
    `Two steps in one transaction: allow the station to take exactly ${money(price, token)}, then buy.`,
  ];
}

export function bigReview({ station, wallet, manaAmount, price, until, token }) {
  return [
    `Station: ${station}`,
    `Ticket for your wallet: ${wallet}`,
    `Mana: ${mana(manaAmount)}, for uploading or calling your wallet's own contract, until ${when(until)}`,
    `You pay: ${money(price, token)}, straight to the station's owner. No refunds; unused Mana ends with the ticket.`,
    `Two steps in one transaction: allow the station to take exactly ${money(price, token)}, then buy.`,
  ];
}

/**
 * What a gift does, worked out the way the station does it: the same Mana a day adds days after a running gift ends;
 * another amount starts a new gift from now (the days left on the old one are dropped). `plan` = readSender's answer.
 * Returns { until, extends, replaces: { perDay, until } | null }.
 */
export function giftEffect(plan, manaPerDay, days, nowMs = Date.now()) {
  const running = Boolean(plan?.sender) && plan.giftUntil > nowMs && plan.giftPerDay > 0n;
  const extendsOld = running && plan.giftPerDay === BigInt(manaPerDay);
  const start = extendsOld ? plan.giftUntil : nowMs;
  return {
    until: start + Number(days) * 86400000,
    extends: extendsOld,
    replaces: running && !extendsOld ? { perDay: plan.giftPerDay, until: plan.giftUntil } : null,
  };
}

/** "Check before you sign" lines for an owner action. */
export function ownerReview(kind, a, { station, token } = {}) {
  const lines = [`Station: ${station}`];
  switch (kind) {
    case 'set_sender':
      lines.push(`Pay for ${a.sender}: ${mana(a.manaPerDay)} a day, free${a.until ? `, until ${when(a.until)}` : ', no end'}.`);
      lines.push(a.contracts?.length ? `Only calls to: ${a.contracts.join(', ')}.` : 'Calls to any contract (except the station).');
      lines.push(a.allowTransfers ? 'Token transfers, approvals and burns: paid for too.' : 'Token transfers, approvals and burns: not paid for.');
      break;
    case 'gift_mana': {
      const current = a.current;
      if (Number(a.days) === 0) {
        lines.push(`End the gift for ${a.sender}.`);
        if (current?.sender && !current.paid && current.manaPerDay === 0n) lines.push('It has no plan of its own, so it leaves the station\'s list.');
        break;
      }
      const nowMs = a.nowMs ?? Date.now();
      const g = giftEffect(current, a.manaPerDay, a.days, nowMs);
      if (g.until > nowMs + 365 * 86400000) throw new Error('A gift can run at most 365 days ahead: give fewer days.');
      lines.push(`Give ${a.sender} ${mana(a.manaPerDay)} more a day, free, until ${when(g.until)}.`);
      if (a.currentUnknown) lines.push('Could not read this wallet\'s current gift: the end date may be later if it already has the same gift.');
      if (g.extends) lines.push(`Adds ${a.days} day(s) after its current gift ends.`);
      if (g.replaces) lines.push(`Replaces its current gift of ${mana(g.replaces.perDay)} a day until ${when(g.replaces.until)}: the days left on it are dropped.`);
      if (a.giftDayCap !== undefined) {
        if (a.giftDayCap === 0n) lines.push('Warning: the station\'s gift Mana a day is 0, so no gift is paid. Raise it under Limits.');
        else if (BigInt(a.manaPerDay) > a.giftDayCap) lines.push(`Warning: more than the station's gift Mana for all wallets a day (${mana(a.giftDayCap)}). Raise it under Limits.`);
      }
      break;
    }
    case 'remove_sender':
      lines.push(`Stop paying for ${a.sender}. A paid plan ends now, with no refund.`);
      break;
    case 'set_price':
      lines.push(`Prices in ${token?.symbol || a.token}, per 1,000 Mana a day: 1 day ${money(a.price_1d, token)}, 7 days ${money(a.price_7d, token)}, 30 days ${money(a.price_30d, token)}.`);
      lines.push(`Big upload: ${money(a.big_per_1000, token)} per 1,000 Mana, at least ${mana(a.big_min_mana)}. Most per purchase: ${a.max_per_purchase > 0n ? money(a.max_per_purchase, token) : 'no limit'}.`);
      lines.push(a.active === false ? 'Not on sale.' : 'On sale. Counts only for new purchases.');
      break;
    case 'set_rules': {
      const r = a.rules;
      lines.push(`Most per transaction ${mana(r.max_rc)}; free wallets ${mana(r.free_day_cap)} a day; gifts ${mana(r.gift_day_cap)} a day.`);
      lines.push(`Plans for sale ${mana(r.sell_cap)} a day (smallest ${mana(r.min_plan_mana)}); tickets ${mana(r.big_cap)}; always keep ${mana(r.keep_mana)}.`);
      lines.push(`Payments go to: ${r.treasury || 'the owner'}.`);
      break;
    }
    case 'set_paused':
      lines.push(a.paused ? 'Pause: pay for nothing and sell nothing until you restart it.' : 'Restart: pay and sell again.');
      break;
    case 'withdraw':
      lines.push(`Send ${formatAmount(a.value, 8)} KOIN from the station to ${a.to}. Its Mana goes down with it.`);
      break;
    case 'set_owner':
      lines.push(`Hand the station to ${a.owner}. You can do nothing with it after this.`);
      break;
    default:
      throw new Error(`Unknown action: ${kind}`);
  }
  return lines;
}

/** Gift length in days from a number and a unit (1 = days, 7 = weeks). */
export function giftDays(count, unit) {
  const text = String(count ?? '').trim();
  const n = Number(text);
  const u = Number(unit);
  if (!/^\d+$/.test(text) || ![1, 7].includes(u)) throw new Error('For how long: a whole number of days or weeks.');
  const days = n * u;
  if (days > 365) throw new Error('For how long: at most 365 days (52 weeks).');
  return days;
}

/** The price the page shows before asking the station (same rounding as the contract). */
export const estimateBigPrice = (row, manaAmount) => (row.bigPer1000 > 0n ? priceFor(manaAmount, row.bigPer1000) : null);

/** Starting limits for a new station (Mana base units). The owner changes them any time. */
export const STARTING_RULES = Object.freeze({
  max_rc: 2n * 100_000_000n, free_day_cap: 100n * 100_000_000n, gift_day_cap: 100n * 100_000_000n, sell_cap: 500n * 100_000_000n,
  min_plan_mana: 10n * 100_000_000n, big_cap: 10_000n * 100_000_000n, keep_mana: 100n * 100_000_000n,
});
