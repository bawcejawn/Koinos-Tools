// The "Get the app" page of a game (site/<id>/play/get/): one button where the browser can install, the taps where it can't.
const $ = (id) => document.getElementById(id);
const name = document.body.dataset.name;
const agent = navigator.userAgent;
const apple = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(agent);
// Apps like Instagram open links in a small browser of their own that can't install anything.
const inside = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|Snapchat|Line\/|; wv\)/.test(agent);
let box = null;

function steps(title, lines) {
  $('steps-title').textContent = title;
  $('steps').replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('how').hidden = false;
}
function show() {
  $('install').hidden = !box;
  if (box) { $('how').hidden = true; return; }
  if (inside) steps('Open this page in your browser first', [apple ? 'Tap the ••• or compass button in the corner.' : 'Tap the ⋮ or ••• button in the corner.', apple ? 'Choose "Open in Safari" or "Open in browser".' : 'Choose "Open in Chrome" or "Open in browser".']);
  else if (apple) steps('On your iPhone or iPad', ['Tap Share, the square with an arrow. In some versions it is behind the ••• button.', 'Scroll down and tap "Add to Home Screen".', 'Tap "Add".']);
  else if (android) steps('On your phone', ['Tap the ⋮ menu of your browser.', 'Tap "Add to Home screen" or "Install app".', 'Tap "Install".']);
  else steps('On your phone', ['Open this page on your phone.', `Follow the steps there. ${name} gets its own icon.`]);
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); box = e; show(); });
addEventListener('appinstalled', () => { box = null; $('install').hidden = true; $('how').hidden = true; $('done').hidden = false; });
$('install').addEventListener('click', async () => {
  const ask = box;
  if (!ask) return;
  box = null; // the browser lets each box open once
  await ask.prompt();
  if ((await ask.userChoice).outcome !== 'accepted') show();
});
$('file').hidden = !android || !$('file').querySelector('a');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => { /* only for playing without internet */ });
show();
