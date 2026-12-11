// "More about this address" (Carl, 2026-12-11): after a check, the tools that fit what the address is.
// A plain wallet gets the wallet tools; a contract gets the contract tools; a token also gets the token tools.
// Pure: no network. Each entry is { page, param, text }; the page builds the link (?<param>=<address>).

const WALLET = [
  { page: 'wallet-scanner', param: 'address', text: 'Full safety scan' },
  { page: 'wallet-history', param: 'address', text: 'Its history' },
  { page: 'portfolio', param: 'address', text: 'What it holds' },
  { page: 'allowances', param: 'address', text: 'Who may spend its tokens' },
];
const CONTRACT = [
  { page: 'contract-safety', param: 'address', text: 'Contract safety check' },
  { page: 'known-contracts', param: 'q', text: 'Known contracts list' },
  { page: 'wallet-history', param: 'address', text: 'Its history' },
];
const TOKEN = [
  { page: 'token-report-card', param: 'token', text: 'Token report card' },
  { page: 'token-holders', param: 'token', text: 'Holders and supply' },
];

/** The tools for an address, from checkAddress's facts: wallet, contract, or token (listed, or any contract may be one). */
export function relatedTools(facts) {
  const c = facts?.contract;
  if (c && !c.error && c.isContract) {
    const token = facts.token ? TOKEN : [];
    // An unlisted contract may still be a token: the report card says so plainly if it is not one.
    const maybe = facts.token ? [] : [{ ...TOKEN[0], text: 'If it is a token: its report card' }];
    return [...token, ...CONTRACT, ...maybe];
  }
  if (c && !c.error) return WALLET;
  return [...WALLET.slice(0, 2), CONTRACT[0]]; // could not tell: the safe first steps for either
}
