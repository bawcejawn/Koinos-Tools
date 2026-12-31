// Mana sponsor (Mana Station) page helpers: plain-words lines for the station card and for the "Check before you
// sign" box. Pure functions (no DOM, no network), tested in Node and used by site/mana-sponsor/app.js.

import { formatAmount } from '../../token-launch/src/settings.js';
import { ADDRESS, DAY_MS, FEE_BPS, FEE_TO, HOUR_MS, limitToday, MAINNET_TOKENS, manaText, openWeek, planPrice, priceFor, senderStatus, UPGRADE_CODES } from './sponsor.js';

// vUSDT and vUSDC come from the Vortex bridge, hacked on 2026-12-10 and paused on Koinos since 2026-12-12: they can't
// be turned back into USDT or USDC now, so the page never suggests them and warns an owner who takes them.
const PAUSED_BRIDGE = Object.freeze({ [MAINNET_TOKENS.vUSDT]: { symbol: 'vUSDT', real: 'USDT' }, [MAINNET_TOKENS.vUSDC]: { symbol: 'vUSDC', real: 'USDC' } });
/** { symbol, real } when the token is one of the paused Vortex bridge's (mainnet), else null. */
export const pausedBridgeToken = (address) => PAUSED_BRIDGE[String(address ?? '').trim()] ?? null;
/** The plain-words warning for a paused bridge token, or '' for any other token. */
export function pausedBridgeNote(address) {
  const b = pausedBridgeToken(address);
  return b ? `${b.symbol} comes from the Vortex bridge, which was hacked and has been paused since December 12, 2026: it can't be turned back into ${b.real} now, so it may be worth nothing.` : '';
}

