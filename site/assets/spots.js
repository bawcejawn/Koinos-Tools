// The projects and pages the site points people to (Carl, 2026-12-26: the spots on Home let him "highlight different
// projects and tools"). Each has a drawing (site/assets/spots/<id>.svg) and a colour of its own (site/assets/look.css,
// .s-<id>). Home writes the same words in its HTML (tests/site-look.test.js); shell.js shows one under every tool and on
// every category page (site/assets/topics.js names it).
export const SPOTS = Object.freeze({
  book: { href: 'https://sams-koinos-book.pages.dev/', own: true, title: 'New to crypto? Read the picture book', text: 'Koinos in pictures and easy words.', go: 'Read it' },
  'site-tour': { href: 'site-tour/', title: 'Take the 4-minute tour', text: 'Step by step: what you can do, which wallet to pick, how to stay safe.', go: 'Start' },
  'mana-sponsor': { href: 'mana-sponsor/', title: 'Out of Mana? Use a Mana Station', text: 'A station can pay the Mana for your sends, so you can still send with no KOIN.', go: 'Open Mana Station' },
  'a-few-pools': { href: 'https://afewpools.com/?ref=tools', own: true, title: 'A Few Pools', text: 'Swap Koinos tokens across pools in one place, or add a pool and get a share of swap fees.', go: 'Swap' },
  'knode-games': { href: 'https://knodegames.com/', own: true, title: 'Knode Games', text: 'Fair games on Koinos, plus handy node and Mana tools.', go: 'Play' },
});
