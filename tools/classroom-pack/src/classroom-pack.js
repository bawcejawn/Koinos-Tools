// Classroom pack (item 167): three printable lessons that use the picture book and the everyday tools to teach how
// online money works and how to spot scams. Runs in Node.js 22+ and the browser. Nothing is read from a node: the
// lessons are fixed text, and every tool, glossary word and book chapter they point to is checked by the tests.
//
// Written for a class of about 9 to 14 year olds, or an adult evening class: no crypto needed, nothing real is
// sent. The book's practice wallet is enough; the book's real airdrop claims are left out on purpose.

// The book's own site since 2026-12-10 (the old github.io address is retired: audit AB-129).
export const BOOK_URL = 'https://sams-koinos-book.pages.dev/';

// The picture book chapters the lessons use, by id (a test checks these against site/book/chapters.js).
export const BOOK_CHAPTERS = Object.freeze({
  morning: 'Good morning, Sam!',
  'first-coins': 'First coins',
  safe: 'The Copycat',
  friends: 'Paying friends',
});

/**
 * Each lesson: { id, number, title, minutes, goal, words: [glossary ids], book: [chapter ids],
 *   plan: [{ minutes, title, do, tool?, query? }], talk: [questions], sheet: [{ q, a }] }.
 * tool is a live tool id (its page is ../<tool>/), query is added to that link (?mode=everyday).
 */
export const LESSONS = Object.freeze([
  {
    id: 'money-online',
    number: 1,
    title: 'Money on the internet',
    minutes: 40,
    goal: 'Know what a wallet, an address and a secret key are, and why the key is never shared.',
    words: ['wallet', 'address', 'private-key', 'seed-phrase'],
    book: ['morning', 'first-coins'],
    plan: [
      { minutes: 5, title: 'Warm-up', do: 'Ask: "When money is in a bank app, where is it really?" Collect a few answers on the board.' },
      { minutes: 15, title: 'Read together', do: 'Open the picture book on the projector and read "Good morning, Sam!" together. Let the class tap the story along. It makes a practice wallet that lives only in this browser: nothing is real.' },
      { minutes: 10, title: 'Four words', do: 'Show the four words of the day in the plain-word glossary. Pupils write each one in their own words on the worksheet.', tool: 'glossary' },
      { minutes: 10, title: 'Talk', do: 'Use the questions below. End with the rule of the day: an address is like your email, the key is like your toothbrush (never shared).' },
    ],
    talk: [
      'Why is it safe to share an address, but never the secret key?',
      'If someone saw your 12 secret words, what could they do?',
      'Where would you keep the secret words: on paper, in a photo, or in a chat? Why?',
    ],
    sheet: [
      { q: 'An address is like a ____ : you can give it to people who pay you.', a: 'an email address (or a postal address)' },
      { q: 'True or false: support staff may ask for your secret words to fix a problem.', a: 'False. Nobody real ever asks for them.' },
      { q: 'Write one safe place to keep secret words.', a: 'On paper, kept somewhere safe at home (not in a photo or a chat).' },
    ],
  },
  {
    id: 'spot-the-scam',
    number: 2,
    title: 'Spot the scam',
    minutes: 40,
    goal: 'Recognise the common warning signs: a rush, a small fee, "support" that writes first, a prize you never entered.',
    words: ['phishing', 'look-alike', 'poisoning'],
    book: ['safe'],
    plan: [
      { minutes: 5, title: 'Warm-up', do: 'Ask: "Has anyone in your family had a strange text or call?" No names needed.' },
      { minutes: 20, title: 'Class game: the scam text quiz', do: 'Put the scam text quiz on the projector. Split the class into teams; for each message every team holds up SCAM or REAL, then press their answer and read the tip out loud. One point per right team.', tool: 'spot-the-fake', query: '?mode=everyday' },
      { minutes: 10, title: 'Read together', do: 'Read "The Copycat" in the picture book: the same tricks, with coins. Older pupils can play Spot the fake, the Koinos edition with real look-alike tokens.' },
      { minutes: 5, title: 'Rule of the day', do: 'Stop, check, ask: never act on a message in a hurry, check it a different way (the app, a known number), ask someone you trust.' },
    ],
    talk: [
      'Which warning sign was the easiest to miss?',
      'Why do scammers ask for small amounts first?',
      'What would you say to a grandparent who got the "Hi Mum, new number" text?',
    ],
    sheet: [
      { q: 'Name two warning signs of a scam message.', a: 'Any two of: a short deadline, a small fee to pay, a link to sign in, "support" writing first, a prize you never entered, secrecy, gift cards.' },
      { q: 'A text says your parcel needs a $1.99 fee. What do you do?', a: 'Do not tap the link. Check the delivery in the shop\'s own app or website.' },
      { q: 'Homework: play the scam text quiz with someone at home. Your score: ___ / 10', a: '(Any score: the point is to talk about the tips.)' },
    ],
  },
  {
    id: 'fair-and-checkable',
    number: 3,
    title: 'Fair and checkable',
    minutes: 40,
    goal: 'See how a public record lets anyone check a draw, so even the teacher cannot cheat.',
    words: ['block', 'irreversible'],
    book: ['friends'],
    plan: [
      { minutes: 5, title: 'Warm-up', do: 'Ask: "When the teacher picks a name from a hat, how do you know it is fair?"' },
      { minutes: 15, title: 'A draw nobody can rig', do: 'Type the class list into the giveaway picker and lock it. Post the message on the board. A few minutes later, draw the class helper of the week from a block that did not exist when the list was locked. Show that anyone can check it with the link.', tool: 'raffle' },
      { minutes: 10, title: 'A class tournament', do: 'Make a bracket for a class quiz or game with the bracket maker. The seeding comes from a future block, so nobody picks who meets whom.', tool: 'raffle', query: '#bracket' },
      { minutes: 10, title: 'Talk', do: 'Use the questions below. Rule of the day: fair means anyone can check it, not "trust me".' },
    ],
    talk: [
      'Why does the list have to be locked before the block exists?',
      'What could go wrong if the teacher could see the block first?',
      'Where else would a draw that anyone can check be useful?',
    ],
    sheet: [
      { q: 'Why can\'t the teacher change the winner after the draw?', a: 'The winner comes from the list fingerprint and a public block that did not exist when the list was locked; anyone can redo the draw and see the same result.' },
      { q: 'What does "irreversible" mean for a block?', a: 'It is old enough that it can never be changed or undone.' },
      { q: 'Think of one other use for a fair, checkable draw.', a: 'Any: team picks, a raffle at a school fair, choosing who goes first, a Secret Santa.' },
    ],
  },
]);

