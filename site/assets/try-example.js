// "Try an example" (upgrade pass, 2026-12-11): pages whose address box fills from the wallet get one button
// that shows the tool working on a public example, so nobody needs a wallet just to see what a page does.
//  - <input data-wallet-fill="koinos" data-wallet-run="<button id>">: the example wallet below.
//  - <input data-example="<value>" data-example-run="<button id>" data-example-label="...">: a page's own example.
// Pages that already have their own example buttons ([data-demo], [data-try], .examples) get nothing extra.
// Loaded by shell.js only when such a box exists. Text only; values are fixed public addresses, never typed in.

// The Koinos Tools tip jar (donate.koinos in site/tools.json): a public wallet with real history.
export const EXAMPLE_WALLET = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const ID = /^[A-Za-z][\w-]{0,40}$/;
const VALUE = /^[1-9A-HJ-NP-Za-km-z@.\w-]{1,80}$/;

export function tryTargets(doc = document) {
  if (doc.querySelector('[data-demo], [data-try], .examples, #example-fix')) return [];
  const out = [];
  for (const input of doc.querySelectorAll('input[data-example], textarea[data-example]')) {
    const run = input.dataset.exampleRun;
    if (VALUE.test(input.dataset.example ?? '') && ID.test(run ?? '')) out.push({ input, value: input.dataset.example, run, label: input.dataset.exampleLabel || 'Try an example', ask: 'Just looking? ' });
  }
  if (!out.length) {
    const input = doc.querySelector('input[data-wallet-fill="koinos"][data-wallet-run]:not([data-wallet-run-needs]), textarea[data-wallet-fill="koinos"][data-wallet-run]:not([data-wallet-run-needs])');
    if (input && ID.test(input.dataset.walletRun)) out.push({ input, value: EXAMPLE_WALLET, run: input.dataset.walletRun, label: 'Try an example wallet', ask: 'No wallet handy? ' });
  }
  return out;
}

export function startTryExample(doc = document) {
  for (const t of tryTargets(doc)) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'secondary copy-small try-example';
    button.textContent = t.label;
    button.addEventListener('click', () => {
      t.input.value = t.value;
      t.input.dispatchEvent(new Event('input', { bubbles: true }));
      t.input.dispatchEvent(new Event('change', { bubbles: true }));
      doc.getElementById(t.run)?.click();
    });
    const line = doc.createElement('p');
    line.className = 'hint try-line';
    line.append(t.ask, button);
    (t.input.closest('.form') ?? t.input.parentElement).after(line);
  }
}
