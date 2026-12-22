// Split the bill, plain calculator (item 166): any money, no wallet, no link, nothing sent. The one KOIN button
// copies the shares into the "Split a bill" form below, where a person still checks everything; for dollar amounts
// it first reads the KOIN price (the only thing read here, and only on that press).
// Every text is set with textContent.
import { koinPriceLine, sharesInKoin, splitPlain } from '../lib/tools/split-bill/src/calculator.js';
import { readKoinUsd } from '../lib/tools/koin-usd-price/src/price.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
let last = null;
// The line about the KOIN price is only true for the amounts it filled in.
const dropNote = () => { $('koin-note').hidden = true; };
let pressed = false; // after the first Work it out, sums update as the person types

function work() {
  const status = $('calc-status');
  try {
    last = splitPlain({ total: $('calc-total').value, tip: $('calc-tip').value, people: $('calc-people').value });
    const items = last.shares.map((s) => {
      const li = document.createElement('li');
      const who = document.createElement('strong');
      who.textContent = s.who;
      li.append(who, ` pays ${s.amount}`);
      return li;
    });
    $('calc-shares').replaceChildren(...items);
    $('calc-sum').textContent = `Bill ${last.subtotal} + tip ${last.tip} = ${last.total}. The shares add up to exactly ${last.total}.`;
    $('calc-result').hidden = false;
    status.textContent = '';
    status.className = 'result';
  } catch (e) {
    last = null;
    $('calc-result').hidden = true;
    status.textContent = e.message;
    status.className = 'result bad';
  }
}

for (const id of ['calc-total', 'calc-tip', 'calc-people']) $(id).addEventListener('input', () => { if (pressed) work(); });
for (const id of ['total', 'people', 'token-pick', 'calc-total', 'calc-tip', 'calc-people', 'calc-money']) $(id).addEventListener('input', dropNote);
$('calc-go').addEventListener('click', () => { pressed = true; work(); });
$('calc-koin').addEventListener('click', async () => {
  if (!last) return;
  const split = last;
  const note = $('calc-koin-status');
  $('calc-koin').disabled = true;
  try {
    let koin = { total: split.total.replace(/,/g, ''), shares: split.shares.map((s) => ({ who: s.who, amount: s.amount.replace(/,/g, '') })) };
    let said = 'The shares are filled in below as KOIN. Add who gets paid back, then press Split it.';
    if ($('calc-money').value === 'usd') {
      // 86.40 dollars is not 86.40 KOIN: the shares are changed at the KOIN price of this moment.
      note.className = 'result';
      note.textContent = 'Reading the KOIN price…';
      const { price, thin } = await readKoinUsd({ url: 'https://api.koinos.io' });
      if (last !== split) throw new Error('The bill changed while the price was read. Press the button again.');
      koin = sharesInKoin(split, price);
      said = koinPriceLine(split, koin, price, thin);
    }
    // Amounts are copied as text (the KOIN form checks them again); nothing is sent.
    $('token-pick').value = 'KOIN';
    $('token-pick').dispatchEvent(new Event('change', { bubbles: true }));
    $('total').value = koin.total;
    $('people').value = koin.shares.map((s) => `${s.who}: ${s.amount}`).join('\n');
    $('people').dispatchEvent(new Event('input', { bubbles: true }));
    note.className = 'result ok';
    note.textContent = said;
    $('koin-note').textContent = said;
    $('koin-note').hidden = false;
    $('make').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('to').focus({ preventScroll: true });
  } catch (e) {
    note.className = 'result bad';
    note.textContent = plainError(e);
  } finally {
    $('calc-koin').disabled = false;
  }
});
