// Your own contract in the app: reads the guestbook and signs it. The contract's code is in contract/; its address is
// CONFIG.guestbook. Everything a contract sends back was typed by somebody: show it with textContent, never as HTML.

import { ABI } from './guestbook-abi.js'; // made by `npm run contract:build`; never use an ABI read from the chain
import { withLimit } from './koinos.js';

/** The newest messages: [{ signer, message, time }], times in milliseconds. */
export async function readMessages(contract, limit = 10) {
  const { result } = await withLimit(contract.functions.get_latest({ limit }));
  // koilib leaves out some empty fields (text, false, uint32 0), and gives no result at all when everything is empty.
  return (result?.entries ?? []).map((e) => ({ signer: e.signer ?? '', message: e.message ?? '', time: Number(e.time ?? 0) }));
}

export function mountGuestbook({ $, say, address, isAddress, Contract, provider, account, isBusy, sendCalls }) {
  if (!address) return null; // no contract yet: the card stays hidden
  $('guestbook').hidden = false;
  let valid = false;
  try { valid = isAddress(address); } catch { /* not base58 */ }
  if (!valid) {
    say('guestbook-status', 'The guestbook address in config.js has a typo. Copy it again.', 'bad');
    return null;
  }
  const contract = new Contract({ id: address, abi: ABI, provider });

  async function show() {
    let messages;
    try {
      messages = await readMessages(contract);
    } catch {
      $('messages-hint').textContent = 'The messages did not load. Reload the page to try again.';
      return;
    }
    $('messages-hint').textContent = '';
    $('messages').replaceChildren(...messages.map(({ signer, message, time }) => {
      const li = document.createElement('li');
      li.textContent = `${message} (${signer.slice(0, 6)}…${signer.slice(-4)}, ${new Date(time).toLocaleString()})`;
      return li;
    }));
  }

  async function sign() {
    const from = account(); // this call is for this account only, even if the person switches meanwhile
    if (!from || isBusy()) return;
    const message = $('message').value.trim();
    if (!message) return say('guestbook-status', 'Type a message first.', 'bad');
    const ok = await sendCalls({
      statusId: 'guestbook-status',
      from,
      operations: async () => [(await contract.functions.sign({ signer: from, message }, { onlyOperation: true })).operation],
      abis: { [address]: ABI },
      done: 'your message is in the guestbook',
      look: 'Reload the page to see if your message is there before you send it again.',
    });
    if (!ok) return;
    $('message').value = '';
    await show();
  }

  $('sign').addEventListener('click', sign);
  show();
  return { update: () => { $('sign').disabled = isBusy() || !account(); } };
}