/** Every link a lesson points to, for the page and the tests: [{ lesson, kind: 'tool'|'word'|'book', id, href }]. */
export function lessonLinks(lessons = LESSONS) {
  const out = [];
  for (const l of lessons) {
    for (const p of l.plan) if (p.tool) out.push({ lesson: l.id, kind: 'tool', id: p.tool, href: `../${p.tool}/${p.query ?? ''}` });
    for (const w of l.words) out.push({ lesson: l.id, kind: 'word', id: w, href: `../glossary/#${w}` });
    for (const b of l.book) out.push({ lesson: l.id, kind: 'book', id: b, href: BOOK_URL });
  }
  return out;
}

/** The lesson as plain text (for copying into a school's own planner). */
export function lessonText(lesson, { words = {} } = {}) {
  const lines = [
    `Lesson ${lesson.number}: ${lesson.title} (${lesson.minutes} minutes)`,
    `Goal: ${lesson.goal}`,
    `Picture book: ${lesson.book.map((b) => BOOK_CHAPTERS[b] ?? b).join(', ')} (${BOOK_URL})`,
    `Words: ${lesson.words.map((w) => words[w] ?? w).join(', ')}`,
    '',
    ...lesson.plan.map((p) => `${p.minutes} min, ${p.title}: ${p.do}`),
    '',
    'Talk about it:',
    ...lesson.talk.map((q) => `- ${q}`),
    '',
    'Worksheet:',
    ...lesson.sheet.map((s, i) => `${i + 1}. ${s.q}`),
  ];
  return lines.join('\n');
}
