// "Try it" on the transaction preview page: shows the same box an app's users see, for a pasted
// transaction or an example. Nothing is signed or sent: there is no wallet on this page.
// Text only: everything shown is set with textContent.

const $ = (id) => document.getElementById(id);
const ui = { input: $('input'), show: $('show'), status: $('status'), examples: $('examples') };

function say(text, kind = '') {
  const span = document.createElement('span');
  span.className = kind;
  span.textContent = text;
  ui.status.replaceChildren(span);
}

async function show(transaction, node) {
  say('The box is open…');
  try {
    const go = await window.KoinosTxPreview.preview(transaction, node === undefined ? {} : { node });
    if (go) say('You pressed Continue. In an app, your wallet would open now to ask you. Nothing was signed or sent here.', 'ok');
    else say('You pressed Cancel. In an app, the transaction stops here: nothing is signed or sent.', 'ok');
  } catch (error) {
    say(`Could not show it: ${String(error?.message ?? error).slice(0, 300)}`, 'bad');
  }
}

ui.show.addEventListener('click', () => {
  let tx;
  try {
    tx = JSON.parse(ui.input.value);
    if (tx && typeof tx === 'object' && tx.transaction && typeof tx.transaction === 'object') tx = tx.transaction;
    if (!tx || !Array.isArray(tx.operations) || !tx.operations.length) throw new Error('no operations');
  } catch {
    say('Paste a transaction as JSON first (it has "operations"), or click an example.', 'bad');
    return;
  }
  show(tx);
});

// The explainer's examples (made-up addresses), shown without reading the chain.
(async () => {
  try {
    const res = await fetch('../tx-explainer/examples.json', { cache: 'no-cache' });
    const { examples } = await res.json();
    for (const e of examples) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = ui.examples.childElementCount ? 'secondary' : ''; // the first one stands out
      b.textContent = String(e.label);
      b.addEventListener('click', () => {
        ui.input.value = JSON.stringify(e.transaction, null, 2);
        show(e.transaction, 'none');
      });
      ui.examples.append(b, ' ');
    }
  } catch {
    ui.examples.textContent = '(examples could not be loaded)';
  }
})();