const when = (ms) => `${new Date(Number(ms)).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
/** The same moment on the reader's own clock: "Fri, Dec 25, 4:30 PM your time". */
const yourTime = (ms) => `${new Date(Number(ms)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} your time`;
/** Mana for people to read: 100,144 (whole above 100), 2.5 or 0.25 below; never a long tail of decimals. */
export function manaEasy(v) {
  const n = BigInt(v ?? 0);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = a / 100_000_000n;
  const group = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let frac = '';
  if (whole < 100n) frac = ((a % 100_000_000n) / 1_000_000n).toString().padStart(2, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${group}${frac ? `.${frac}` : ''}`;
}
/** Exact Mana, every decimal kept, the whole part grouped (5,000.25): what "Check before you sign" shows. */
export function manaExact(v) {
  const t = manaText(v);
  const [w, f] = t.replace(/^-/, '').split('.');
  return `${t.startsWith('-') ? '-' : ''}${w.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
}
const mana = (v) => `${manaExact(v)} Mana`;
const manaShort = (v) => `${manaEasy(v)} Mana`; // meters and the would-pay answer only
const money = (v, t) => `${formatAmount(v, t?.decimals ?? 8)} ${t?.symbol ?? ''}`.trim();

/** The station in a few lines. info: normalizeInfo(); rc: its Mana now (base units). */
export function stationLines(info, rc, nowMs = Date.now()) {
  const r = info.rules;
  const today = BigInt(Math.floor(nowMs / DAY_MS));
  const freeUsed = info.freeDay === today ? info.freeUsed : 0n;
  const giftUsed = info.freeDay === today ? info.giftUsed : 0n;
  return [
    info.paused ? '⏸ Paused: it pays for nothing and sells nothing right now.' : '✅ Open.',
    `Owner: ${info.owner}${info.offeredOwner ? ` (offered to ${info.offeredOwner}, not accepted yet)` : ''}`,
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
  return { icon, label, used: u, cap, permille, text: cap > 0n ? `${manaShort(u)} of ${manaShort(cap)}` : 'off' };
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

/** One token's prices as a card: a title, a tile per plan length (price of 1,000 Mana a day), and small notes. */
export function priceCard(p, token) {
  const tiles = [];
  for (const [days, label] of [[1, '1 day'], [7, '7 days'], [30, '30 days']]) {
    const v = planPrice(p, 1_000n * 100_000_000n, days);
    if (v !== null) tiles.push({ label, price: money(v, token) });
  }
  const notes = [];
  if (p.bigPer1000 > 0n) notes.push(`Big upload: ${money(p.bigPer1000, token)} per 1,000 Mana (at least ${mana(p.bigMinMana)})`);
  if (p.maxPerPurchase > 0n) notes.push(`At most ${money(p.maxPerPurchase, token)} a purchase`);
  if (pausedBridgeToken(p.token)) notes.push(`⚠️ ${pausedBridgeNote(p.token)}`);
  return { title: `Pay with ${token?.symbol || p.token}`, active: p.active, tiles, notes };
}

/**
 * The ways a wallet can get Mana from this station, for the "I need Mana" tab: free play (open mode), a free spot
 * from the owner, and plans for sale. open: normalizeOpen() (or null); prices: the station's price rows.
 */
/** A price row that sells at least one plan length. */
export const isSelling = (p) => Boolean(p?.active && (p.price1d > 0n || p.price7d > 0n || p.price30d > 0n));

export function waysToGetMana({ open, prices = [], ownerShort = '', stop = '', paused = false } = {}) {
  const selling = prices.filter(isSelling);
  const apps = open?.targets?.length ?? 0;
  return [
    open?.on && stop
      ? { icon: '🌐', title: 'Free play', state: 'off', text: stop }
      : open?.on
      ? { icon: '🌐', title: 'Free play', state: 'on', text: `Any wallet gets ${mana(open.walletDay)} a day free on ${apps} app contract${apps === 1 ? '' : 's'}, no sign-up. Just use the app.` }
      : { icon: '🌐', title: 'Free play', state: 'off', text: 'Off at this station: wallets must be on its list.' },
    { icon: '🎁', title: 'A free spot', state: 'ask', text: `The owner${ownerShort ? ` (${ownerShort})` : ''} can add your wallet for free, or give you Mana as a gift.` },
    paused && selling.length
      ? { icon: '🏷️', title: 'Buy a plan', state: 'off', text: 'Not while this station is paused.' }
      : selling.length
      ? { icon: '🏷️', title: 'Buy a plan', state: 'on', text: `From ${selling.length === 1 ? 'one token' : `${selling.length} tokens`}: pick Mana a day and how long below.` }
      : { icon: '🏷️', title: 'Buy a plan', state: 'off', text: 'Not selling plans yet: the owner has not set prices.' },
  ];
}

/**
 * What is left today for a wallet on the list, worked out like the contract (senderPays): its own Mana and its gift
 * are counted apart, each under what it used and under the station's daily cap for free wallets or gifts.
 */
function leftToday(plan, info, nowMs) {
  const r = info?.rules ?? {};
  const spent = Number(info?.freeDay ?? 0) === Math.floor(nowMs / DAY_MS); // (the chain's numbers are BigInt)
  const less = (a, b) => (a > b ? a - b : 0n);
  const under = (left, cap, used) => {
    if (cap === undefined) return left;
    const free = less(cap, spent ? used ?? 0n : 0n);
    return left < free ? left : free;
  };
  const used = plan.usedToday ?? 0n;
  const giftUsed = (plan.giftUsedToday ?? 0n) < used ? (plan.giftUsedToday ?? 0n) : used;
  const base = less(plan.until === 0 || nowMs < plan.until ? plan.manaPerDay : 0n, used - giftUsed);
  const gift = less(plan.giftUntil > nowMs ? plan.giftPerDay : 0n, giftUsed);
  return (plan.paid ? base : under(base, r.freeDayCap, info?.freeUsed)) + under(gift, r.giftDayCap, info?.giftUsed);
}

/** Why this wallet gets no free Mana here right now, or '' when it does (or when open mode is off). */
export function freePlayStop({ open, info, rc = 0n, openWallet = null, plan = null } = {}, nowMs = Date.now()) {
  if (info?.paused) return 'This station is paused: it pays for nothing right now.';
  // (Mana held for big-upload tickets is not for anyone else.)
  if (rc <= (info?.rules?.keepMana ?? 0n) + (info?.bigOpen ?? 0n)) return 'This station has no Mana to give right now. Try again later.';
  if (!open?.on) return '';
  if (openWallet?.blocked) return 'The owner stopped free Mana for your wallet.';
  if (senderStatus(plan, nowMs) === 'active') return `Your wallet has its own Mana here, ${mana(limitToday(plan, nowMs))} a day: free play is for wallets without it.`;
  if ((plan?.usedToday ?? 0n) > 0n) return 'Your wallet already used Mana from the station\'s list today: free play starts tomorrow.';
  const today = Math.floor(nowMs / DAY_MS);
  if ((open.day === today ? open.usedDay ?? 0n : 0n) >= (open.poolDay ?? 0n)) return 'Today\'s free Mana is used up here: more tomorrow.';
  if (open.hourPct > 0 && open.hour === Math.floor(nowMs / HOUR_MS) && (open.usedHour ?? 0n) >= (open.poolDay * BigInt(open.hourPct)) / 100n) return 'This hour\'s free Mana is used up here: more next hour.';
  if (openWallet?.wallet && openWallet.day === today && openWallet.usedDay >= open.walletDay) return `Your wallet has used its free ${mana(open.walletDay)} for today here.`;
  if (openWallet?.wallet && open.walletWeek > 0n && openWallet.week === openWeek(nowMs).week && openWallet.usedWeek >= open.walletWeek) return 'Your wallet has used its free Mana for this week here.';
  return '';
}

/**
 * What a station gives in one line, for the top of "I need Mana". A paused or empty station says that before anything
 * else, so nobody is promised Mana it can't pay. plan and openWallet: the connected wallet's own rows, or null. What
 * is true for that wallet today (its limit, what it used, a stop by the owner) wins over what the station offers anyone.
 */
export function stationOffer({ open, prices = [], info, rc = 0n, plan = null, openWallet = null } = {}, nowMs = Date.now()) {
  const none = freePlayStop({ info, rc }, nowMs); // paused or empty, whatever else it offers
  if (none) return none;
  if (senderStatus(plan, nowMs) === 'active') {
    const limit = limitToday(plan, nowMs);
    if (usedOfLimit(plan, nowMs) >= limit) return `Your wallet has used its ${mana(limit)} for today here. More tomorrow.`;
    if (leftToday(plan, info, nowMs) === 0n) return 'The free Mana this station gives in a day is used up: nothing is left for your wallet right now.';
    return `Your wallet has ${mana(limit)} a day here${plan.contracts?.length ? ', only for the contracts its owner picked' : ''}.`;
  }
  const buy = prices.some(isSelling) ? 'You can buy Mana by the day here.' : '';
  if (open?.on && open.targets?.length) {
    const stop = freePlayStop({ open, info, rc, openWallet, plan }, nowMs);
    if (stop) return `${stop} ${buy}`.trim();
    return `Any wallet can use ${mana(open.walletDay)} a day free here, in the apps this station covers.`;
  }
  return buy || 'This station gives Mana only to wallets its owner adds.';
}

/**
 * What to know before buying at a station or sending it KOIN, for the top of its card: [] when there is nothing.
 * read: readStation's answer. An announcement that was dropped, ran out or already landed is no news (upgradeLevel).
 */
export function stationNotices(read) {
  const out = [];
  if (read?.allowanceWarning) out.push(`⚠️ ${read.allowanceWarning}`);
  const u = read?.upgrade;
  if (read?.upgradeLevel === 'announced' || read?.upgradeLevel === 'ready') {
    const code = `${UPGRADE_CODES[u.pendingHash]} (fingerprint ${u.pendingHash.slice(0, 12)}…)`;
    out.push(read.upgradeLevel === 'announced'
      ? `🔧 New code is announced for this station: ${code}, published by Koinos Tools. It can go in from ${when(u.readyAt)} (${yourTime(u.readyAt)}). Until then the station keeps the code it has.`
      : `🔧 New code is announced for this station: ${code}, published by Koinos Tools. It can go in at any moment now, until ${when(u.expiresAt)} (${yourTime(u.expiresAt)}).`);
  }
  return out;
}

/** The owner's to-do list for a station: Mana in it, prices, open mode. Each item: { done, job, text }. */
export function ownerTodo({ rc = 0n, rules, prices = [], open } = {}) {
  const keep = rules?.keepMana ?? 0n;
  const spare = rc > keep ? rc - keep : 0n;
  const selling = prices.filter(isSelling).length;
  const paused = prices.filter((p) => isSelling(p) && pausedBridgeToken(p.token)).map((p) => pausedBridgeToken(p.token).symbol);
  const apps = open?.targets?.length ?? 0;
  return [
    spare > 0n
      ? { done: true, job: 'koin', text: `${manaShort(spare)} ready to give away (it keeps ${manaShort(keep)}). More KOIN in the station = more Mana a day.` }
      : { done: false, job: 'koin', text: `Put KOIN in the station: it has ${mana(rc)} and keeps ${mana(keep)}, so it can pay for nothing yet. 1 KOIN gives up to 1 Mana.` },
    paused.length
      ? { done: false, job: 'prices', text: `Your plans are on sale in ${paused.join(' and ')}, a token of the paused Vortex bridge: it can't be turned back into dollars now. Set those prices to Not on sale, and sell in another token.` }
      : selling
      ? { done: true, job: 'prices', text: `Selling plans in ${selling === 1 ? 'one token' : `${selling} tokens`}.` }
      : { done: false, job: 'prices', text: 'Set prices to sell plans (Prices, below). Until then nobody can buy one.' },
    open?.on
      ? { done: true, job: 'open', text: `Open mode is on: any wallet gets ${mana(open.walletDay)} a day on ${apps} covered contract${apps === 1 ? '' : 's'}.` }
      : { done: false, job: 'open', text: 'Open mode is off (optional): turn it on to pay for every player of your apps with no sign-up.' },
  ];
}

