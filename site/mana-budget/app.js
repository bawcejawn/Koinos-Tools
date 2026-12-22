// Mana budget helper: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { manaBudget, budgetText, refillEveryMs, formatWait } from '../lib/tools/mana-budget/src/mana-budget.js';
import { parseAmount } from '../lib/tools/mana-calculator/src/mana.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), cost: $('cost'), action: $('action'), check: $('check'), network: $('network'), status: $('status'), result: $('result') };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);
if (/^[\d.]{1,14}$/.test(params.get('cost') ?? '')) ui.cost.value = params.get('cost');
if (params.get('cost')) $('cost-box').open = true;

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

async function check() {
  const address = ui.address.value.trim();
  ui.result.hidden = true;
  if (!address) return say('Paste a Koinos address first, or press Connect wallet.', 'bad');
  ui.check.disabled = true;
  let cost;
  try {
    cost = parseAmount(ui.cost.value);
    if (cost <= 0n) throw new Error('The Mana one action uses must be more than 0.');
  } catch (e) {
    ui.check.disabled = false;
    $('cost-box').open = true; // where the wrong number is
    return say(e.message, 'bad');
  }
  say('Reading the chain…');
  try {
    const b = await manaBudget(createReader({ network: ui.network.value }), address, { cost });
    const every = refillEveryMs(b);
    report(ui.result, {
      items: [
        { value: nice(String(b.left)), label: `${ui.action.value}s you can make now`, tone: b.left > 0 ? 'good' : 'warn' },
        { value: nice(String(b.perDay)), label: 'a day, for ever, from the refill' },
        { value: every === null ? '–' : formatWait(every), label: 'for 1 more to come back' },
        { value: nice(formatUnits(b.now, 8)), label: 'Mana now' },
      ],
      says: budgetText(b, { action: ui.action.value }),
      mood: b.left > 0 ? 'good' : 'warn',
      next: [{ label: 'See the full Mana picture', href: `../mana-calculator/?address=${encodeURIComponent(address)}` }],
    });
    ui.result.hidden = false;
    say('');
  } catch (e) {
    say(plainError(e, 'Could not check: '), 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', check);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
if (params.get('address')) check();
