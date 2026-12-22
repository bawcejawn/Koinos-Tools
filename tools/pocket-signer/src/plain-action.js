// One plain sentence for each action in the "Check before you sign" box (scoreboard, 2026-12-22): "Swap 1 KOIN for
// at least 0.00004242 UP, on A Few Pools. The coins go to you." instead of raw fields.
//
// SECURITY: nothing here trusts what a page or the chain says about itself.
//  - A place ("on A Few Pools") is named only from PLACES below, matched by the contract's exact address on mainnet,
//    never from the page's name, a contract's own name or a description from the chain.
//  - A token's symbol and decimal point come only from this site's checked token list, matched by address. A token
//    that is not on it keeps its raw number and is called "a token we do not know".
//  - The arguments must come from a checked description (the explainer's own reading: op.args exists only then).
//    Anything we cannot put into words gives no sentence, and the box then opens "Every detail" by itself.
//  - A receiver that is not the open wallet is said in the sentence and flagged, so the box shows it in red.

export const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
export const PLACES = Object.freeze({ [AFP_POOL]: 'A Few Pools' });

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const AMOUNT = /^\d{1,20}$/;
const SYMBOL = /^[A-Za-z0-9.]{1,12}$/;

/** address -> { symbol, decimals } from the checked token list (only entries that look right). */
export function checkedTokens(list) {
  const out = new Map();
  for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
    if (!ADDRESS.test(String(t?.address ?? '')) || !SYMBOL.test(String(t?.symbol ?? ''))) continue;
    if (!Number.isInteger(t.decimals) || t.decimals < 0 || t.decimals > 18) continue;
    if (out.has(t.address)) continue; // the first entry wins; a list never names one address twice
    out.set(t.address, { symbol: t.symbol, decimals: t.decimals });
  }
  return out;
}

export function formatUnits(raw, decimals) {
  const v = BigInt(raw);
  if (decimals === 0) return v.toLocaleString('en-US');
  const base = 10n ** BigInt(decimals);
  const whole = (v / base).toLocaleString('en-US');
  const frac = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

function argsOf(op) {
  if (!Array.isArray(op?.args)) return null;
  const a = Object.create(null);
  for (const { name, value } of op.args) a[String(name)] = String(value ?? '');
  return a;
}

/**
 * The sentence for one action, or null when we cannot say it plainly.
 * Returns { text, flags: [{ level, text }] } (flags: things to show in red, such as another receiver).
 */
export function plainAction(op, { me, tokens, network }) {
  if (network !== 'mainnet' || op?.kind !== 'call' || !op.method) return null;
  const a = argsOf(op);
  if (!a) return null;
  const flags = [];
  const unknown = new Set();
  const amount = (raw, token) => {
    if (!AMOUNT.test(raw) || !ADDRESS.test(token)) throw new Error('unreadable');
    const t = tokens.get(token);
    if (!t) {
      unknown.add(token);
      return `${raw} (raw units) of a token we do not know (${token})`;
    }
    return `${formatUnits(raw, t.decimals)} ${t.symbol}`;
  };
  const who = (addr) => {
    if (!ADDRESS.test(addr)) throw new Error('unreadable');
    return addr === me ? 'you' : addr;
  };
  const goesTo = (addr, what) => {
    if (!ADDRESS.test(addr)) throw new Error('unreadable');
    if (addr === me) return `The ${what} go to you.`;
    flags.push({ level: 'danger', text: `The ${what} go to ${addr}, not to your wallet.` });
    return `The ${what} go to ${addr}, NOT to your wallet.`;
  };
  const fromMe = (addr) => {
    if (!ADDRESS.test(addr)) throw new Error('unreadable');
    if (addr !== me) flags.push({ level: 'danger', text: `The coins come from ${addr}, not from your wallet.` });
  };
  try {
    let text = null;
    const place = PLACES[op.contract];
    if (tokens.has(op.contract) && ['transfer', 'approve'].includes(op.method)) {
      if (op.method === 'transfer') {
        fromMe(a.from);
        text = `Send ${amount(a.value, op.contract)} to ${who(a.to)}${a.from === me ? '' : `, from ${who(a.from)}`}.`;
      } else {
        fromMe(a.owner);
        text = BigInt(a.value) === 0n
          ? `Take away ${who(a.spender)}'s right to spend your ${tokens.get(op.contract).symbol}.`
          : `Allow ${who(a.spender)} to spend up to ${amount(a.value, op.contract)} from your wallet, without asking again.`;
      }
    } else if (place && op.method === 'swap') {
      fromMe(a.from);
      text = `Swap ${amount(a.amount_in, a.token_in)} for at least ${amount(a.min_out, a.token_out)}, on ${place}. ${goesTo(a.receiver, 'coins')}`;
    } else if (place && op.method === 'swap_exact_out') {
      fromMe(a.from);
      text = `Swap at most ${amount(a.max_in, a.token_in)} for exactly ${amount(a.amount_out, a.token_out)}, on ${place}. ${goesTo(a.receiver, 'coins')}`;
    } else if (place && op.method === 'add_liquidity') {
      fromMe(a.from);
      text = `Add ${amount(a.amount_a, a.token_a)} and ${amount(a.amount_b, a.token_b)} to a pool on ${place} (it uses them in the pool's ratio; any extra stays with you). ${goesTo(a.shares_to, 'pool shares')}`;
    } else if (place && op.method === 'remove_liquidity') {
      fromMe(a.from);
      if (!AMOUNT.test(a.shares)) return null;
      text = `Take your coins out of a pool on ${place}: ${a.shares} pool shares, for at least ${amount(a.min_a, a.token_a)} and ${amount(a.min_b, a.token_b)}. ${goesTo(a.from, 'coins')}`;
    }
    if (!text) return null;
    for (const t of unknown) flags.push({ level: 'warning', text: `We do not know the token ${t}: its amount is shown in raw units, not as coins.` });
    return { text, flags };
  } catch {
    return null;
  }
}

/** Every action's sentence; `all` is false when one of them could not be put into words. */
export function plainActions(operations, ctx) {
  const lines = operations.map((op) => plainAction(op, ctx));
  return { lines, all: lines.length > 0 && lines.every(Boolean) };
}
