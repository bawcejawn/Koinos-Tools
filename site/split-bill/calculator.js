// Split the bill, plain calculator (item 166): any money, no wallet, no link, nothing sent. The one KOIN button
// copies the shares into the "Split a bill" form below, where a person still checks everything; for dollar amounts
// it first reads the KOIN price (the only thing read here, and only on that press), or uses the price the person typed
// when the pools can't give one in real dollars (koin-usd-price/src/dollars.js).
// Every text is set with textContent.
import { koinPriceLine, priceBothWays, sharesInKoin, splitPlain, typedPrice } from '../lib/tools/split-bill/src/calculator.js';
import { readKoinUsd } from '../lib/tools/koin-usd-price/src/price.js';
import { DOLLARS_OK, NO_DOLLARS_WHY } from '../lib/tools/koin-usd-price/src/dollars.js';
import { plainError } from '../assets/errors.js';
import { anyTyped, live } from '../assets/live.js';

const $ = (id) => document.getElementById(id);
let last = null;
// The line about the KOIN price is only true for the amounts it filled in.
const dropNote = () => { $('koin-note').hidden = true; };
// The bill or the price changed after the KOIN form was filled in: those amounts are old, so say so.
let filled = false;
const nowOld = () => {
  const note = $('calc-koin-status');
  note.className = 'result';
  note.textContent = filled ? 'Something changed. The KOIN amounts in the form below are from before: press the button again.' : '';
};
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

// Each share beside the form while the person types; the button makes it final and offers KOIN.
live($('calc-form'), $('look'), () => {
  const typed = anyTyped('calc-total', 'calc-tip', 'calc-people');
  const bill = typed ? { total: $('calc-total').value, tip: $('calc-tip').value, people: $('calc-people').value }
    : { total: '86.40', tip: '15', people: 'Sam\nLee\nAna: 30' };
  let split = null;
  try {
    split = splitPlain(bill);
  } catch {
    // half typed: the shares show once the numbers add up
  }
  $('look-big').textContent = split ? `${split.total} in all` : 'Keep typing…';
  $('look-sum').textContent = split ? `Bill ${split.subtotal}, tip ${split.tip}` : 'Type the total and how many people.';
  $('look-shares').replaceChildren(...(split?.shares ?? []).map((s) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('strong'), { textContent: s.who }), Object.assign(document.createElement('span'), { textContent: s.amount }));
    return li;
  }));
  return typed;
});

for (const id of ['calc-total', 'calc-tip', 'calc-people']) $(id).addEventListener('input', () => { if (pressed) work(); });
// No dollar price to trust: the people paying agree on one, and type it here.
$('calc-price-why').textContent = `We can't fill this in for you. ${NO_DOLLARS_WHY}`;
const askPrice = () => { $('calc-price-row').hidden = DOLLARS_OK || $('calc-money').value !== 'usd'; };
$('calc-money').addEventListener('input', askPrice);
askPrice();
for (const id of ['total', 'people', 'token-pick', 'calc-total', 'calc-tip', 'calc-people', 'calc-money', 'calc-price']) $(id).addEventListener('input', dropNote);
for (const id of ['calc-total', 'calc-tip', 'calc-people', 'calc-money', 'calc-price']) $(id).addEventListener('input', nowOld);
$('calc-price').addEventListener('input', () => {
  let ways = '';
  try { ways = priceBothWays(typedPrice($('calc-price').value)); } catch { /* half typed: the button says what is wrong */ }
  $('calc-price-ways').textContent = ways;
});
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
      // 86.40 dollars is not 86.40 KOIN: the shares are changed at the price they typed, or the KOIN price of this moment.
      let price;
      let thin = false;
      if (DOLLARS_OK) {
        note.className = 'result';
        note.textContent = 'Reading the KOIN price…';
        ({ dollars: price, thin } = await readKoinUsd({ url: 'https://api.koinos.io' }));
        if (last !== split) throw new Error('The bill changed while the price was read. Press the button again.');
      } else {
        price = typedPrice($('calc-price').value);
      }
      koin = sharesInKoin(split, price);
      said = koinPriceLine(split, koin, price, { thin, typed: !DOLLARS_OK });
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
    filled = true;
    $('koin-bill').open = true;
    $('make').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('to').focus({ preventScroll: true });
  } catch (e) {
    note.className = 'result bad';
    note.textContent = plainError(e);
  } finally {
    $('calc-koin').disabled = false;
  }
});
