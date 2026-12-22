// A way out when Kondor never answers a signing request, for example when its window was closed halfway. Used by
// walletSigner() in wallet.js, so every page that signs has it. After a few seconds a small bar offers "Stop waiting";
// the page then gets a plain error, stops waiting and can be used again.
// Nothing here signs, sends or reads anything. An answer that comes after Stop is dropped, so a page never sends it.

export const BAR_AFTER_MS = 5000;
// WALLET_SAID_NO and saidNoIn (tools/koilib-fixes/src/mana.js) know the first words: pages then say "Stopped waiting",
// never "You said no", and add the note about the signed test copy when the free test run came before (audit AB-006).
export const STOPPED = 'Stopped waiting for Kondor. If its window is still open, close it, then try again.';

function showBar(stop) {
  const bar = document.createElement('div');
  bar.id = 'kondor-sign-wait';
  bar.className = 'pocket-wait';
  bar.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = 'Waiting for Kondor. If you closed its window, stop here and try again. ';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = 'Stop waiting';
  button.addEventListener('click', stop);
  bar.append(text, button);
  document.getElementById(bar.id)?.remove();
  document.body.append(bar);
  return () => bar.remove();
}

/** Resolves like `answer`, unless the person presses Stop waiting first. show: draws the bar, returns its remover. */
export function orStop(answer, { afterMs = BAR_AFTER_MS, show = showBar } = {}) {
  return new Promise((yes, no) => {
    let hide = () => {};
    const timer = setTimeout(() => { hide = show(() => { hide(); no(new Error(STOPPED)); }); }, afterMs);
    const end = (then) => (value) => { clearTimeout(timer); hide(); then(value); };
    Promise.resolve(answer).then(end(yes), end(no));
  });
}

/** Kondor's signer, the same in every way, except that waiting for its answer can be stopped. */
export function stoppable(signer) {
  const out = Object.assign(Object.create(signer), signer);
  for (const name of ['signTransaction', 'signMessage']) {
    if (typeof signer[name] === 'function') out[name] = (...args) => orStop(signer[name](...args));
  }
  return out;
}