/** What a plan costs, in words, or why it can't be priced. row: a price row; token: { symbol, decimals } or null. */
export function planTotal(row, manaPerDay, days, token) {
  if (!row) return { ok: false, text: 'Pick a token to pay with.' };
  if (manaPerDay <= 0n) return { ok: false, text: 'Type how much Mana a day.' };
  const v = planPrice(row, manaPerDay, Number(days));
  if (v === null) return { ok: false, text: `${days === 1 || days === '1' ? '1 day' : `${days} days`} is not for sale here.` };
  return { ok: true, price: v, text: money(v, token), detail: `${mana(manaPerDay)} a day for ${Number(days) === 1 ? '1 day' : `${days} days`}` };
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
    if (!plan.allowTransfers) lines.push('Token transfers, approvals and burns are not paid for (an approval only as a listed stake, on stations with free stakes).');
    lines.push(`All time: ${mana(plan.usedTotal)} in ${plan.txCount} transaction(s).`);
  }
  if (ticket?.payee && ticket.until > nowMs) lines.push(`Big-upload ticket: ${mana(ticket.remaining)} left until ${when(ticket.until)}.`);
  return lines;
}

/** "Check before you sign" lines for buying a plan. */
// Who gets the money: all to the owner, or (a /4 station) Koinos Tools' share first and the rest to the owner.
function payLine(price, token, fee, extra) {
  if (!fee) return `You pay: ${money(price, token)}, straight to the station's owner. ${extra}`;
  return `You pay: ${money(price, token)}. ${money(fee, token)} (${feePct()}) goes to Koinos Tools (${FEE_TO}) and ${money(price - fee, token)} to the station's owner. ${extra}`;
}
const feePct = () => `${Number(FEE_BPS) / 100}%`;

