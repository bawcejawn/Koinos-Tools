// Connect button kit: the live demo. The button is the kit's own (mountConnectButton); on this site it asks the
// wallet through the shared wallet spot (kondorAccounts from assets/wallet.js), as every page here must.
// It only gets the public address. Nothing is signed, sent or kept by the demo; everything is shown as text.

import { explain, mountConnectButton } from '../lib/tools/connect-button-kit/src/connect-button-kit.js';
import { kondorAccounts } from '../assets/wallet.js';

const status = document.getElementById('status');
const params = new URLSearchParams(location.search);
// ?wait=N (1-30 seconds) lets a tester see the "did not answer" line sooner.
const wait = /^\d{1,2}$/.test(params.get('wait') ?? '') ? Math.min(30, Math.max(1, Number(params.get('wait')))) * 1000 : undefined;

mountConnectButton(document.getElementById('demo'), {
  ask: () => kondorAccounts(),
  waitMs: wait,
  onConnect: (address, accounts) => {
    status.textContent = `Your app now has the address ${address}${accounts.length > 1 ? ` (and ${accounts.length - 1} more the wallet shared)` : ''}. That is all it gets: no key.`;
    status.className = 'result good';
  },
  onDisconnect: () => {
    status.textContent = '';
    status.className = 'result';
  },
});

// Every ending as a small picture of the button, with the kit's own words for it (nothing here can be pressed).
const ENDINGS = [
  ['connected', 'It worked', '1Abc…xyz ✓'],
  ['slow', 'No Kondor here', 'Connect wallet'],
  ['refused', 'They pressed No', 'Connect wallet'],
  ['cancelled', 'They changed their mind', 'Connect wallet'],
];
document.getElementById('endings').replaceChildren(...ENDINGS.map(([reason, title, button]) => {
  const card = document.createElement('figure');
  card.className = `ending is-${explain(reason).tone}`;
  const name = document.createElement('figcaption');
  name.textContent = title;
  const face = document.createElement('span');
  face.className = 'ending-button';
  face.textContent = button;
  const says = document.createElement('p');
  says.textContent = explain(reason).words;
  card.append(name, face, says);
  return card;
}));
