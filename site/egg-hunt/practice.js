// Egg hunt practice: a small meadow anyone can search with no wallet, until (and after) the real basket opens. The rules
// are in tools/egg-hunt/src/practice.js. Nothing is read from a node, signed, sent, won or saved. Text only.

import { COLS, eggsLeft, lookUnder, newMeadow } from '../lib/tools/egg-hunt/src/practice.js';
import { confetti, pop, sound, soundButton } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const START = $('meadow-say').textContent;
const today = () => Math.floor(Date.now() / 86_400_000);
let meadow = newMeadow(today()); // everyone's first meadow of the day is the same

function draw() {
  $('meadow-left').textContent = `${'🥚'.repeat(meadow.eggs.length - eggsLeft(meadow))}${'⚪'.repeat(eggsLeft(meadow))}`;
  $('meadow-left').setAttribute('aria-label', `${meadow.eggs.length - eggsLeft(meadow)} of ${meadow.eggs.length} eggs found`);
  const done = !eggsLeft(meadow);
  for (const b of $('meadow').children) {
    const spot = Number(b.dataset.spot);
    const looked = meadow.looked.includes(spot);
    const egg = looked && meadow.eggs.includes(spot);
    b.textContent = egg ? '🥚' : meadow.spots[spot];
    b.className = `meadow-spot${egg ? ' is-egg' : looked ? ' is-empty' : ''}`;
    b.disabled = looked || done;
    b.setAttribute('aria-label', `Row ${Math.floor(spot / COLS) + 1}, spot ${(spot % COLS) + 1}${egg ? ': an egg' : looked ? ': nothing here' : ''}`);
  }
  $('meadow-again').hidden = !done;
  $('meadow-next').hidden = !done;
}

function plant(seed) {
  meadow = newMeadow(seed);
  $('meadow').replaceChildren(...meadow.spots.map((_, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.spot = String(i);
    b.addEventListener('click', () => {
      const r = lookUnder(meadow, i);
      meadow = r.meadow;
      $('meadow-say').textContent = r.says;
      draw();
      pop(b, r.egg ? 'is-pop' : 'is-shake');
      sound(r.done ? 'win' : r.egg ? 'gold' : 'tap');
      if (r.done) confetti(70);
      (r.done ? $('meadow-again') : nearest(i))?.focus({ preventScroll: true });
    });
    return b;
  }));
  $('meadow-say').textContent = START;
  draw();
}
// A spot that was looked under can't keep the keyboard's place: it moves to the closest one still open.
const nearest = (i) => [...$('meadow').querySelectorAll('button:not(:disabled)')].sort((a, b) => Math.abs(a.dataset.spot - i) - Math.abs(b.dataset.spot - i))[0];

$('practice').prepend(soundButton());
$('meadow-again').addEventListener('click', () => plant(crypto.getRandomValues(new Uint32Array(1))[0]));
plant(today());