/** fee: Koinos Tools' share of the price on this station (0n when the station has none). */
export function planReview({ station, wallet, manaPerDay, days, price, until, token, fee = 0n }) {
  return [
    `Station: ${station}`,
    `For your wallet: ${wallet} (you pay and agree with one signature)`,
    `Mana a day: ${mana(manaPerDay)}, for ${days} day(s), until ${when(until)}`,
    payLine(price, token, fee, 'No refunds.'),
    `Two steps in one transaction: allow the station to take exactly ${money(price, token)}, then buy.`,
  ];
}

export function bigReview({ station, wallet, manaAmount, price, until, token, fee = 0n }) {
  return [
    `Station: ${station}`,
    `Ticket for your wallet: ${wallet}`,
    `Mana: ${mana(manaAmount)}, for uploading or calling your wallet's own contract, until ${when(until)}`,
    payLine(price, token, fee, 'No refunds; unused Mana ends with the ticket.'),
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
      if (a.active !== false && pausedBridgeToken(a.token)) lines.push(`Warning: ${pausedBridgeNote(a.token)} Pick another token, or untick On sale.`);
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
      lines.push(a.owner
        ? `Offer the station to ${a.owner}. Nothing changes until that wallet accepts it (Run my station, "Accept the station"); after that you can do nothing with it. You can cancel the offer until then.`
        : 'Cancel the offer to hand the station over.');
      break;
    case 'accept_owner':
      lines.push('Take the station: your wallet becomes its owner, and the old owner can do nothing with it.');
      break;
    case 'set_open_block':
      lines.push(a.blocked === false ? `Allow open play again for ${a.wallet}.` : `Stop open play for ${a.wallet}. It keeps anything it has on your list.`);
      break;
    case 'set_open': {
      if (!a.on) {
        lines.push('Open mode OFF: only wallets on the list (free, plans, gifts) and tickets are paid for.');
        break;
      }
      lines.push('Open mode ON: ANY wallet is paid for, with no sign-up, within these limits (wallets on your list keep their own).');
      lines.push(`Each wallet: ${mana(a.walletDay)} a day${BigInt(a.walletWeek ?? 0n) > 0n ? `, ${mana(a.walletWeek)} a week (weeks start Monday 00:00 UTC)` : ', no weekly limit'}.`);
      lines.push(`All open wallets together: ${mana(a.poolDay)} a day${Number(a.hourPct) > 0 ? `, at most ${a.hourPct}% of that in one hour` : ''}.`);
      lines.push(`Only calls to: ${a.targets.map(targetText).join('; ')}.`);
      if (a.targets.some((t) => !t.entryPoint)) lines.push('"Any method" means every method that contract has, including ones that move tokens (swaps, deposits): pick single methods where you can.');
      lines.push('New wallets cost nothing to make, so one person with many wallets can use up the daily amount for everyone: keep it at what you are happy to spend, and block wallets that abuse it.');
      lines.push(a.pairsOn
        ? 'Never paid for: token transfers, burns, calls to the station, and approvals (except a stake on your free stakes list). The wallet must sign its own transaction.'
        : 'Never paid for: token transfers, approvals and burns, calls to the station. The wallet must sign its own transaction.');
      lines.push('New limits count from the next transaction; what wallets used today stays counted.');
      break;
    }
    case 'set_pairs': {
      if (!a.pairs.length) {
        if (a.current) lines.push(`This removes your current list (${a.current} pair${a.current === 1 ? '' : 's'}).`);
        lines.push('Paired approvals OFF: the station pays for no approval at all (stakes cost players their own Mana).');
        break;
      }
      lines.push('The station pays for an approval ONLY when the very next call in the same transaction is one of these, for the same amount:');
      for (const p of a.pairs) lines.push(pairText(p));
      lines.push('The approved tokens must be the signing wallet\'s own, one approval per transaction, and the call must also be one the station pays for (open mode or the wallet\'s list). Its normal Mana limits count.');
      lines.push('List only contracts you trust to take exactly that amount from the signing wallet (like your own vault): the station checks the amount and the argument layout, not what the contract does with it.');
      if (a.current) lines.push(`This replaces your current list (${a.current} pair${a.current === 1 ? '' : 's'}).`);
      lines.push('Token transfers and burns are still never paid for.');
      break;
    }
    default:
      throw new Error(`Unknown action: ${kind}`);
  }
  return lines;
}

