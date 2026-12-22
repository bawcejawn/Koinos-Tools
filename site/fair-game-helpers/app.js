// Fair game helpers: the page. READ ONLY: it never signs or sends anything and never sees a wallet key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// The one chain read (a block id) goes through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { newMoveCode, lockMove, checkMove, revealText, readReveal, pickHeight, rollDice, checkDice, readBlockId } from '../lib/tools/fair-game-helpers/src/fair-game-helpers.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = { height: $('height'), check: $('check'), network: $('network'), status: $('status'), result: $('result') };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (/^\d{1,12}$/.test(params.get('block') ?? '')) ui.height.value = params.get('block');
if (params.get('label')) $('label').value = params.get('label').slice(0, 100);
for (const k of ['sides', 'count']) if (/^\d{1,7}$/.test(params.get(k) ?? '')) $(k).value = params.get(k);

function say(el, text, kind = '') {
  el.textContent = text;
  el.className = kind ? `result ${kind}` : 'result';
}

// ---------- secret moves ----------
$('lock').addEventListener('click', async () => {
  const move = $('move').value;
  try {
    const code = newMoveCode();
    const fingerprint = await lockMove(move, code);
    $('fingerprint').textContent = fingerprint;
    $('reveal').textContent = revealText({ fingerprint, move, code });
    $('locked').hidden = false;
    say($('move-status'), '');
  } catch (e) {
    $('locked').hidden = true;
    say($('move-status'), e.message, 'bad');
  }
});

$('check-move').addEventListener('click', async () => {
  const r = readReveal($('check-text').value);
  try {
    const ok = await checkMove(r.fingerprint, r.move, r.code);
    say($('move-status'), ok ? `✓ Fair: the move "${r.move}" matches the fingerprint posted earlier.` : '✗ Does not match: this is not the move that was locked, or a line was changed.', ok ? 'good' : 'bad');
  } catch (e) {
    say($('move-status'), e.message, 'bad');
  }
});

// ---------- fair dice ----------
$('future').addEventListener('click', async () => {
  $('future').disabled = true;
  say(ui.status, 'Reading the newest block…');
  try {
    const head = await createReader({ network: ui.network.value }).headInfo();
    ui.height.value = String(pickHeight(head.height));
    say(ui.status, `Agree on block ${nice(ui.height.value)} with the other players now. It will exist in about a minute; roll when it is done.`, 'info');
  } catch (e) {
    say(ui.status, plainError(e, 'Could not read the newest block: '), 'bad');
  } finally {
    $('future').disabled = false;
  }
});

async function roll() {
  ui.result.hidden = true;
  const height = ui.height.value.trim();
  if (!/^\d{1,12}$/.test(height)) return say(ui.status, 'Type a block number, or press Pick a future block.', 'bad');
  const options = { sides: Number($('sides').value), count: Number($('count').value), label: $('label').value };
  ui.check.disabled = true;
  say(ui.status, 'Reading the block…');
  try {
    // Check the numbers before any read, so a typo costs no request.
    checkDice(options);
    const b = await readBlockId(createReader({ network: ui.network.value }), height);
    if (!b.ready) {
      return say(ui.status, `Block ${nice(height)} is not done yet: ${nice(String(b.blocksLeft))} blocks to go (about ${Math.ceil(b.blocksLeft * 3 / 60)} min). Try again then.`, 'warn');
    }
    const rolls = await rollDice(b.id, options);
    report(ui.result, {
      items: [
        { value: rolls.join(' · '), label: `${options.count} ${options.count === 1 ? 'die' : 'dice'}, ${options.sides} sides`, tone: 'good' },
        { value: nice(height), label: 'Block' },
      ],
      says: `Anyone gets the same roll from block ${height} and the game name "${options.label}". Block id: ${b.id}`,
      mood: 'info',
      next: [],
    });
    ui.result.hidden = false;
    say(ui.status, '');
  } catch (e) {
    say(ui.status, e.kind ? plainError(e, 'Could not roll: ') : e.message, 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', roll);
if (ui.height.value) roll();

// ---------- three jobs, one at a time ----------
const PARTS = ['game-night', 'secret-moves', 'fair-dice'];
function showPart(id) {
  for (const part of PARTS) $(part).hidden = part !== id;
  for (const b of document.querySelectorAll('[data-show]')) b.setAttribute('aria-pressed', String(b.dataset.show === id));
}
for (const b of document.querySelectorAll('[data-show]')) b.addEventListener('click', () => showPart(b.dataset.show));
if (params.get('block') && !params.get('night')) showPart('fair-dice'); // a shared roll opens its own part
