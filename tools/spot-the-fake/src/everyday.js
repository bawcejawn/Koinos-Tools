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
  { channel: 'text', from: 'Toll Road', body: 'Unpaid toll of $6.85 on your car. Pay today to avoid a $50 late fee: toll-pay-now.info', scam: true, sign: 'A small fee that gets bigger today', why: 'The same text goes to people who do not even have a car. Look the toll up on the official site you type yourself.' },
  { channel: 'dm', from: '@old_school_friend', body: 'Is this you in this video?? 😳 sign in to watch: vid-clip-share.site', scam: true, sign: '"Is this you?" and a sign-in page', why: 'The fake sign-in steals your account, then sends the same message to your friends. If a friend really sent it, ask them another way.' },
  { channel: 'email', from: 'Streaming Billing <billing@stream-renewals.org>', body: 'Your payment failed. Your account stops tonight. Update your card here: stream-renewals.org/card', scam: true, sign: 'Tonight, a card and a strange address', why: 'It does not even say which service. Open the app yourself: if a payment failed, it shows there.' },
  { channel: 'text', from: 'Grandson', body: 'Grandma it\'s me, I\'m in trouble and my phone is broken. Please don\'t tell Dad. Can you send $900 so I can get home?', scam: true, sign: 'Trouble, secrecy and money', why: '"Don\'t tell anyone" is there to stop you checking. Hang up or stop typing, then call the number you already have.' },
  { channel: 'dm', from: '@landlord_flats', body: 'The flat is yours! I\'m abroad so I can\'t show it, but send the deposit today and I\'ll post you the keys.', scam: true, sign: 'Paying before anyone has seen it', why: 'The photos are copied from another advert. Never pay for a home that you or a friend have not been inside.' },
  { channel: 'email', from: 'Job Offer <hr@quick-hire-jobs.net>', body: 'You got the job, no interview needed! $45 an hour from home. We send a check, you buy your equipment and send us the rest.', scam: true, sign: 'A job without an interview, and a check to pass on', why: 'The check bounces days later and the money you sent on is gone. Real jobs never ask you to forward money.' },
  { channel: 'text', from: 'Unknown', body: 'Hi Anna, are we still on for golf on Sunday? Oh sorry, wrong number! You seem nice though, what do you do?', scam: true, sign: 'A "wrong number" that wants to chat', why: 'It looks harmless. After weeks of friendly chat comes a "great investment". You can simply not answer.' },
  { channel: 'email', from: 'Computer Help <alert@pc-safe-warning.com>', body: 'We found 5 viruses on your computer! Call our technician now on 555-0162 and let them connect to fix it.', scam: true, sign: 'A stranger who wants to connect to your computer', why: 'Nobody can see viruses on your computer from an email. Letting them connect hands them everything on it.' },
  { channel: 'dm', from: '@ticket_seller_99', body: 'Sold out show, I have 2 tickets! Pay by bank transfer to my cousin and I\'ll email them tonight. 4 people waiting.', scam: true, sign: 'A transfer to someone else, and a queue', why: 'A transfer is very hard to get back, and the rush stops you thinking. Use the official resale page.' },
  { channel: 'text', from: 'Energy Office', body: 'You qualify for a $400 energy rebate. Reply with your full name, date of birth and bank details to receive it.', scam: true, sign: 'Your personal details by text', why: 'With your name, birthday and bank details, a scammer can pretend to be you. No office collects them by text.' },
  { channel: 'dm', from: '@charity_relief_now', body: 'Children need help TODAY after the storm. We only take gift cards or crypto so it gets there faster ❤️', scam: true, sign: 'Only gift cards or crypto', why: 'Real charities take normal payments and are never in a rush. Find the charity yourself and give there.' },
  { channel: 'email', from: 'Voicemail <voice@message-center-inbox.com>', body: 'You have 1 new voice message (0:42). Open the attachment "voicemail.html" to listen.', scam: true, sign: 'A sound message that is really a web page', why: 'A file ending in .html opens a fake sign-in page. Your real voicemail is in your phone.' },
  { channel: 'dm', from: '@koin_giveaway_live', body: 'We are celebrating! Send 100 KOIN to this address and get 200 KOIN back within minutes. First 50 people only.', scam: true, sign: 'Send first, get double back', why: 'Nobody sends back double. The "first 50 people" is there to make you hurry.' },
  { channel: 'text', from: 'Pharmacy', body: 'Your prescription is ready to collect. We are open until 6 pm today.', scam: false, sign: 'It tells you something and asks for nothing', why: 'No link and nothing to pay. If you were not expecting it, just call the pharmacy you use.' },
  { channel: 'email', from: 'Town Pool <hello@your-town-pool>', body: 'The pool is closed for cleaning from Monday to Wednesday. Swimming lessons start again on Thursday.', scam: false, sign: 'Plain news with no button', why: 'It wants nothing from you: no link, no sign-in, no payment. That is the best sign of all.' },
  { channel: 'dm', from: '@neighbour_jo', body: 'Your parcel came to us by mistake, it\'s in our hallway. Knock any time after 5 🙂', scam: false, sign: 'Someone you can walk over to', why: 'You can check it by knocking on the door. A scam always keeps you on the phone or on a web page.' },
  { channel: 'text', from: 'Your bank', body: 'Your new card is in the post and should arrive by Friday. You can follow it in our app. No need to reply.', scam: false, sign: 'News only: no link, no reply, no call', why: 'It asks for nothing and points to the app you already have. A text asking you to reply YES or NO about a payment is often a scam: call the number on your card instead.' },
  { channel: 'email', from: 'Your sister', body: 'Mum\'s birthday lunch is at 1 on Sunday at the usual place. Can you bring the cake? I\'ll get the flowers.', scam: false, sign: 'Real details only family knows', why: 'It fits what you already know (the usual place, the date) and asks for a cake, not for money or a code.' },
  { channel: 'text', from: 'Train Company', body: 'Your 08:14 train is running 20 minutes late. Platform 3. Sorry for the delay.', scam: false, sign: 'Useful, and nothing to tap', why: 'It matches a trip you planned and has no link. The board at the station will say the same.' },
  { channel: 'email', from: 'Account Security <no-reply@the-site-you-use>', body: 'Your password was changed today at 09:12. If this was you, there is nothing to do. If not, open the app and go to Settings.', scam: false, sign: 'It sends you to the app, not to a link', why: 'A real notice lets you check by yourself. If you did not change it, open the app the way you always do.' },
  { channel: 'dm', from: '@book_club_ana', body: 'We picked the next book! Meeting is Thursday at 7 at mine. No worries if you have not finished it.', scam: false, sign: 'A plan you know about, no hurry', why: 'No money, no link, and even a "no worries". Scammers never tell you to take your time.' },
  { channel: 'text', from: 'Garage', body: 'Hi, your car is ready. The bill is $180 as agreed, you can pay at the desk when you pick it up.', scam: false, sign: 'You pay in person, as agreed', why: 'The price is the one you agreed and you pay at the desk. A text with a new price and a link would be another story.' },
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
 * Ten rounds of the everyday edition: 3 to 5 real messages in every ten, the rest scams.
 * Same rounds shape as makeRounds: { kind, clue, message, options: [{ text, real }], why, hideSub, right, wrong }.
 * "real" on an option means "the right answer" (the game's buttons count it the same way).
 */
export function makeEverydayRounds({ seed = daySeed(), count = EVERYDAY_ROUNDS } = {}) {
  const random = seeded(seed);
  const scams = shuffle(MESSAGES.filter((m) => m.scam), random);
  const real = shuffle(MESSAGES.filter((m) => !m.scam), random);
  const realCount = Math.min(real.length, 3 + Math.floor(random() * 3)); // 3 to 5 real ones: "always say scam" never wins
  const picked = shuffle([...real.slice(0, realCount), ...scams.slice(0, count - realCount)], random).slice(0, count);
  return picked.map((m) => ({
    kind: 'message',
    clue: 'Scam or real?',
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
  return { right, total, words, share: `Scam text quiz${day}: ${right}/${total}\n${grid}\nhttps://koinos-tools.pages.dev/spot-the-fake/?mode=everyday` };
}
