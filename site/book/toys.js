// Small pretend versions to play with, one per idea. Nothing here touches a wallet or the chain.
import { MANA_MAX, MULTISIG_OWNERS, escrowStep, fairPrice, isLookAlike, manaAfter, multisigReady, raffleWinner } from './logic.js';

function make(tag, attrs = {}, textValue) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else node.setAttribute(k, v);
  }
  if (textValue !== undefined) node.textContent = textValue;
  return node;
}
function button(label, onClick, className = 'toy-btn') {
  const b = make('button', { type: 'button', className }, label);
  b.addEventListener('click', onClick);
  return b;
}
function say(box, message, good = true) {
  box.textContent = message;
  box.className = `toy-say ${good ? 'good' : 'oops'}`;
}

export const TOYS = {
  // The shared notebook: you can add a line, but not rub one out.
  notebook(root) {
    const lines = make('ol', { className: 'toy-notebook' });
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const entries = ['Mia sent Sam 20 KOIN', 'Sam bought flour', 'Lee said hi'];
    let n = 0;
    const add = button('✍️ Write a line', () => {
      lines.append(make('li', {}, entries[n % entries.length]));
      n += 1;
      say(said, 'Written! Everyone can read it now.');
    });
    const erase = button('🧽 Rub one out', () => say(said, lines.children.length ? 'Nope! Nobody can rub out a line. That is why people trust it.' : 'Write a line first!', false), 'toy-btn secondary');
    root.append(make('p', { className: 'toy-title' }, 'Try it: the shared notebook'), make('div', { className: 'toy-row' }), lines, said);
    root.querySelector('.toy-row').append(add, erase);
  },

  // Mana: actions use it, waiting fills it back up.
  mana(root) {
    let mana = 60;
    const meter = make('progress', { max: String(MANA_MAX), value: String(mana), className: 'toy-meter', 'aria-label': 'Mana' });
    const label = make('p', { className: 'toy-big' });
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const show = () => { meter.value = mana; label.textContent = `⚡ Mana: ${mana} of ${MANA_MAX}`; };
    const act = (change, done) => () => {
      const next = manaAfter(mana, change);
      if (next === null) return say(said, 'Not enough Mana! Wait a little. It fills up by itself.', false);
      mana = next;
      show();
      say(said, done);
    };
    const row = make('div', { className: 'toy-row' });
    row.append(button('💸 Send coins (−20)', act(-20, 'Sent! That used some Mana.')),
      button('💱 Swap (−35)', act(-35, 'Swapped! That used more Mana.')),
      button('⏰ Wait an hour (+25)', act(25, 'Mana filled up while you waited. Free!'), 'toy-btn secondary'));
    root.append(make('p', { className: 'toy-title' }, 'Try it: use and refill Mana'), label, meter, row, said);
    show();
  },

  // Allowances: cancel the permissions you no longer want.
  allowance(root) {
    const list = make('ul', { className: 'toy-list' });
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const items = [
      { who: '🎮 Old game', what: 'may spend 500 KOIN', risky: true },
      { who: '🧁 Bakery shop', what: 'may spend 10 KOIN', risky: false },
      { who: '❓ Unknown app', what: 'may spend ALL your KOIN', risky: true },
    ];
    let left = items.filter((i) => i.risky).length;
    for (const item of items) {
      const li = make('li', {});
      li.append(make('span', {}, `${item.who} ${item.what}`), ' ');
      li.append(button('Cancel', (event) => {
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = 'Cancelled ✓';
        li.classList.add('done');
        if (item.risky) left -= 1;
        say(said, left === 0 ? 'Safe! No risky permissions left.' : `${left} risky permission${left === 1 ? '' : 's'} left.`, left === 0);
      }, 'toy-btn small'));
      list.append(li);
    }
    root.append(make('p', { className: 'toy-title' }, 'Try it: cancel the risky permissions'), list, said);
  },

  // Look-alikes: find the real coin.
  lookalike(root) {
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const row = make('div', { className: 'toy-row' });
    for (const name of ['K0IN', 'KOIN', 'KOlN']) {
      row.append(button(name, () => {
        if (name === 'KOIN') say(said, 'Yes! KOIN is the real one. Well spotted!');
        else if (isLookAlike(name, 'KOIN')) say(said, `${name} is a copy: ${name === 'K0IN' ? 'a zero instead of an O' : 'a small L instead of an I'}. Try again!`, false);
      }, 'toy-btn mono'));
    }
    root.append(make('p', { className: 'toy-title' }, 'Try it: tap the real KOIN'), row, said);
  },

  // Escrow: the swap happens only when both are in; a deadline gives everything back.
  escrow(root) {
    let state = {};
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const a = button('Sam puts in 10 BUN', () => step('a'));
    const b = button('Lee puts in 5 KOIN', () => step('b'));
    const t = button('⏰ Time runs out', () => step('timeout'), 'toy-btn secondary');
    const reset = button('Start again', () => { state = {}; for (const x of [a, b, t]) x.disabled = false; say(said, 'The box is empty.'); }, 'toy-btn secondary');
    function step(action) {
      state = escrowStep(state, action);
      a.disabled = state.a || Boolean(state.done);
      b.disabled = state.b || Boolean(state.done);
      t.disabled = Boolean(state.done);
      if (state.done === 'swapped') say(said, '🎉 Both are in, so the swap happened! Sam got 5 KOIN, Lee got 10 BUN.');
      else if (state.done === 'refunded') say(said, 'Time ran out. Everyone got back what they put in. Nobody lost anything.', false);
      else say(said, `${state.a ? 'Sam is in.' : 'Waiting for Sam.'} ${state.b ? 'Lee is in.' : 'Waiting for Lee.'}`);
    }
    const row = make('div', { className: 'toy-row' });
    row.append(a, b, t, reset);
    root.append(make('p', { className: 'toy-title' }, 'Try it: the escrow box'), row, said);
  },

  // Fair sale: the price goes up by a public rule as more are sold.
  fairsale(root) {
    let sold = 0;
    const label = make('p', { className: 'toy-big' });
    const bars = make('div', { className: 'toy-bars', 'aria-hidden': 'true' });
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const show = () => { label.textContent = `Next Bun Coin costs ${fairPrice(sold)} KOIN (${sold} sold)`; };
    const buy = button('🛒 Buy one', () => {
      if (sold >= 8) return say(said, 'Sold out in this demo! Start again to see it from the start.', false);
      const price = fairPrice(sold);
      sold += 1;
      const bar = make('span', { className: `bar h${sold}` });
      bar.title = `${price} KOIN`;
      bars.append(bar);
      show();
      say(said, `Bought for ${price} KOIN. The next one costs 1 more. Same rule for everyone.`);
    });
    const sell = button('↩️ Sell one back', () => {
      if (sold === 0) return say(said, 'Nothing to sell back yet.', false);
      sold -= 1;
      bars.lastElementChild?.remove();
      show();
      say(said, `Sold back for ${fairPrice(sold)} KOIN. The price stepped down again.`);
    }, 'toy-btn secondary');
    const row = make('div', { className: 'toy-row' });
    row.append(buy, sell);
    root.append(make('p', { className: 'toy-title' }, 'Try it: a price that rises as it sells'), label, bars, row, said);
    show();
  },

  // Multisig: 2 of 3 keys must agree.
  multisig(root) {
    const approvals = new Set();
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const row = make('div', { className: 'toy-row' });
    for (const who of MULTISIG_OWNERS) {
      row.append(button(`🔑 ${who} agrees`, (event) => {
        approvals.add(who);
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = `✓ ${who} agreed`;
        if (multisigReady(approvals)) {
          for (const b of row.querySelectorAll('button')) b.disabled = true;
          say(said, `${approvals.size} of 3 agreed, so 50 KOIN was sent to the flour shop!`);
        } else say(said, `${approvals.size} of 3 agreed. One more needed.`, false);
      }));
    }
    root.append(make('p', { className: 'toy-title' }, 'Try it: send 50 KOIN from the bakery wallet'), row, said);
  },

  // Raffle: a block nobody knew yet picks the winner, and anyone can check the sum.
  raffle(root) {
    const entries = ['Ana', 'Lee', 'Mia', 'Jo', 'Kim'];
    const list = make('ol', { className: 'toy-entries', start: '0' });
    for (const e of entries) list.append(make('li', {}, e));
    const said = make('p', { className: 'toy-say', 'aria-live': 'polite' });
    const draw = button('🎲 Wait for the next block', () => {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      const id = [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('');
      const { number, index, winner } = raffleWinner(id, entries);
      for (const [i, li] of [...list.children].entries()) li.classList.toggle('win', i === index);
      say(said, `New block 0x…${id.slice(-4)} = ${number}. ${number} ÷ ${entries.length} leaves ${index}, so number ${index} wins: ${winner}! 🎂 Anyone can do this sum and get the same answer.`);
    });
    root.append(make('p', { className: 'toy-title' }, 'Try it: a pretend draw (people are numbered from 0)'), list, draw, said);
  },
};