const hex8 = (n) => `0x${Number(n).toString(16).padStart(8, '0')}`;
const pairText = (p) => `Approve ${p.token} for ${p.spender}, then call its method ${hex8(p.entryPoint)} with the amount in field ${p.amountField}, which the contract must read as a uint64 (arguments: ${layoutText(p.wires ?? [], p.amountField)}).`;

// Field types the owner may type for a method's arguments, by protobuf wire type. The amount must be uint64.
const WIRE_OF = {
  uint64: 0, uint32: 0, int64: 0, int32: 0, sint64: 0, sint32: 0, bool: 0, enum: 0, varint: 0,
  fixed64: 1, sfixed64: 1, double: 1,
  bytes: 2, string: 2, address: 2, message: 2,
  fixed32: 5, sfixed32: 5, float: 5,
};
const WIRE_NAME = { 0: 'varint', 1: 'fixed64', 2: 'bytes', 5: 'fixed32' };
// The amount's slot is always written uint64 (the only type allowed there), so the text parses back the same.
const layoutText = (wires, amountField = 0) => wires.map((w, k) => (k + 1 === amountField ? 'uint64' : WIRE_NAME[w] ?? String(w))).join(',');

/**
 * Paired approvals typed by the owner, one per line: the token, the contract it is approved for, that contract's method
 * number (0x...), the number of the method's argument field that holds the amount (a uint64), and the method's field
 * types in order (like bytes,bytes,uint64,string). Returns [{ token, spender, entryPoint, amountField, wires }] (wires:
 * one protobuf wire type per field); checkPairs in sponsor.js checks the rest.
 */
