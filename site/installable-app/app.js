// Install the hub as an app: the page. The browser's install box where there is one, else the 3 taps; how much
// the offline copy holds, and a button to clear it. No node, no wallet. Text only (textContent).

import { canPrompt, clearSaved, installNow, installSteps, installed, isApple, onInstallable, savedCount } from '../assets/install.js';

const $ = (id) => document.getElementById(id);

function say(text, tone = '') {
  $('state').textContent = text;
  $('state').className = tone ? `result ${tone}` : 'result';
}

function showSteps() {
  $('steps-title').textContent = isApple() ? 'On iPhone or iPad (Safari):' : 'In your browser:';
  $('steps').replaceChildren(...installSteps(isApple()).map((line) => Object.assign(document.createElement('li'), { textContent: line })));
  $('steps-box').hidden = false;
}

function update() {
  if (installed()) {
    say('✓ You are using the app already.', 'ok');
    $('install').hidden = true;
  } else if (canPrompt()) {
    say('This browser can install Koinos Tools. Press the button.', 'ok');
  } else {
    say('Press the button to see how to add Koinos Tools to your home screen.');
  }
}

async function showSaved() {
  const n = await savedCount();
  $('saved').textContent = n ? `${n} files saved on this device. Pages you opened open without internet.` : 'Nothing saved yet. Pages you open are saved for when you are offline.';
}

$('install').addEventListener('click', async () => {
  if (!canPrompt()) return showSteps();
  const outcome = await installNow();
  if (outcome === 'accepted') say('🎉 Installed. Find Koinos Tools on your home screen.', 'ok');
  else if (outcome === 'dismissed') say('Not installed. You can do it any time.');
  else showSteps();
});
$('clear').addEventListener('click', async () => {
  await clearSaved();
  await showSaved();
});
onInstallable(update);
update();
showSaved();
