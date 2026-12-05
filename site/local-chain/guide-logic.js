// Pure helpers for the guide page. Shared with the tests (no DOM here).

const BASE58 = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// The fund command for an address. Anything that is not address-shaped gives the placeholder,
// so nothing a user pastes can turn into extra PowerShell commands.
export function fundCommand(address) {
  const text = String(address ?? '').trim();
  const shown = BASE58.test(text) ? text : 'YOUR_ADDRESS';
  return `node $HOME\\Koinos-Tools\\tools\\local-chain\\src\\cli.js fund ${shown}`;
}

// Index of the tab to select after a key press, or null when the key does nothing.
export function nextTab(current, count, key) {
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
