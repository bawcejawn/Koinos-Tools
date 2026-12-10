// Scam text quiz (item 163): the everyday edition of Spot the fake. Runs in Node.js 22+ and the browser.
//
// Ten made-up texts, emails and DMs, one at a time: scam or real? Each round names the warning sign (or why the
// message is fine), so families and older relatives learn the habits that stop most scams: a stranger in a hurry,
// a link to pay a small fee, "support" that writes first, a code or password asked for, a prize you never entered.
//
// Every message is made up for the game: the senders are plain words ("Your bank", "Parcel service"), never a
// real company, and the links are shown as text, never as something to click. Nothing is read or sent.

import { daySeed, seeded } from './spot-the-fake.js';

export const EVERYDAY_ROUNDS = 10;

// channel: text, email or dm. scam: true for a scam. sign: the one thing to notice, in a few words.
export const MESSAGES = Object.freeze([
  { channel: 'text', from: '+1 (555) 014-2290', body: 'Parcel service: your package is on hold for an unpaid fee of $1.99. Pay within 24 hours or it goes back: parcel-redelivery-fee.com/pay', scam: true, sign: 'A small fee, a short deadline and a link', why: 'Delivery companies do not text for tiny fees. The small amount is bait: the page steals your card details. Check deliveries in the shop\'s own app.' },
  { channel: 'text', from: 'Your bank', body: 'ALERT: we stopped a payment of $949.00. If this was NOT you, call our fraud team now on 555-0190.', scam: true, sign: 'A scare, then a number to call', why: 'The scare makes you call fast. The "fraud team" on that number is the scammer. Call the number on the back of your card instead.' },
  { channel: 'email', from: 'Account Security <security@acc0unt-verify.net>', body: 'Unusual sign-in detected. Your account will be closed in 12 hours unless you confirm your password here: acc0unt-verify.net/login', scam: true, sign: 'A zero instead of an o, and a password asked for', why: 'Look at the sender: "acc0unt" with a zero. Real services never ask for your password by email. Open the app or site yourself.' },
  { channel: 'dm', from: '@support_help_desk_24', body: 'Hi! I saw your post about your wallet problem. I\'m from support: share your 12 recovery words and I can fix it in 5 minutes.', scam: true, sign: '"Support" writes first and asks for your words', why: 'Real support never messages you first, and nobody needs your recovery words. Anyone who has them can take everything.' },
  { channel: 'text', from: '+44 7700 900461', body: 'Hi Mum, I dropped my phone in the sink, this is my new number. Can you send me £180 for rent? I\'ll pay you back Friday x', scam: true, sign: 'A "new number" that needs money', why: 'The "hi Mum" trick. Call the old number, or ask something only your child would know, before you send anything.' },
  { channel: 'email', from: 'Prize Team <winners@global-lucky-draw.org>', body: 'Congratulations! Your email was picked to win a new phone. Pay $4.95 shipping to claim it today.', scam: true, sign: 'A prize you never entered', why: 'You cannot win a draw you never entered. The "shipping" payment is the scam.' },
  { channel: 'dm', from: '@crypto_mentor_amy', body: 'I turned $500 into $9,000 this month with my trading group. Send me any amount and I\'ll double it in 48 hours, guaranteed.', scam: true, sign: 'Guaranteed, doubled, fast', why: 'Nobody can guarantee returns. "Send me and I\'ll double it" is always a scam, in crypto or anywhere else.' },
  { channel: 'text', from: 'Tax Office', body: 'You are owed a tax refund of $312.40. Claim before midnight: refund-claim-portal.com', scam: true, sign: 'Free money with a deadline and a link', why: 'Tax offices do not text links for refunds. The page asks for bank details. Check your account on the official site you type yourself.' },
  { channel: 'email', from: 'IT Desk <it-desk@mail-helpdesk.co>', body: 'Your mailbox is 98% full. Click below and sign in to get 50 GB more storage free.', scam: true, sign: 'A sign-in page from an email link', why: 'Fake sign-in pages copy the real one exactly. If storage is really full, the app itself tells you.' },
  { channel: 'dm', from: '@marketplace_buyer', body: 'I\'ll buy your bike for the full price. I\'ll send a courier. Please pay the $25 courier insurance first using the link I send.', scam: true, sign: 'A buyer who wants you to pay', why: 'A real buyer pays you. Any "insurance" or "release fee" the seller must pay first is the scam.' },
  { channel: 'text', from: 'Unknown', body: 'Your gift card order of 5 x $100 is ready. If you did not order this, reply STOP or call 555-0147 to cancel.', scam: true, sign: 'An order you never made, and a number to call', why: 'It wants you to call worried. On the call they ask for card details or remote access. Ignore it and check your real accounts.' },
  { channel: 'email', from: 'Your boss <ceo.office.mail@freemail.example>', body: 'Are you at your desk? I need you to buy 4 gift cards for a client right now. Keep this between us, I\'ll explain later.', scam: true, sign: 'Gift cards, secrecy and a free email address', why: 'Gift cards plus "keep it secret" is always a scam. Ask your boss in person or on their known number.' },
  { channel: 'text', from: 'Your bank', body: 'Your one-time code is 482913. Never share this code with anyone, not even us.', scam: false, sign: 'A code you asked for, and a warning not to share it', why: 'This is what a real code looks like: no link, no rush, and it tells you never to share it. Use it only on the site you opened yourself.' },
  { channel: 'email', from: 'Library <no-reply@your-town-library>', body: 'Reminder: 2 books are due back on Saturday. You can renew them at the desk or in the library app.', scam: false, sign: 'No link, no payment, no rush', why: 'It asks for nothing and points you to places you already know (the desk, the app). That is how real reminders look.' },
  { channel: 'text', from: 'Dentist', body: 'Hi Sam, a reminder of your check-up on Tue 14 at 10:30. Reply Y to confirm or call the practice to change it.', scam: false, sign: 'Something you booked, and nothing to pay', why: 'It matches an appointment you made, uses your name, and asks only for a yes. Nothing to pay, no link.' },
  { channel: 'dm', from: '@your_cousin_lee', body: 'Found this old photo of us at the lake from 2009 😂 do you remember the boat?', scam: false, sign: 'Someone you know, asking for nothing', why: 'No money, no link to sign in, no hurry. If an old friend\'s account suddenly asks for money, though, call them first.' },
  { channel: 'email', from: 'Online shop <orders@the-shop-you-used>', body: 'Thanks for your order #20418. It ships tomorrow. Track it any time under "My orders" in your account.', scam: false, sign: 'An order you made, tracked in your own account', why: 'It matches something you bought and sends you to your own account, not to a link that asks you to sign in or pay.' },
  { channel: 'text', from: 'School', body: 'School is closed tomorrow because of snow. Lessons will be online. Details are in the parents\' app.', scam: false, sign: 'News, not a request', why: 'It only tells you something and points to the app you already use. Nothing to pay or type in.' },
]);

