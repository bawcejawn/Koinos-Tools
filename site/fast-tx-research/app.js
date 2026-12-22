// Faster back-to-back transactions: the page. A drawing of what we measured: the same sends, once waiting for a
// block each time and once back to back. No network, no wallet, nothing is sent.

import { BLOCK_SECONDS, WAITING_LIMIT, race } from '../lib/tools/fast-tx-research/src/replay.js';

const $ = (id) => document.getElementById(id);
const SHOW_SECONDS = 4; // the drawing takes about this long, however many are sent
const still = matchMedia('(prefers-reduced-motion: reduce)');
let running = 0;

// The blocks made so far, each with one dot per send in it.
function draw(side, lane, seconds) {
  const now = Math.min(seconds, lane.seconds);
  $(`${side}-clock`).textContent = `${Math.floor(now)} s`;
  const made = Math.floor(now / BLOCK_SECONDS);
  const box = $(`${side}-blocks`);
  while (box.childElementCount < made) {
    const block = document.createElement('span');
    block.className = 'race-block';
    const height = box.childElementCount + 1;
    for (const at of lane.blocks) {
      if (at !== height) continue;
      const dot = document.createElement('span');
      dot.className = 'race-dot';
      block.append(dot);
    }
    box.append(block);
  }
}

function start(count) {
  const mine = running += 1;
  const { waiting, together } = race(count);
  $('waiting-blocks').replaceChildren();
  $('together-blocks').replaceChildren();
  $('race-says').textContent = `Sending ${count}…`;
  const began = performance.now();
  const step = () => {
    if (mine !== running) return; // another button was pressed
    const seconds = still.matches ? waiting.seconds : ((performance.now() - began) / 1000 / SHOW_SECONDS) * waiting.seconds;
    draw('waiting', waiting, seconds);
    draw('together', together, seconds);
    if (seconds < waiting.seconds) { requestAnimationFrame(step); return; }
    const blocks = together.blocks.at(-1);
    $('race-says').textContent = `${count} sends: about ${waiting.seconds} seconds when you wait, about ${together.seconds} when you don’t.`
      + (blocks > 1 ? ` At most ${WAITING_LIMIT} may wait at once, so ${count} need ${blocks} blocks.` : ' All in one block.');
  };
  step();
}

for (const b of document.querySelectorAll('[data-sends]')) b.addEventListener('click', () => start(Number(b.dataset.sends)));
