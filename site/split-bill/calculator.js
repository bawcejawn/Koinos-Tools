// Split the bill, plain calculator (item 166): any money, no wallet, no link, nothing read or sent. The one KOIN
// button only copies the shares into the "Split a bill" form below, where a person still checks everything.
// Every text is set with textContent.
import { splitPlain } from '../lib/tools/split-bill/src/calculator.js';

const $ = (id) => document.getElementById(id);
let last = null;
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
$('calc-go').addEventListener('click', () => { pressed = true; work(); });
$('calc-koin').addEventListener('click', () => {
  if (!last) return;
  // Amounts are copied as typed (the KOIN form checks them again); the person adds who gets paid and presses Split it.
  $('total').value = last.total.replace(/,/g, '');
  $('people').value = last.shares.map((s) => `${s.who}: ${s.amount.replace(/,/g, '')}`).join('\n');
  $('people').dispatchEvent(new Event('input', { bubbles: true }));
  $('make').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('to').focus({ preventScroll: true });
});