const shuffle = (list, random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const CHANNEL = { text: 'Text message', email: 'Email', dm: 'Direct message' };

/**
 * Ten rounds of the everyday edition: at least 2 real messages and at least 6 scams in every ten.
 * Same rounds shape as makeRounds: { kind, clue, message, options: [{ text, real }], why, hideSub, right, wrong }.
 * "real" on an option means "the right answer" (the game's buttons count it the same way).
 */
export function makeEverydayRounds({ seed = daySeed(), count = EVERYDAY_ROUNDS } = {}) {
  const random = seeded(seed);
  const scams = shuffle(MESSAGES.filter((m) => m.scam), random);
  const real = shuffle(MESSAGES.filter((m) => !m.scam), random);
  const realCount = Math.min(real.length, 2 + Math.floor(random() * 3)); // 2 to 4 real ones
  const picked = shuffle([...real.slice(0, realCount), ...scams.slice(0, count - realCount)], random).slice(0, count);
  return picked.map((m) => ({
    kind: 'message',
    clue: `${CHANNEL[m.channel]} from ${m.from}. Scam or real?`,
    message: { channel: m.channel, label: CHANNEL[m.channel], from: m.from, body: m.body },
    options: [{ text: '🚩 Scam', real: m.scam }, { text: '✅ Real', real: !m.scam }],
    hideSub: true,
    right: m.scam ? '✓ Right! That was a scam.' : '✓ Right! That one is real.',
    wrong: m.scam ? '✗ That was a scam.' : '✗ That one was real.',
    why: `${m.sign}. ${m.why}`,
  }));
}

/** The score line and share text for the everyday edition. answers: [bool]. */
export function everydayResult(answers, { seed } = {}) {
  const right = answers.filter(Boolean).length;
  const total = answers.length;
  const words = right === total ? 'Perfect: no scammer gets past you.'
    : right >= total - 2 ? 'Sharp eyes. Read the ones you missed once more.'
      : right >= total / 2 ? 'Not bad. The tips under each message are worth a read.'
        : 'Scammers count on this. Read the tips, then try again.';
  const grid = answers.map((a) => (a ? '🟩' : '🟥')).join('');
  const day = seed && seed > 20000000 ? ` (${String(seed).slice(0, 4)}-${String(seed).slice(4, 6)}-${String(seed).slice(6, 8)})` : '';
  return { right, total, words, share: `Scam text quiz${day}: ${right}/${total}\n${grid}\nhttps://bawcejawn.github.io/Koinos-Tools/spot-the-fake/?mode=everyday` };
}
