// "Check my local chain": reads the head block from the node on this computer.
// Read-only: it never sends a transaction and never talks to any server but 127.0.0.1.
import { describeHead } from './status.js';

const RPC = 'http://127.0.0.1:8280';
const button = document.getElementById('check');
const result = document.getElementById('result');

function show(ok, text) {
  result.replaceChildren();
  const span = document.createElement('span');
  span.className = ok ? 'ok' : 'bad';
  span.textContent = text; // textContent: nothing from the node is ever treated as HTML
  result.append(span);
}

button.addEventListener('click', async () => {
  show(true, 'Checking…');
  try {
    const call = async (method) => {
      const response = await fetch(RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }),
        signal: AbortSignal.timeout(5000),
      });
      return response.json();
    };
    const [head, chain] = await Promise.all([call('chain.get_head_info'), call('chain.get_chain_id')]);
    const status = describeHead(head, chain);
    show(status.ok, status.text);
  } catch {
    show(false, 'No local chain found at 127.0.0.1:8280. Start it: open install-koinos-test-chain.cmd from your Downloads folder (the steps above) and wait for Ready. ' +
      'If it is running, your browser may be blocking pages from reading your own computer; that is fine, the window itself says "Ready."');
  }
});
