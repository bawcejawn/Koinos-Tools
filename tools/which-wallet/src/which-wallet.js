// Which wallet should I use? The wallets, plain facts about each, and a three-question picker.
// Runs in Node.js 22+ and in the browser. No network, no storage: fixed text, checked on CHECKED.
// Facts and sources are in docs/research/which-wallet.md. We are not paid by any wallet.

export const CHECKED = '2026-12-09';

/**
 * The wallets. Each: where it runs, how you get back in (backup), what works with this site, and the honest catch.
 * `site` is the wallet's own page (links open in a new tab; check them on Official links).
 */
export const WALLETS = Object.freeze([
  {
    id: 'kondor', icon: '🦅', name: 'Kondor', kind: 'Browser extension',
    where: ['computer'], backup: 'seed',
    site: 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl',
    good: 'The main Koinos wallet. Almost every Koinos app connects to it, and every page on this site does.',
    how: 'Add it to Chrome, Brave or Edge, make a wallet, and write the seed phrase on paper.',
    catch: 'Computer only. Lose the seed phrase and a broken computer means a lost wallet.',
  },
  {
    id: 'koin-vault', icon: '🔐', name: 'KOIN Vault', kind: 'Passkey (fingerprint) wallet',
    where: ['phone', 'computer'], backup: 'passkey',
    site: 'https://buykoin.usekoinos.com/',
    good: 'One fingerprint or face scan makes a wallet, with no seed phrase to write down.',
    how: 'Open its site on your phone and tap the button. Your device keeps the passkey.',
    catch: 'Your wallet is a smart contract that only your passkey opens. Keep your phone\'s passkey backup (iCloud or Google) on, and know its add-ons can be changed by the people who made them.',
  },
  {
    id: 'pocket-signer', icon: '📱', name: 'Pocket Signer', kind: 'Phone signer (Koinos Tools)',
    where: ['phone', 'computer'], backup: 'seed',
    site: 'https://pocket-signer.pages.dev/',
    good: 'Make a new key or open your own on your phone, check what you sign, sign, and close it. Works with every page here.',
    how: 'Open its page, make a new key or open yours, and save the backup file. Then turn on the fingerprint for next time.',
    catch: 'There is no account to recover: keep the backup file and its password safe. The fingerprint opens it only on that one phone. Use it only on its own site.',
  },
  {
    id: 'guest', open: 'the picture book', icon: '📖', name: 'Guest wallet (picture book)', kind: 'Practice wallet in the story (Koinos Tools)',
    where: ['phone', 'computer'], backup: 'file',
    site: 'https://sams-koinos-book.pages.dev/',
    good: 'Made for you in one tap inside Sam\'s Big Koinos Day, with no app to install. Try every step on a practice chain, then claim free BUN and FLOUR for real, with the Mana paid for you.',
    how: 'Open the picture book, make the guest wallet on the first pages, then press Download backup.',
    catch: 'It lives in that one browser. Clear the browser\'s data without the backup file and it is gone. For learning and small amounts only: move anything you keep to Kondor or KOIN Vault.',
  },
  {
    id: 'cli', icon: '⌨️', name: 'Koinos CLI', kind: 'Command line (for developers)',
    where: ['computer'], backup: 'seed',
    site: 'https://github.com/koinos/koinos-cli',
    good: 'The official command line wallet: scripts, contract uploads and testing.',
    how: 'Build it with Go, then run it in a terminal.',
    catch: 'No buttons. Not for beginners.',
  },
]);

/** The picker's three questions, each with its answers. */
export const QUESTIONS = Object.freeze([
  { id: 'device', ask: 'Where will you use Koinos most?', answers: [{ id: 'computer', label: '💻 On a computer' }, { id: 'phone', label: '📱 On my phone' }] },
  { id: 'backup', ask: 'How do you want to get back in if you lose your device?', answers: [{ id: 'seed', label: '📜 A seed phrase I write on paper' }, { id: 'passkey', label: '👆 My fingerprint or face (passkey)' }] },
  { id: 'use', ask: 'What do you want to do first?', answers: [{ id: 'apps', label: '🧩 Use apps and this site' }, { id: 'send', label: '💸 Just hold and send KOIN' }, { id: 'build', label: '🛠️ Build or test contracts' }, { id: 'learn', label: '🎓 Just learn and try Koinos' }] },
]);

const byId = (id) => WALLETS.find((w) => w.id === id);

/**
 * The best wallet for these answers, and a second one worth having.
 * answers: { device: 'computer'|'phone', backup: 'seed'|'passkey', use: 'apps'|'send'|'build'|'learn' }.
 * Returns { pick, also, why } or null when an answer is missing or unknown.
 */
export function recommend(answers = {}) {
  const ok = QUESTIONS.every((q) => q.answers.some((a) => a.id === answers?.[q.id]));
  if (!ok) return null;
  const { device, backup, use } = answers;
  if (use === 'build') {
    return { pick: byId('cli'), also: byId('kondor'), why: 'You want to build: the command line does uploads and scripts, and Kondor lets you try your app like a user would.' };
  }
  if (use === 'learn') {
    return { pick: byId('guest'), also: backup === 'passkey' ? byId('koin-vault') : byId('kondor'), why: 'You want to learn first: the picture book makes a guest wallet in one tap and walks you through every step on a practice chain. Download its backup, and move anything you keep to a full wallet.' };
  }
  if (backup === 'passkey') {
    return { pick: byId('koin-vault'), also: device === 'computer' ? byId('kondor') : byId('pocket-signer'), why: 'You want no seed phrase: KOIN Vault opens with your fingerprint or face. Turn on your phone\'s passkey backup.' };
  }
  if (device === 'phone') {
    return { pick: byId('pocket-signer'), also: byId('kondor'), why: 'On a phone with a seed phrase: keep your key in your own backup and open it in Pocket Signer only when you send. Add Kondor on a computer for apps.' };
  }
  return { pick: byId('kondor'), also: byId('pocket-signer'), why: use === 'apps' ? 'On a computer, Kondor works with almost every Koinos app and with every page here.' : 'On a computer, Kondor is the simplest place to hold and send KOIN.' };
}

/** Safety rules for every wallet. */
export const RULES = Object.freeze([
  'Write your seed phrase on paper. Never type it into a website, a chat or a screenshot.',
  'Nobody real ever asks for your seed phrase or key: not support, not a friend, not this site.',
  'Install wallets only from their real page (check it on Official links).',
  'Read what you sign. If the box says something you did not ask for, press Cancel.',
  'Keep a second wallet for trying new apps, with only a little KOIN in it.',
]);
