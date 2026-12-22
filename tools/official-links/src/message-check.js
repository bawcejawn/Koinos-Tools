// Is this message a scam? (roadmap item 160, an upgrade of Official links): paste a text, email or DM and see the
// common scam signs in it, plus a check of every link against the official list. Works for any scam, not only
// crypto. Plain pattern matching, no network, nothing stored. Runs in Node.js 22+ and the browser.
//
// It can only point out warning signs: a message with none can still be a scam, and the page says so.

import { reportLine } from '../../report-scam/src/report-scam.js';
import { checkLink } from './official-links.js';

export const MAX_MESSAGE = 5000;
export const MAX_LINKS = 20;

// Each sign: what we look for, how bad it is, and what to tell the person. English only for now.
export const SIGNS = Object.freeze([
  { id: 'secret', level: 'danger', title: 'Asks for your seed phrase, key or password',
    why: 'No real company, wallet or support team ever asks for these. Anyone who has them can take everything.',
    re: /\b(seed|recovery|secret|backup)\s*(phrase|words?)\b|\b(12|twelve|24|twenty[- ]four)[- ]words?\b|\bmnemonic\b|\bprivate\s*key\b|\bwallet\s*key\b|\b(one[- ]time|login|verification)\s*(code|password|pin)\b|\b(send|share|enter|type|give|confirm|tell)\b.{0,30}\b(password|passcode|pin)\b/i },
  { id: 'support', level: 'danger', title: 'Pretends to be support or an admin',
    why: 'Real support never messages you first. Scammers say they are "support" to get your trust.',
    re: /\b(support|help\s*desk|customer\s*(service|care)|tech\s*team|admin|moderator)\b.{0,40}\b(here|team|contact|assist|help)|\b(validate|verify|sync|rectify|restore|unlock|whitelist)\s+(your\s+)?(wallet|account|tokens?|funds)\b/i },
  { id: 'remote', level: 'danger', title: 'Asks to control your screen',
    why: 'Screen-sharing apps let a stranger see and click everything on your device.',
    re: /\b(anydesk|teamviewer|screen\s*shar(e|ing)|remote\s*(access|desktop|control)|ultraviewer|rustdesk)\b/i },
  { id: 'pay', level: 'danger', title: 'Asks you to pay first',
    why: 'A fee to unlock a prize, a refund or a withdrawal is the oldest trick there is. Gift cards and crypto cannot be taken back.',
    re: /\bgift\s*cards?\b|\b(bitcoin|crypto)\s*atm\b|\bwire\s+(transfer|money)\b|\b(pay|send)\b.{0,30}\b(fee|tax|deposit)\b.{0,30}\b(unlock|release|withdraw|claim|receive)|\bsend\b.{0,30}\b(and|to)\s+(get|receive)\b.{0,15}\b(back|double|2x|twice)\b|\bdouble\s+your\b/i },
  { id: 'urgent', level: 'warning', title: 'Rushes you',
    why: 'Scams push you to act before you think. A real problem can wait for you to check it yourself.',
    re: /\b(urgent(ly)?|immediately|right\s+now|act\s+now|asap|final\s+(notice|warning)|last\s+chance|expires?\s+(today|soon|in)|within\s+\d+\s*(minutes?|hours?|hrs?)|(account|wallet)\b.{0,20}\b(suspended|locked|frozen|closed|disabled|compromised|deleted))\b/i },
  { id: 'prize', level: 'warning', title: 'A prize, airdrop or giveaway you did not enter',
    why: 'Surprise winnings are a hook. Real airdrops never need your key or a payment.',
    re: /\b(you('ve| have)?\s+(won|been\s+selected)|winner|claim\s+(your|now|the)|free\s+(tokens?|coins?|crypto|nft|money|iphone)|airdrop|giveaway|reward\s+is\s+waiting|congratulations)\b/i },
  { id: 'everyday', level: 'warning', title: 'A common everyday scam story',
    why: 'Missed parcels, tax refunds, bank alerts and "Hi Mum, new number" are the most common scam texts.',
    re: /\b(parcel|package|delivery)\b.{0,40}\b(failed|held|pending|fee|reschedule|address)\b|\btax\s+refund\b|\b(irs|hmrc)\b|\bbank\b.{0,30}\b(alert|blocked|suspicious|verify)\b|\bhi\s+(mum|mom|dad)\b|\bnew\s+(phone\s+)?number\b|\btoll\b.{0,20}\b(unpaid|due|fee)\b/i },
  { id: 'move', level: 'warning', title: 'Moves you to a private chat',
    why: 'Scammers move to Telegram, WhatsApp or DMs where nobody else can warn you.',
    re: /\b(dm|pm|message|text|contact|write)\s+(me|us)\b|\b(on|via)\s+(telegram|whatsapp|signal|wechat)\b|\bt\.me\//i },
  { id: 'shortener', level: 'warning', title: 'Hides where a link goes',
    why: 'Short links hide the real site. Open the real site yourself instead.',
    re: /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|is\.gd|rebrand\.ly|ow\.ly|shorturl\.at|rb\.gy|tiny\.cc)\//i },
]);

// Links in a message: full https?:// links, and bare names like "koindx-airdrop.com/claim".
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|io|net|org|app|xyz|co|me|gg|dev|site|online|top|info|live|link|click|pro|finance|exchange|cc|ru|cn|tk|ml|ga|vip|shop|claims?|support|wallet)(?:\/[^\s<>"'`]*)?/gi;

/** The links in a message, de-duplicated, trailing punctuation removed, at most 20. */
export function findLinks(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(URL_RE)) {
    const link = m[0].replace(/[).,;:!?\]}'"]+$/, '');
    if (!out.includes(link)) out.push(link);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

/**
 * Checks a message. Returns { level: 'danger' | 'warning' | 'none', signs: [{ id, level, title, why }],
 * links: [{ link, level, text, ... }] } or throws with plain words for an empty or too long message.
 */
export function checkMessage(input, directory, reports = null) {
  const text = String(input ?? '').normalize('NFKC');
  if (!text.trim()) throw new Error('Paste the message first.');
  if (text.length > MAX_MESSAGE) throw new Error(`That is longer than ${MAX_MESSAGE.toLocaleString('en-US')} characters. Paste the part with the ask and the links.`);
  const signs = SIGNS.filter((s) => s.re.test(text)).map(({ id, level, title, why }) => ({ id, level, title, why }));
  const links = findLinks(text).map((link) => ({ link, ...checkLink(link, directory, reports) }));
  // A Koinos address in the message that is a checked scam report is as bad as a fake link.
  for (const address of new Set(text.match(/\b1[1-9A-HJ-NP-Za-km-z]{25,34}\b/g) ?? [])) {
    const report = reports?.get(address);
    if (report) links.push({ link: address, level: 'danger', text: `${reportLine(report)} Do not send to it or approve it.`, report });
  }
  const any = (lvl) => signs.some((s) => s.level === lvl) || links.some((l) => l.level === lvl);
  // A link not on the list is worth a look but is not a scam sign on its own.
  const level = any('danger') ? 'danger' : any('warning') ? 'warning' : 'none';
  return { level, signs, links };
}
