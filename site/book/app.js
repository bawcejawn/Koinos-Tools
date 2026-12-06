// The book as an app (Carl, 2026-12-06): readers add it to their home screen and share it.
//  - "📲 Get the app": on phones and browsers that can install it (Chrome, Edge, Android), it asks the browser
//    to install it. Elsewhere (iPhone and iPad Safari, Firefox) it shows the few taps that do the same.
//  - "🔗 Share": the phone's share sheet where there is one, else it copies the link.
//  - On the book's own site (OWN_SITE in where.js), a service worker (sw.js, made by tools/book-site) keeps a copy
//    of the book so it opens without internet. It never stores the guest wallet: that stays in localStorage.
import { BOOK_URL, OWN_SITE } from './where.js';

function make(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Plain steps for browsers without an install button.
export function installSteps(apple = isApple()) {
  return apple
    ? ['Tap the Share button (a square with an arrow up) at the bottom or top of Safari.', 'Scroll down and tap "Add to Home Screen".', 'Tap "Add". Sam\'s book is now on your home screen.']
    : ['Open the browser menu (⋮ or ☰, top right).', 'Tap "Install app" or "Add to Home screen".', 'Tap "Install" or "Add". Sam\'s book is now on your home screen.'];
}

let deferred = null;
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferred = event;
});

function helpBox(anchor, title, lines) {
  document.getElementById('app-help')?.remove();
  const box = make('div', 'app-help');
  box.id = 'app-help';
  box.setAttribute('role', 'status');
  box.append(make('p', 'app-help-title', title));
  if (lines.length) {
    const ol = make('ol');
    for (const line of lines) ol.append(make('li', null, line));
    box.append(ol);
  }
  const close = make('button', 'act-btn secondary', 'OK');
  close.type = 'button';
  close.addEventListener('click', () => box.remove());
  box.append(close);
  anchor.after(box);
  return box;
}

async function getApp(bar) {
  if (installed()) return helpBox(bar, '✓ You are reading the app already.', []);
  if (deferred) {
    const prompt = deferred;
    deferred = null;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    return helpBox(bar, outcome === 'accepted' ? '🎉 Added! Find Sam\'s book on your home screen.' : 'Not added. You can do it any time.', []);
  }
  return helpBox(bar, '📲 Put the book on your home screen:', installSteps());
}

async function share(bar) {
  const data = { title: "Sam's Big Koinos Day", text: 'A picture book you play: learn Koinos step by step, free.', url: BOOK_URL };
  if (navigator.share) {
    try {
      await navigator.share(data);
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return; // they closed the share sheet
    }
  }
  try {
    await navigator.clipboard.writeText(BOOK_URL);
    helpBox(bar, `🔗 Link copied: ${BOOK_URL}`, ['Paste it in a message to a friend.']);
  } catch {
    helpBox(bar, `🔗 Share this link: ${BOOK_URL}`, []);
  }
}

export function setUpApp(bar = document.getElementById('book-top')) {
  if (!bar) return;
  const row = make('div', 'app-row');
  const get = make('button', 'app-btn', installed() ? '📲 App' : '📲 Get the app');
  get.type = 'button';
  get.id = 'get-app';
  get.addEventListener('click', () => getApp(row));
  const send = make('button', 'app-btn', '🔗 Share');
  send.type = 'button';
  send.id = 'share-book';
  send.addEventListener('click', () => share(row));
  row.append(get, send);
  bar.after(row);
  if (OWN_SITE && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => { /* reading online still works */ });
  }
}

setUpApp();