export function parsePairs(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const [token, spender, method, field, layout] = parts;
    const bad = (why = '') => new Error(why ? `Paired approvals, line ${out.length + 1}: ${why}`
      : `Paired approvals: "${line}" should be: token address, contract address, method number (like 0x7bb5c436), amount field number (like 3), the method's field types in order (like bytes,bytes,uint64,string).`);
    if (parts.length !== 5 || !ADDRESS.test(token) || !ADDRESS.test(spender) || !/^0x[0-9a-fA-F]{1,8}$/.test(method) || !/^\d{1,2}$/.test(field)) throw bad();
    const types = layout.split(',').map((t) => t.trim().toLowerCase());
    if (types.some((t) => !Object.hasOwn(WIRE_OF, t))) throw bad(`field types can be ${Object.keys(WIRE_OF).join(', ')}.`);
    const amountField = Number(field);
    const amountType = types[amountField - 1];
    if (amountType !== 'uint64') throw bad(`field ${amountField}, the amount, must be a uint64.`);
    out.push({ token, spender, entryPoint: Number.parseInt(method, 16), amountField, wires: types.map((t) => WIRE_OF[t]) });
  }
  return out;
}

/** The paired approvals back as text for the box (the opposite of parsePairs). */
export function pairsText(pairs) {
  return pairs.map((p) => `${p.token} ${p.spender} ${hex8(p.entryPoint)} ${p.amountField} ${layoutText(p.wires ?? [], p.amountField)}`).join('\n');
}

/** Paired approvals in one line for the station card. */
export function pairLines(pairs) {
  if (!pairs) return [];
  return [pairs.length ? `🔗 Free stakes: the station also pays for an approval right before ${pairs.length === 1 ? 'this call' : 'these calls'}: ${pairs.map((p) => `${p.spender} (method ${hex8(p.entryPoint)})`).join('; ')}.` : '🔗 Free stakes: off (approvals are never paid for).'];
}

const targetText = (t) => (t.entryPoint ? `${t.contract} (method 0x${t.entryPoint.toString(16).padStart(8, '0')})` : `${t.contract} (any method)`);

/**
 * Covered contracts typed by the owner, one per line: an address, then optionally a method number (like 0x12ab34cd)
 * for only that method. Returns [{ contract, entryPoint }] (entryPoint 0 = any method).
 */
export function parseTargets(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [contract, method, extra] = line.split(/[\s,]+/);
    if (extra !== undefined || !ADDRESS.test(contract)) throw new Error(`Covered contracts: "${line}" should be a contract address, then optionally a method number like 0x12ab34cd.`);
    let entryPoint = 0;
    if (method !== undefined) {
      if (!/^0x[0-9a-fA-F]{1,8}$/.test(method)) throw new Error(`Covered contracts: "${method}" is not a method number (like 0x12ab34cd).`);
      entryPoint = Number.parseInt(method, 16);
      if (entryPoint === 0) throw new Error(`Covered contracts: 0x0 is not a method. Leave the method out to cover every method of ${contract}.`);
    }
    out.push({ contract, entryPoint });
  }
  return out;
}

/** The covered contracts back as text for the box (the opposite of parseTargets). */
export function targetsText(targets) {
  return targets.map((t) => (t.entryPoint ? `${t.contract} 0x${t.entryPoint.toString(16).padStart(8, '0')}` : t.contract)).join('\n');
}

/** Open mode in lines for the station card. open: normalizeOpen(). */
export function openLines(open, nowMs = Date.now()) {
  if (!open.on) return ['🌐 Open mode: off (only wallets on the list are paid for).'];
  const today = Math.floor(nowMs / DAY_MS);
  const used = open.day === today ? open.usedDay : 0n;
  return [
    `🌐 Open mode: on. Any wallet gets ${mana(open.walletDay)} a day${open.walletWeek > 0n ? ` and ${mana(open.walletWeek)} a week` : ''}, no sign-up.`,
    `All open wallets today: ${mana(used)} of ${mana(open.poolDay)}${open.hourPct > 0 ? ` (at most ${open.hourPct}% in one hour)` : ''}.`,
    `Covered: ${open.targets.length ? open.targets.map(targetText).join('; ') : 'nothing yet'}.`,
  ];
}

