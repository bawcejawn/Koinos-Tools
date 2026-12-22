// Boss raid practice: a boss that lives only in this browser, so anyone can try a hit with no wallet. The damage rule is
// the real raid's (tools/boss-raid/src/practice.js). Nothing is read from a node, signed or sent. Text only.

import { HITS_A_DAY, MAX_HIT, STORE_KEY, bossAt, hitsLeft, practiceHit, readPractice, shareLine, trophies } from '../lib/tools/boss-raid/src/practice.js';
import { dayOf } from '../lib/tools/boss-raid/src/boss-raid.js';
import { calm, confetti, pop, shareButton, sound, soundButton, untilTomorrow } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const n = (v) => v.toLocaleString('en-US');
const randomId = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
const wait = (ms) => new Promise((r) => { setTimeout(r, calm() ? 0 : ms); });

function load() {
  try { return readPractice(localStorage.getItem(STORE_KEY)); } catch { return readPractice(null); }
}
function save(p) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch { /* private mode: nothing kept */ }
}
let practice = load();
let busy = false;

function draw() {
  const boss = bossAt(practice.round);
  const left = hitsLeft(practice, dayOf(Date.now()));
  $('practice-boss').textContent = boss.icon;
  $('practice-name').textContent = `Boss ${practice.round}: ${boss.name}`;
  $('practice-bar').style.width = `${(practice.left / boss.health) * 100}%`;
  $('practice-health').textContent = `❤️ ${n(practice.left)} of ${n(boss.health)}`;
  $('practice-left').textContent = left
    ? `${'⚔️'.repeat(left)} ${left} practice hit${left === 1 ? '' : 's'} left today`
    : `Your arm needs a rest. ${HITS_A_DAY} new hits in ${untilTomorrow(Date.now())}.`;
  $('practice-hit').disabled = busy || left === 0;
  const won = trophies(practice.round);
  $('practice-shelf').hidden = !won.icons;
  $('practice-shelf').textContent = `🏆 Bosses you beat: ${won.icons}${won.more ? ` and ${n(won.more)} more` : ''}`;
  $('practice-share').hidden = !practice.log.length;
  $('practice-log').textContent = practice.log.length ? `Your last hits: ${practice.log.map(n).join(', ')} · best ${n(practice.best)}` : '';
}

$('practice-hit').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('practice-hit').disabled = true;
  $('practice-say').textContent = 'Aiming…';
  $('practice-damage').textContent = '';
  try {
    const aim = randomId();
    sound('tick');
    await wait(700); // the real raid waits for two blocks: first the aim, then the hit
    const before = bossAt(practice.round);
    const r = await practiceHit(practice, dayOf(Date.now()), aim, randomId());
    practice = r.practice;
    save(practice);
    $('practice-damage').textContent = `-${n(r.damage)}`;
    pop($('practice-damage'), 'is-up');
    pop($('practice-boss'), 'is-shake');
    sound('hit');
    if (r.slain) {
      $('practice-bar').style.width = '0%';
      $('practice-health').textContent = '❤️ 0';
      $('practice-say').textContent = `You slayed ${before.name}! ${bossAt(practice.round).name} is coming…`;
      confetti(90);
      sound('win');
      await wait(1600);
    } else {
      $('practice-say').textContent = r.damage > MAX_HIT * 0.9 ? `${n(r.damage)}! What a hit!` : r.damage < MAX_HIT * 0.1 ? `Only ${n(r.damage)}. The blocks were not on your side.` : `You hit ${before.name} for ${n(r.damage)}.`;
    }
  } catch (e) {
    $('practice-say').textContent = e.message;
  }
  busy = false;
  draw();
});

$('practice').prepend(soundButton());
$('practice-share').append(...[shareButton(() => shareLine(practice))].filter(Boolean));
draw();
