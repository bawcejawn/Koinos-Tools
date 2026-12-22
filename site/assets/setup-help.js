// Shared help for the "set up your own" boxes (token launch, token lock, multisig, community polls, DAO voting): who pays the
// set-up's Mana, whether that wallet has enough, and a way into the box from step 1. Reads only; it never signs.
// Everything is shown with textContent.

const SELF = 'self';
export const STUCK = 'its KOIN stays there for good';
const koin = (v) => (Number(v / 100_000n) / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** The line under "Who pays the Mana", in plain words. cost: { need, available, enough }; after: what happens to KOIN in the new account. */
export function manaWords(cost, self = false, after = STUCK) {
  const has = `${self ? 'The new account' : 'This wallet'} has ${koin(cost.available)}`;
  if (cost.enough) return { text: `⚡ Needs about ${koin(cost.need)} Mana. ${has}: enough. ${self ? `${after[0].toUpperCase()}${after.slice(1)}.` : 'Your KOIN stays yours; you can send all of it again once the Mana refills, about 5 days.'}`, kind: 'ok' };
  return { text: `⚡ Needs about ${koin(cost.need)} Mana. ${has}: not enough yet. Mana comes from holding KOIN (1 KOIN gives up to 1 Mana): ${self ? 'add KOIN to it' : 'add KOIN to this wallet, or wait while its Mana refills'}.`, kind: 'bad' };
}

/**
 * The "Who pays the Mana" picker. select: its <select>; wallet: the "your wallet" select (its pick pays by default);
 * account: the NEW account's select; cost: the <p> that says if there is enough Mana; readCost(payer): reads it;
 * after: what happens to KOIN in the new account (a sealed contract keeps it for good).
 */
export function payerPicker({ select, wallet, account, cost, readCost, after = STUCK }) {
  let turn = 0;
  let touched = false; // the person picked a payer themselves: never change it for them
  const has = (value) => [...select.options].some((o) => o.value === value);

  async function refresh() {
    const mine = ++turn;
    const self = select.value === SELF;
    const payer = self ? account.value : select.value;
    cost.className = 'result';
    cost.textContent = '';
    if (!payer) return;
    cost.textContent = '⚡ Reading how much Mana this needs…';
    let words;
    try {
      words = manaWords(await readCost(payer), self, after);
    } catch {
      words = { text: '⚡ Could not read the Mana right now. The free test run in Kondor checks it before anything is sent.', kind: '' };
    }
    if (mine !== turn) return; // another pick was made meanwhile
    cost.className = `result${words.kind ? ` ${words.kind}` : ''}`;
    cost.textContent = words.text;
  }

  // The main wallet pays unless the person picked something else. Never the new account by accident.
  function follow() {
    if (touched && select.value) return;
    if (wallet.value && wallet.value !== account.value && has(wallet.value)) select.value = wallet.value;
    else if (select.value === account.value) select.value = '';
  }

  wallet.addEventListener('change', () => { follow(); refresh(); });
  account.addEventListener('change', () => { follow(); refresh(); });
  select.addEventListener('change', () => { touched = Boolean(select.value); refresh(); });

  return {
    /** Fills the picker with the accounts the wallet shared: [{ address, name }]. */
    fill(accounts) {
      const before = select.value;
      const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
      select.replaceChildren(option('', 'Pick your main wallet'),
        ...accounts.map((a) => option(a.address, `${a.name ? `${a.name}: ` : ''}${a.address}`)),
        option(SELF, `The new account itself (${after})`));
      if (before && has(before)) select.value = before;
      follow();
      refresh();
    },
    refresh,
    /** The wallet that pays, or '' when the new account pays itself. Throws in plain words when nothing fits. */
    payer() {
      if (!select.value) throw new Error('Pick who pays the Mana: your main wallet is best.');
      if (select.value === SELF) return '';
      if (select.value === account.value) throw new Error('The wallet that pays must not be the new account. Pick your main wallet, or "The new account itself".');
      return select.value;
    },
  };
}

/**
 * What the page says while the wallet is open. A set-up paid by another wallet needs both accounts to sign.
 * fingerprint: where the page shows the code's fingerprint, like 'below'.
 */
export function signSteps(separate, fingerprint = '') {
  const says = `Check it says Upload contract${fingerprint ? ` with the fingerprint ${fingerprint}` : ''}`;
  return separate ? {
    estimate: 'Free test run: Kondor asks 2 times, first for the new account, then for your wallet. Accept both…',
    sign: `Now the real one: Kondor asks 2 more times. ${says}, and accept both…`,
  } : {
    estimate: 'Kondor opens for a free test run. Accept it…',
    sign: `Kondor opens again: the real one. ${says}, and accept…`,
  };
}

// Buttons with data-open-box="<id>" bring that box into view: a <details> opens, a step opens in the step guide
// (wizard.js follows the #id). data-press="<id>" presses
// another button of the page (Connect Kondor sits in step 1, far from a box at the bottom).
globalThis.document?.addEventListener('click', (e) => {
  const open = e.target.closest?.('[data-open-box]');
  const box = open && document.getElementById(open.dataset.openBox);
  if (box?.matches('.step-card')) {
    if (location.hash === `#${box.id}`) history.replaceState(null, '', location.pathname + location.search);
    location.hash = box.id;
  } else if (box) {
    box.open = true;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    box.querySelector('summary')?.focus({ preventScroll: true });
  }
  const press = e.target.closest?.('[data-press]');
  if (press) document.getElementById(press.dataset.press)?.click();
});

/**
 * Keeps the line that says where a page runs true: on a test network it says so, and the folded network choice opens.
 * network: the network <select>; line: the page's #where line, which describes mainnet; words: { local, custom } for a
 * page that needs its own. "Another node" is never called a test chain before it has said its chain id: by default the
 * line says such a page only sends on a test chain (its code refuses mainnet there). A page that does send through your
 * own mainnet node passes `custom` and calls the answer with 'mainnet' or 'test' once it knows.
 */
export function networkLine(network, line, words = {}) {
  const own = [line.className, ...line.childNodes];
  const local = words.local ?? '🧪 Practice: you are on a test chain with fake coins, not on Koinos mainnet.';
  const custom = words.custom ?? OWN_NODE;
  const show = (found) => {
    const mainnet = network.value === 'mainnet';
    line.className = mainnet ? own[0] : 'where unsure';
    let text = local;
    if (network.value === 'custom' && found !== 'test') text = found === 'mainnet' ? REAL_NODE : custom;
    line.replaceChildren(...(mainnet ? own.slice(1) : [text]));
    if (!mainnet) network.closest('details')?.setAttribute('open', '');
  };
  network.addEventListener('change', () => show());
  show();
  return show;
}
const OWN_NODE = '❓ Your own node. This choice is for test chains only: if your node is on Koinos mainnet, this page sends nothing through it.';
const REAL_NODE = '⚠️ Your node is on Koinos mainnet: what you send here is real and can not be undone.';

/**
 * Shows a message right under the button that was pressed. On a page with steps the status line can be in another step,
 * where nobody sees it: then the message goes into the step the person is on. button: the pressed button.
 */
export function sayAt(button, status, text, kind = '') {
  const cls = `result${kind ? ` ${kind}` : ''}`;
  status.className = cls;
  status.textContent = text;
  clearSaidAt();
  const step = button?.closest?.('.step-card');
  if (!step || step.contains(status)) return;
  const line = document.createElement('p');
  line.className = cls;
  line.dataset.saidAt = '';
  line.setAttribute('role', 'status');
  line.textContent = text;
  (button.closest('.row') ?? button).after(line);
}

/**
 * "Next" waits until a step has what the next one needs, and says in one line what is missing. The step buttons at the
 * top still go anywhere. inside: the id of something in that step; missing(job): the line, or '' when all is there.
 */
export function nextNeeds(inside, missing) {
  const card = document.getElementById(inside)?.closest('.step-card');
  card?.addEventListener('click', (e) => {
    const next = e.target.closest?.('.wizard-buttons .next');
    if (!next) return;
    clearSaidAt();
    const text = missing(document.querySelector('nav.jobs [aria-pressed="true"]')?.dataset.name ?? '');
    if (!text) return;
    e.stopPropagation();
    const line = document.createElement('p');
    line.className = 'result bad';
    line.dataset.saidAt = '';
    line.setAttribute('role', 'alert');
    line.textContent = text;
    next.closest('.wizard-buttons').before(line);
  }, true); // before wizard.js hears it
}

/** Takes away the messages sayAt put into the steps. */
export function clearSaidAt() {
  for (const old of document.querySelectorAll('[data-said-at]')) old.remove();
}