/** The open pool's meters: today, and this hour when an hourly pace is set. */
export function openGauges(open, nowMs = Date.now()) {
  if (!open.on) return [];
  const today = Math.floor(nowMs / DAY_MS);
  const hour = Math.floor(nowMs / HOUR_MS);
  const out = [gauge('🌐', 'Open wallets today', open.day === today ? open.usedDay : 0n, open.poolDay)];
  if (open.hourPct > 0) out.push(gauge('⏱️', 'Open wallets this hour', open.hour === hour ? open.usedHour : 0n, (open.poolDay * BigInt(open.hourPct)) / 100n));
  return out;
}

/** What open mode gives one wallet that is not on the list. wallet: normalizeOpenWallet(). */
export function openWalletLines(open, wallet, nowMs = Date.now()) {
  if (!open?.on) return [];
  const day = Math.floor(nowMs / DAY_MS);
  const { week, nextStart } = openWeek(nowMs);
  const usedDay = wallet?.wallet && wallet.day === day ? wallet.usedDay : 0n;
  const usedWeek = wallet?.wallet && wallet.week === week ? wallet.usedWeek : 0n;
  if (wallet?.blocked) return ['Open play: the owner stopped it for this wallet.'];
  const lines = [`Open play: ${mana(usedDay)} used of ${mana(open.walletDay)} today.`];
  if (open.walletWeek > 0n) lines.push(`This week: ${mana(usedWeek)} used of ${mana(open.walletWeek)} (a new week starts ${when(nextStart)}).`);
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

// max_rc 5 (Dec 21, was 2): the station's own check adds about 1.25 Mana to every transaction (STATION_EXTRA), so 2 left
// room for almost nothing; Knode's 10-pick batch needs about 4.6.
/** Starting limits for a new station (Mana base units). The owner changes them any time. */
export const STARTING_RULES = Object.freeze({
  max_rc: 5n * 100_000_000n, free_day_cap: 100n * 100_000_000n, gift_day_cap: 100n * 100_000_000n, sell_cap: 500n * 100_000_000n,
  min_plan_mana: 10n * 100_000_000n, big_cap: 10_000n * 100_000_000n, keep_mana: 100n * 100_000_000n,
});

// ---------- use this station in your app ----------

const methodHex = (ep) => `0x${Number(ep).toString(16).padStart(8, '0')}`;

/** The few lines an app adds so this station pays: payer = station, payee = the player, who signs. */
export function appSnippet(station, { maxRc = 0n } = {}) {
  if (!ADDRESS.test(String(station))) throw new Error('Station: not a Koinos address.');
  const rc = maxRc > 0n ? maxRc : 100_000_000n;
  return [
    "import { Transaction } from 'koilib';",
    '',
    `const STATION = '${station}'; // pays the Mana`,
    '',
    '// The player signs in their own wallet; the station pays for it.',
    'const tx = new Transaction({',
    '  signer: playerSigner,',
    '  provider,',
    `  options: { payer: STATION, payee: playerAddress, rcLimit: '${rc}' }, // at most ${manaText(rc)} Mana; aim for the call's own cost + ${manaText(STATION_EXTRA)}`,
    '});',
    'await tx.pushOperation(operation); // a call to one of the covered contracts',
    'const receipt = await tx.send();',
    '// Refused (out of today\'s Mana, not covered, paused)? Send it again with the player paying:',
    '// options: { payer: playerAddress, rcLimit }',
  ].join('\n');
}

/** A plain prompt for an AI helper (Claude, ChatGPT) that changes an app to use this station. */
export function appPrompt(station, { targets = [], maxRc = 0n, network = 'mainnet', openOn = true, pairs = null } = {}) {
  if (!ADDRESS.test(String(station))) throw new Error('Station: not a Koinos address.');
  const covered = !openOn
    ? '- (open mode is OFF on this station: only wallets on its list are paid for. Ask its owner.)'
    : targets.length
    ? targets.map((t) => `- ${t.contract}${t.entryPoint ? ` (only method ${methodHex(t.entryPoint)})` : ' (any method)'}`).join('\n')
    : '- (the station covers no contracts in open mode yet: ask its owner)';
  const cap = maxRc > 0n ? `${manaText(maxRc)} Mana (${maxRc} in rc_limit units)` : 'the station\'s limit per transaction';
  return [
    'Change my Koinos app so a Mana Station pays the Mana (network fees) for my users\' transactions.',
    '',
    `Mana Station address (${network}): ${station}`,
    'Covered contracts (the station only pays for calls to these):',
    covered,
    '',
    'Rules:',
    `1. For every user transaction to a covered contract, set the header payer to ${station} and payee to the user's own address.`,
    `2. Set rc_limit to what the same transaction costs when the user pays, PLUS ${manaText(STATION_EXTRA)} Mana for the station's own check (it runs once per transaction, whatever the number of operations), never above ${cap}. Too low and the node refuses it with "insufficient rc". The whole rc_limit counts against the user's daily allowance.`,
    '3. The user must still sign it in their own wallet (Kondor or another). The station never signs; it answers through its own authorize.',
    pairs?.length
      ? `4. Never put token transfers or burns in a sponsored transaction. An approval is paid for ONLY as a stake: the approve (owner = the user, spender = the listed contract) immediately followed, in the same transaction, by the listed call with the SAME amount, nothing else in between: ${pairs.map((p) => `${p.spender} method ${methodHex(p.entryPoint)}, amount in field ${p.amountField}`).join('; ')}. One approval per transaction. Check first with would_pay (pair_contract, pair_entry_point, amount).`
      : '4. Never put token transfers, approvals or burns in a sponsored transaction: the station refuses them.',
    '5. If the station refuses (out of today\'s Mana, contract not covered, paused, low on Mana), send the same transaction again with the user as payer, and tell the user in plain words.',
    '6. Optional: before sending, call the station\'s read-only would_pay method (ABI: tools/mana-sponsor/src/abi.js in github.com/bawcejawn/Koinos-Tools) to show "free: X Mana left today".',
    '',
    'koilib example: new Transaction({ signer, provider, options: { payer: STATION, payee: userAddress, rcLimit } }).',
    'Show me the changes and test them on a local chain or with one small real transaction.',
  ].join('\n');
}

/**
 * What a station-paid transaction costs on top of the same transaction paid by the user: the station's authorize runs
 * once per transaction (measured Dec 20 on a local chain with the live /3 code and /5: about 2.3 million compute units
 * plus about 210 bytes of storage the first time a wallet uses open mode, about 1.25 Mana at mainnet's resource prices
 * then; Knode's first send set rc_limit 4.0 for a 3.30 Mana batch and was refused). Rounded up for a safe margin.
 */
export const STATION_EXTRA = 150_000_000n; // 1.5 Mana

/** "0x12ab34cd" or empty -> the method number (0 = no method given). */
export function parseMethod(text) {
  const s = String(text ?? '').trim();
  if (!s) return 0;
  if (!/^0x[0-9a-fA-F]{1,8}$/.test(s)) throw new Error(`"${s}" is not a method number (like 0x12ab34cd).`);
  const n = Number.parseInt(s, 16);
  if (n === 0) throw new Error('0x0 is not a method.');
  return n;
}

/** would_pay's answer in one plain line. r: wouldPay(). */
export function payCheckText(r, { noMethod = false } = {}) {
  if (!r.ok) return `❌ No, the station would not pay: ${String(r.reason || 'no reason given').replace(/[.\s]+$/, '')}.`;
  const how = r.kind === 'open' ? 'open mode (free play)' : r.kind === 'ticket' ? 'a big-upload ticket' : 'its list of wallets';
  const week = r.kind === 'open' && r.leftWeek > 0n ? `, ${manaShort(r.leftWeek)} this week` : '';
  return `✅ Yes, through ${how}. After it, this wallet has ${manaShort(r.leftToday)} left today${week}.${noMethod ? ' (Checked with no method: a transfer, approve or burn is never paid for.)' : ''} The wallet must sign the transaction itself. This checks the station's limits, not what the transaction will cost: set its Mana (rc_limit) to what it costs when the wallet pays plus ${manaText(STATION_EXTRA)} Mana, or the node stops it with "insufficient rc".`;
}
