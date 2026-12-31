// "Your turn" steps: the reader does each one right here in the book, in practice mode (ledger.js).
// Every step that would be a transaction first shows what it will do in plain words, with Continue
// and Cancel (the same idea as the "Preview before signing" add-on), and says who pays the Mana.
import * as Ledger from './ledger.js';
import { backupText, createGuest, forgetKey, hasKey } from './guest-wallet.js';
import { realClaim, realDrop } from './real.js';

const { fmt, units, parseAmount, AIRDROPS, FRIENDS } = Ledger;

function make(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
function btn(label, onClick, className = 'act-btn') {
  const b = make('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function field(labelText, input) {
  const l = make('label', 'act-field');
  l.append(make('span', null, labelText), input);
  return l;
}
function input(value, attrs = {}) {
  const i = document.createElement('input');
  i.type = 'text';
  i.value = value;
  i.autocomplete = 'off';
  i.spellcheck = false;
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
  return i;
}
function check(labelText) {
  const l = make('label', 'act-check');
  const box = document.createElement('input');
  box.type = 'checkbox';
  l.append(box, make('span', null, labelText));
  return { label: l, box };
}
// Every outside link opens in a new tab, so the reader never loses their place in the book.
export function outLink(href, text) {
  const a = make('a', 'act-link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
export const KONDOR_STORE = 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl';

async function copyText(text, said, okText) {
  try {
    await navigator.clipboard.writeText(text);
    said.className = 'act-say good';
    said.textContent = okText;
  } catch {
    said.className = 'act-say oops';
    said.textContent = 'Copy did not work here. Select the text and copy it by hand.';
  }
}

// The secret key is shown only after two safety checks are ticked, with a Copy button, and it hides
// itself after a minute. This is the only place in the book that reads the key.
function keyReveal(anchor, ctx, done) {
  anchor.parentNode.querySelectorAll('.key-check, .key-box').forEach((n) => n.remove());
  const gate = make('div', 'key-check');
  if (!hasKey(ctx.wallet())) {
    gate.append(make('p', 'act-say', 'This browser forgot your key, as you asked. It is in Kondor (and in your backup file, if you made one).'));
    anchor.after(gate);
    return;
  }
  gate.append(make('p', 'act-say oops', '🔐 Your key is the one thing that controls your coins. Anyone who sees it can take them.'));
  gate.append(make('p', 'act-say oops', 'This guest wallet is for small, learning amounts only. Keep real savings in a wallet you set up yourself.'));
  const c1 = check('Nobody can see my screen right now.');
  const c2 = check('I will never type it into a website or send it to anyone, not even "support".');
  const reveal = btn('👁️ I am ready: show it', () => {
    const key = ctx.wallet().wif;
    const box = make('div', 'key-box');
    const said = make('p', 'act-say');
    box.append(make('p', 'act-say oops', 'Secret! It hides again in one minute.'), make('code', 'act-addr', key));
    const row = make('div', 'act-row');
    row.append(btn('📋 Copy key', () => copyText(key, said, 'Copied. Paste it only into Kondor or your backup, then copy something else.'), 'act-btn secondary'));
    if (done) row.append(btn(done.label, () => { box.remove(); done.run(); }, 'act-btn secondary'));
    row.append(btn('Hide', () => box.remove(), 'act-btn secondary'));
    box.append(row, said);
    gate.replaceWith(box);
    setTimeout(() => box.remove(), 60_000);
  });
  reveal.disabled = true;
  const update = () => { reveal.disabled = !(c1.box.checked && c2.box.checked); };
  c1.box.addEventListener('change', update);
  c2.box.addEventListener('change', update);
  gate.append(c1.label, c2.label, reveal, btn('Not now', () => gate.remove(), 'act-btn secondary'));
  anchor.after(gate);
}

const err = (e) => (e instanceof Ledger.LedgerError ? e.message : `Something went wrong: ${e?.message ?? e}`);

// The book sets this before it draws a step: rerender() and flash() after a step succeeds.
let current = null;
export function setContext(ctx) {
  current = ctx;
}

// "Check before you sign": plain words, who pays the Mana, Continue / Cancel.
// stay: keep the page as it is after Continue (for work that goes on after the click, like a real claim).
// Every preview says plainly whether it is PRACTICE (only in this browser) or REAL (Koinos mainnet) (Carl, 2026-12-08).
export function preview(root, lines, onGo, { mana = true, stay = false, real = false } = {}) {
  root.querySelector('.preview')?.remove();
  const box = make('div', real ? 'preview real' : 'preview practice');
  box.append(make('p', 'preview-kind', real ? '⛓️ REAL: this goes to Koinos mainnet' : '🧪 PRACTICE: only in this book, nothing goes to Koinos'));
  box.append(make('p', 'preview-title', '📝 Check before you sign'));
  const ul = make('ul');
  for (const line of lines) ul.append(make('li', null, line));
  let manaLine = '⚡ No Mana: nothing is sent to the chain.';
  if (real) manaLine = '⚡ Mana: paid by the book sponsor. Free for you.';
  else if (mana) manaLine = '⚡ On the real chain this would use Mana. Here it is practice, so it is free.';
  box.append(ul, make('p', 'preview-mana', manaLine));
  const row = make('div', 'act-row');
  const said = make('p', 'act-say');
  said.setAttribute('aria-live', 'polite');
  row.append(btn('✓ Continue', () => {
    try {
      const message = onGo();
      if (stay) box.remove();
      else if (current) {
        current.flash(message ?? 'Done!');
        current.rerender();
      } else box.replaceWith(make('p', 'act-say good', message ?? 'Done!'));
    } catch (e) {
      said.className = 'act-say oops';
      said.textContent = err(e);
    }
  }, 'act-btn go'), btn('✕ Cancel', () => box.replaceWith(make('p', 'act-say', 'Cancelled. Nothing happened.')), 'act-btn secondary'));
  box.append(row, said);
  root.append(box);
  box.querySelector('button')?.focus();
  return box;
}

function table(rows, head) {
  const t = make('table', 'act-table');
  if (head) {
    const tr = make('tr');
    for (const h of head) tr.append(make('th', null, h));
    t.append(tr);
  }
  for (const r of rows) {
    const tr = make('tr');
    for (const c of r) tr.append(make('td', null, c));
    t.append(tr);
  }
  return t;
}

function needWallet(root, ctx) {
  if (ctx.wallet()) return false;
  root.append(make('p', 'act-say oops', 'You need a wallet first.'), btn('Go make my wallet', () => ctx.goTo('make-wallet'), 'act-btn secondary'));
  return true;
}
function needToken(root, ctx) {
  if (ctx.L().own) return false;
  root.append(make('p', 'act-say oops', 'Make your own coin first.'), btn('Go make my coin', () => ctx.goTo('launch'), 'act-btn secondary'));
  return true;
}

// After a practice claim: claim the same airdrop for real on Koinos (real.js). Free for the reader: the book's
// sponsor pays the Mana. Only the guest wallet signs, in this browser. One real claim at a time: the sponsor
// pays only for the wallet's next transaction, so a second one has to wait for the first to land in a block.
let realBusy = false;
function realBox(ctx, a) {
  const d = realDrop(a);
  const w = ctx.wallet();
  if (!d || !w || !globalThis.Transaction) return null;
  const box = make('div', 'real');
  if (!hasKey(w)) {
    box.append(make('p', 'act-hint', `Real ${a.token} claims in the book are signed with the guest key, and this browser forgot it. Your wallet and coins are safe in Kondor.`));
    return box;
  }
  const said = make('p', 'act-say');
  said.setAttribute('aria-live', 'polite');
  const go = btn(`⛓️ Get the real ${a.token} on Koinos`, () => {
    if (realBusy) { said.className = 'act-say'; said.textContent = 'One at a time: wait for the other claim to finish.'; return; }
    preview(box, [
      `Claim ${a.amount} real ${a.token} on Koinos, the real chain (${a.title}).`,
      `Signed by your guest wallet ${ctx.short(w.address)}, in this browser. Your key is never sent.`,
      'Each wallet can claim it once.',
    ], () => {
      realBusy = true;
      go.disabled = true;
      said.className = 'act-say';
      realClaim({ koilib: globalThis, wallet: w, airdrop: a, onStep: (t) => { said.textContent = t; } })
        .then((r) => {
          said.className = 'act-say good';
          if (r.pending) said.textContent = `Sent! It is taking a while to show up. Check again in a minute: it lands in ${ctx.short(w.address)}.`;
          else said.textContent = r.already ? `✓ You already have this one. It is in ${ctx.short(w.address)}.` : `🎉 ${a.amount} real ${a.token} is in your wallet on Koinos!`;
          ctx.refreshReal?.();
        })
        .catch((e) => {
          go.disabled = false;
          said.className = 'act-say oops';
          said.textContent = err(e);
        })
        .finally(() => { realBusy = false; });
    }, { stay: true, real: true });
  }, 'act-btn secondary');
  box.append(make('p', 'real-kind', '⛓️ REAL on Koinos mainnet'), make('p', 'act-hint', `Real ${a.token} on the Koinos chain: an educational demo coin with no promised value. Free: the book's sponsor pays the Mana. Only sign in apps you trust: like KOIN, a transaction you sign can send your BUN and FLOUR.`), go, said);
  return box;
}

function claimAction(id) {
  return {
    title: `Claim: ${AIRDROPS[id].title}`,
    done: (ctx) => Boolean(ctx.L()?.claims[id]),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const a = AIRDROPS[id];
      const L = ctx.L();
      if (L.claims[id]) {
        root.append(make('p', 'act-say good', `✓ You claimed ${a.amount} practice ${a.token}.`));
        const real = realBox(ctx, a);
        if (real) root.append(real);
        return;
      }
      root.append(make('p', 'act-big', `🎁 ${a.amount} practice ${a.token} waiting for you`));
      if (a.onlyHolders) root.append(make('p', 'act-hint', `Only for wallets holding practice ${a.onlyHolders}. You hold ${fmt(Ledger.balanceOf(L, L.me, a.onlyHolders))}.`));
      root.append(btn('Claim it', () => preview(root, [
        `Claim ${a.amount} practice ${a.token} from the book's airdrop (${a.title}).`,
        'Each wallet can claim this once.',
        `Goes to your wallet ${ctx.short(L.me)}.`,
      ], () => {
        Ledger.claim(L, id);
        ctx.commit(true);
        return `🎉 ${a.amount} practice ${a.token} is in your wallet!`;
      })));
    },
  };
}

// A chapter's bonus airdrop, shown on the chapter's last page once every step in it is done. Not a step:
// Next never waits for it, and it stays claimable later (the Chapters list shows "Bonus waiting").
export function bonusBox(chapterId, ctx) {
  const id = `bonus-${chapterId}`;
  const a = AIRDROPS[id];
  const box = make('section', 'action bonus');
  box.setAttribute('aria-label', 'Chapter bonus');
  box.append(make('p', 'action-title', `🎁 ${a.title}`));
  const body = make('div', 'action-body');
  const L = ctx.L();
  if (L.claims[id]) {
    body.append(make('p', 'act-say good', `✓ You claimed ${a.amount} practice ${a.token}.`));
    const real = realBox(ctx, a);
    if (real) body.append(real);
  } else {
    body.append(make('p', 'act-big', `${a.amount} practice ${a.token} for finishing this chapter`));
    body.append(btn('Claim my bonus', () => preview(body, [
      `Claim ${a.amount} practice ${a.token}: ${a.title}.`,
      'It opens when you finish the chapter. Each wallet can claim it once.',
      `Goes to your wallet ${ctx.short(L.me)}.`,
    ], () => {
      Ledger.claim(L, id);
      ctx.commit(true);
      return `🎉 ${a.amount} practice ${a.token} bonus is in your wallet!`;
    })));
  }
  box.append(body);
  return box;
}

// A hidden airdrop found on the Koinos Tools site (a link to the book with ?egg=<code>, see EGGS in ledger.js).
// Shown at the top of the page the link opens. Unknown codes show nothing.
export function eggBox(code, ctx) {
  const id = `egg-${code}`;
  const a = Object.hasOwn(Ledger.EGGS, code) ? AIRDROPS[id] : null;
  if (!a) return null;
  const box = make('section', 'action bonus egg');
  box.setAttribute('aria-label', 'Hidden airdrop');
  box.append(make('p', 'action-title', `🥚 You found a hidden airdrop! ${a.title}`));
  const body = make('div', 'action-body');
  box.append(body);
  if (needWallet(body, ctx)) return box;
  const L = ctx.L();
  if (L.claims[id]) {
    body.append(make('p', 'act-say good', `✓ You claimed ${a.amount} practice ${a.token}.`));
    const real = realBox(ctx, a);
    if (real) body.append(real);
    return box;
  }
  body.append(make('p', 'act-big', `${a.amount} practice ${a.token} for finding it`));
  if (a.onlyHolders) body.append(make('p', 'act-hint', `Only for wallets holding practice ${a.onlyHolders}. You hold ${fmt(Ledger.balanceOf(L, L.me, a.onlyHolders))}.`));
  body.append(btn('Claim it', () => preview(body, [
    `Claim ${a.amount} practice ${a.token}: ${a.title}.`,
    'Each wallet can claim it once.',
    `Goes to your wallet ${ctx.short(L.me)}.`,
  ], () => {
    Ledger.claim(L, id);
    ctx.commit(true);
    return `🎉 ${a.amount} practice ${a.token} is in your wallet!`;
  })));
  return box;
}

export const ACTIONS = {
  'make-wallet': {
    title: 'Make your guest wallet',
    after: 'Your address is in the wallet bar at the top. Tap 📋 there to copy it. Next: back up your key.',
    done: (ctx) => Boolean(ctx.wallet()),
    render(root, ctx) {
      const w = ctx.wallet();
      if (w) {
        root.append(make('p', 'act-say good', '✓ Your wallet is ready. This is your address. It is safe to share:'), make('code', 'act-addr', w.address));
        return;
      }
      root.append(make('p', 'act-hint', 'Your browser makes a brand-new secret key. It never leaves this browser.'));
      root.append(btn('👛 Make my wallet', () => {
        try {
          ctx.setWallet(createGuest(ctx.Signer));
          ctx.celebrate();
          ctx.rerender();
        } catch (e) {
          root.append(make('p', 'act-say oops', err(e)));
        }
      }));
    },
  },

  backup: {
    title: 'Back up your key',
    after: 'Keep the backup private. If this browser is cleared, the backup brings your wallet back (in Kondor).',
    done: (ctx) => Boolean(ctx.wallet()?.backedUp || ctx.wallet()?.kondor),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const w = ctx.wallet();
      if (!hasKey(w)) return root.append(make('p', 'act-say good', '✓ Your key is in Kondor, and this browser no longer keeps it.'));
      root.append(make('p', 'act-hint', 'Download a backup file and keep it private. Anyone who has the key can take your coins. This wallet is for small, learning amounts only.'));
      const row = make('div', 'act-row');
      const download = btn('⬇️ Download backup', () => {
        const blob = new Blob([backupText(w)], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `koinos-guest-wallet-${w.address.slice(0, 6)}.txt`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        ctx.setWallet({ ...w, backedUp: true });
        ctx.rerender();
      });
      const show = btn('👁️ Show my key', () => keyReveal(row, ctx, { label: 'I wrote it down', run: () => { ctx.setWallet({ ...ctx.wallet(), backedUp: true }); ctx.rerender(); } }), 'act-btn secondary');
      row.append(download, show);
      root.append(row);
      if (w.backedUp) root.append(make('p', 'act-say good', '✓ Backed up. Check the file is in your Downloads, and keep it somewhere safe.'));
    },
  },

  'claim-welcome': claimAction('welcome'),
  'claim-flour': claimAction('flour'),
  'claim-holders': claimAction('holders'),

  history: {
    title: 'Read your wallet history',
    done: () => true,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const log = ctx.L().log.slice(0, 8);
      if (log.length === 0) return root.append(make('p', 'act-hint', 'Nothing yet. Claim your welcome gift first.'));
      const ol = make('ol', 'act-log');
      for (const item of log) ol.append(make('li', null, item.text));
      root.append(make('p', 'act-title', `📜 Your wallet, newest first`), ol);
    },
  },

  portfolio: {
    title: 'See your portfolio',
    done: () => true,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const rows = Ledger.portfolio(ctx.L());
      if (rows.length === 0) return root.append(make('p', 'act-hint', 'Your wallet is empty. Claim your welcome gift first.'));
      let total = 0n;
      const out = rows.map((r) => {
        if (r.inBun !== null) total += r.inBun;
        return [`practice ${r.token}`, fmt(r.amount), r.fake ? '⚠️ fake, not counted' : r.inBun === null ? 'no pool yet' : `${fmt(r.inBun)} practice FLOUR`];
      });
      root.append(table(out, ['Coin', 'Amount', 'Worth']), make('p', 'act-big', `Total: about ${fmt(total)} practice FLOUR`), make('p', 'act-hint', 'Prices come from the A Few Pools pools.'));
    },
  },

  name: {
    title: 'Pick your @name',
    done: (ctx) => Boolean(ctx.L()?.name),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.name) return root.append(make('p', 'act-say good', `✓ Your name is ${L.name}`));
      const box = input('@', { 'aria-label': 'Your @name', maxlength: '17' });
      root.append(field('Your name (small letters and numbers)', box));
      root.append(btn('Make my name', () => {
        const name = box.value.trim().toLowerCase();
        preview(root, [`Make the name ${name}, pointing to your wallet ${ctx.short(L.me)}.`, 'Free. Friends can send to the name instead of the long address.'], () => {
          Ledger.setName(L, name);
          ctx.commit(true);
          return `🎉 You are ${name}!`;
        });
      }));
    },
  },

  contacts: {
    title: 'Save a friend, and check an address',
    done: (ctx) => (ctx.L()?.contacts.length ?? 0) > 0,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      root.append(make('p', 'act-hint', 'Mia sent you two addresses. One is real, one is a copy made to look the same. Which one do you save?'));
      const real = '@mia';
      const said = make('p', 'act-say');
      const row = make('div', 'act-row');
      for (const option of ['@mia', '@m1a']) {
        row.append(btn(option, () => {
          if (option !== real) {
            said.className = 'act-say oops';
            said.textContent = '⚠️ Careful! @m1a has a number 1 where Mia has an i. That is a copy. Try again.';
            return;
          }
          try { Ledger.addContact(L, real, real); } catch { /* already saved */ }
          ctx.commit();
          said.className = 'act-say good';
          said.textContent = '✓ Saved @mia. Next time you send, the address book checks it for you.';
        }, 'act-btn mono'));
      }
      root.append(row, said);
      if (L.contacts.length) root.append(make('p', 'act-hint', `In your book: ${L.contacts.map((c) => c.name).join(', ')}`));
    },
  },

  scan: {
    title: 'Scan your wallet',
    done: (ctx) => Boolean(ctx.L()?.done.scan),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const out = make('div', 'scan-out');
      root.append(make('p', 'act-hint', '🧪 This scans your story wallet, where the Copycat hid a trick for you to find. To scan a real wallet, open the real tool below.'));
      root.append(btn('🩺 Scan my wallet', () => {
        const risky = L.allowances.filter((a) => a.owner === L.me);
        const fakes = Ledger.portfolio(L).filter((p) => p.fake);
        out.replaceChildren();
        out.append(make('p', risky.length ? 'act-say oops' : 'act-say good', risky.length ? `⚠️ ${risky.length} risky permission: "${risky[0].label}" may spend ALL your practice ${risky[0].token}.` : '✓ No risky permissions.'));
        out.append(make('p', fakes.length ? 'act-say oops' : 'act-say good', fakes.length ? `⚠️ Fake coin in your wallet: ${fakes.map((f) => f.token).join(', ')}. Do not trade it.` : '✓ No fake coins.'));
        Ledger.markDone(L, 'scan');
        ctx.commit();
      }), out);
    },
  },

  revoke: {
    after: 'The Copycat app can no longer touch your practice FLOUR. Check your permissions now and then, like locking your door.',
    title: 'Cancel the risky permission',
    done: (ctx) => Boolean(ctx.L()) && !ctx.L().allowances.some((a) => a.owner === ctx.L().me),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const mine = L.allowances.filter((a) => a.owner === L.me);
      if (mine.length === 0) return root.append(make('p', 'act-say good', '✓ No permissions left. Your practice FLOUR is safe.'));
      for (const a of mine) {
        const row = make('div', 'perm');
        row.append(make('span', null, `🎮 "${a.label}" may spend ALL your practice ${a.token}`), btn('Cancel it', () => preview(root, [`Cancel the permission you gave "${a.label}" to spend your practice ${a.token}.`, 'It will not be able to move your coins any more.'], () => {
          Ledger.revoke(L, a.spender);
          ctx.commit(true);
          return '🎉 Cancelled. The Copycat cannot touch your practice FLOUR.';
        }), 'act-btn small'));
        root.append(row);
      }
    },
  },

  'fake-coin': {
    title: 'Spot the fake coin',
    done: (ctx) => Boolean(ctx.L()?.done.fake),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      Ledger.copycatSendsFake(L);
      ctx.commit();
      root.append(make('p', 'act-hint', 'Check each coin in your wallet against the token list. Tap the one that is NOT real.'));
      const said = make('p', 'act-say');
      const row = make('div', 'act-row');
      for (const t of Object.keys(L.bal[L.me] ?? {}).filter((x) => !x.startsWith('LP:'))) {
        row.append(btn(t, () => {
          if (L.tokens[t]?.fake) {
            Ledger.markDone(L, 'fake');
            ctx.commit();
            said.className = 'act-say good';
            said.textContent = `✓ Right! ${t} is not on the token list. It copies the name KOIN. Never trade it.`;
          } else {
            said.className = 'act-say';
            said.textContent = `${t} is real: it is on the token list. Try another.`;
          }
        }, 'act-btn mono'));
      }
      root.append(row, said);
    },
  },

  swap: {
    title: 'Swap practice FLOUR for practice BUN on A Few Pools',
    after: 'Your new practice BUN is in your wallet (see the bar at the top). The pool now holds a bit more practice FLOUR and a bit less practice BUN, so the price moved.',
    done: (ctx) => Boolean(ctx.L()?.done.swap),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const amount = input('10', { inputmode: 'decimal', 'aria-label': 'practice FLOUR to swap' });
      const q = make('p', 'act-big');
      const show = () => {
        try {
          const out = Ledger.quote(L, 'FLOUR', 'BUN', parseAmount(amount.value));
          q.textContent = `You get about ${fmt(out)} practice BUN`;
        } catch (e) { q.textContent = err(e); }
      };
      amount.addEventListener('input', show);
      root.append(make('p', 'act-hint', `👛 You have ${fmt(Ledger.balanceOf(L, L.me, 'FLOUR'))} practice FLOUR and ${fmt(Ledger.balanceOf(L, L.me, 'BUN'))} practice BUN.`), field('Practice FLOUR to swap', amount), q, make('p', 'act-hint', '🏊 The practice BUN/FLOUR pool on A Few Pools keeps a 3% swap fee. Practice FLOUR also pays its 2% tax, on top of what you swap.'));
      root.append(btn('💱 Swap', () => {
        let a;
        try { a = parseAmount(amount.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const out = Ledger.quote(L, 'FLOUR', 'BUN', a);
        const tax = Ledger.taxOn('FLOUR', a);
        preview(root, [`Send ${fmt(a)} practice FLOUR to the A Few Pools practice BUN/FLOUR pool (its 3% swap fee is in the price).`, `Practice FLOUR's 2% tax: ${fmt(tax)} practice FLOUR more leaves your wallet, ${fmt(a + tax)} in all.`, `Get about ${fmt(out)} practice BUN back.`], () => {
          const got = Ledger.swap(L, 'FLOUR', 'BUN', a);
          Ledger.markDone(L, 'swap');
          ctx.commit(true);
          return `🎉 Swapped! You got ${fmt(got)} practice BUN.`;
        });
      }));
      show();
    },
  },

  'add-liquidity': {
    title: 'Add liquidity on A Few Pools',
    after: 'Your practice FLOUR and practice BUN are in the A Few Pools pool now, not in your wallet. Your pool share (🏊 in the bar) gets a share of the swap fees. Next page: take some back out.',
    done: (ctx) => Boolean(ctx.L()?.done.lp),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const p = Ledger.poolFor(L, 'FLOUR', 'BUN');
      // The pool stores its two coins in name order (BUN first): pick each reserve by name, never by position.
      const flourR = BigInt(p.r[p.a === 'FLOUR' ? 0 : 1]);
      const bunR = BigInt(p.r[p.a === 'FLOUR' ? 1 : 0]);
      const bunFor = (flour) => (flour * bunR) / flourR;
      const ratio = Number((flourR * 100n) / bunR) / 100;
      const bun = input('20', { inputmode: 'decimal', 'aria-label': 'practice FLOUR to add' });
      const flour = make('p', 'act-big');
      const show = () => {
        try { flour.textContent = `+ about ${fmt(bunFor(parseAmount(bun.value)))} practice BUN (the pool keeps ${ratio} practice FLOUR for each practice BUN)`; } catch (e) { flour.textContent = err(e); }
      };
      bun.addEventListener('input', show);
      root.append(make('p', 'act-hint', `👛 You have ${fmt(Ledger.balanceOf(L, L.me, 'FLOUR'))} practice FLOUR and ${fmt(Ledger.balanceOf(L, L.me, 'BUN'))} practice BUN. A Few Pools takes both, in the pool's ratio.`), field('Practice FLOUR to put in', bun), flour);
      root.append(btn('🏊 Add to the pool', () => {
        let a;
        try { a = parseAmount(bun.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const b = bunFor(a) + 1n;
        const tax = Ledger.taxOn('FLOUR', a);
        preview(root, [`Put ${fmt(a)} practice FLOUR and about ${fmt(b)} practice BUN into the A Few Pools practice BUN/FLOUR pool.`, `Practice FLOUR's 2% tax: ${fmt(tax)} practice FLOUR more leaves your wallet, ${fmt(a + tax)} in all.`, 'You get pool shares: a share of the 3% swap fees in this pool.', 'You can take your coins back out any time. The practice FLOUR part comes back 2% short (the tax).'], () => {
          const r = Ledger.addLiquidity(L, L.me, 'FLOUR', 'BUN', a, b);
          Ledger.markDone(L, 'lp');
          ctx.commit(true);
          return `🎉 You are now a pool provider! ${fmt(r.usedA)} practice FLOUR and ${fmt(r.usedB)} practice BUN are working for you.`;
        });
      }));
      show();
    },
  },

  'remove-liquidity': {
    title: 'Remove liquidity',
    after: 'The practice FLOUR and practice BUN you took out are back in your wallet, with their share of the fees.',
    done: (ctx) => Boolean(ctx.L()?.done.unlp),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const shares = Ledger.balanceOf(L, L.me, 'LP:BUN/FLOUR');
      if (shares <= 0n) return root.append(make('p', 'act-say oops', 'You have no pool shares yet.'), btn('Go add liquidity', () => ctx.goTo('add-liquidity'), 'act-btn secondary'));
      const row = make('div', 'act-row');
      for (const pct of [25n, 50n, 100n]) {
        row.append(btn(`Take out ${pct}%`, () => preview(root, [`Take ${pct}% of your shares out of the A Few Pools practice BUN/FLOUR pool.`, 'You get both practice FLOUR and practice BUN back, with your share of the swap fees.', 'The practice FLOUR part arrives 2% short: practice FLOUR pays its tax on the way out too.'], () => {
          const out = Ledger.removeLiquidity(L, L.me, 'FLOUR', 'BUN', (shares * pct) / 100n);
          Ledger.markDone(L, 'unlp');
          ctx.commit(true);
          return `🎉 Back in your wallet: ${fmt(out.FLOUR)} practice FLOUR and ${fmt(out.BUN)} practice BUN.`;
        }), 'act-btn small'));
      }
      root.append(row);
    },
  },

  kondor: {
    title: 'Move to a real wallet (optional)',
    done: (ctx) => Boolean(ctx.wallet()?.kondor),
    after: 'Your coins live on the chain, not in the book. Kondor (or Koin Vault) can now use the same address in any Koinos app.',
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const w = ctx.wallet();
      const said = make('p', 'act-say');
      if (w.kondor === w.address) {
        root.append(make('p', 'act-say good', `✓ Kondor is connected with your guest wallet ${ctx.short(w.address)}. The warning is gone.`));
        if (!hasKey(w)) return root.append(make('p', 'act-say good', '✓ This browser no longer keeps your key. Kondor holds it.'));
        // AB-038: now that Kondor holds the key, the reader can take it out of this browser
        const forget = make('div', 'key-check');
        forget.append(make('p', 'act-hint', 'Your key is still saved in this browser too. Since Kondor holds it now, you can make the book forget it here. The book then can\'t sign real claims for you, but Kondor can.'));
        const sure = check('My key is in Kondor (and my backup file).');
        const go = btn('🧹 Forget my key in this browser', () => {
          try {
            ctx.setWallet(forgetKey(ctx.wallet()));
            ctx.flash('Done: this browser no longer keeps your key.');
            ctx.rerender();
          } catch (e) {
            forget.append(make('p', 'act-say oops', err(e)));
          }
        }, 'act-btn secondary');
        go.disabled = true;
        sure.box.addEventListener('change', () => { go.disabled = !sure.box.checked; });
        forget.append(sure.label, go);
        return root.append(forget);
      }
      if (w.kondor) root.append(make('p', 'act-say oops', `Kondor is connected, but with another account (${ctx.short(w.kondor)}). Your book coins are in ${ctx.short(w.address)}. Do step 2 to bring that account into Kondor, then connect again.`));
      const steps = make('ol', 'act-steps');
      const s1 = make('li', null, 'Get Kondor for Chrome (or Koin Vault on your phone): ');
      s1.append(outLink(KONDOR_STORE, 'Kondor in the Chrome Web Store'));
      const s2 = make('li', null, 'In Kondor, choose Import account (or Add account, then Import) and paste your key. ');
      const copyKey = btn('🔑 Show and copy my key', () => keyReveal(s2, ctx), 'act-btn secondary small');
      s2.append(copyKey);
      const s3 = make('li', null, 'Unlock Kondor, then press Connect Kondor here. ');
      s3.append(btn('🔐 Connect Kondor', async () => {
        said.className = 'act-say';
        said.textContent = 'Check Kondor…';
        try {
          const address = await ctx.connectKondor();
          ctx.setWallet({ ...ctx.wallet(), kondor: address });
          ctx.flash(address === w.address ? '🎉 Connected, and it is your guest wallet. Well done!' : `Connected Kondor ${ctx.short(address)}, which is another account.`);
          ctx.rerender();
        } catch (e) {
          said.className = 'act-say oops';
          said.textContent = err(e);
        }
      }));
      steps.append(s1, s2, s3);
      // AB-025: BUN and FLOUR follow KCS-4 like KOIN: an app you sign for can move them.
      const trust = make('p', 'act-say oops', '⚠️ Once your key is in Kondor, sign only for apps you trust. An app you sign for can move your BUN and FLOUR, just like your KOIN.');
      trust.dataset.signWarning = 'kcs4';
      root.append(steps, said, trust, make('p', 'act-hint', 'You can skip this and keep going as a guest. The warning stays until Kondor holds your guest wallet, or your key is backed up.'));
    },
  },

  'create-token': {
    title: 'Launch your own coin',
    done: (ctx) => Boolean(ctx.L()?.own),
    after: 'Your coin is in your wallet (see the bar at the top). Next: share it with an airdrop, lock some, and open a staking pool.',
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.own) {
        const t = L.tokens[L.own];
        const r = t.rules ?? { buyTaxBps: '0', sellTaxBps: '0', codeLocked: false };
        const pct = (bps) => `${Number(bps) / 100}%`;
        return root.append(make('p', 'act-say good', `✓ You launched ${t.name} (${L.own}).`), table([
          ['Supply', `${fmt(BigInt(t.supply))}, fixed forever`],
          ['Buy tax', `${pct(r.buyTaxBps)} (paid when someone buys from a pool)`],
          ['Sell tax', `${pct(r.sellTaxBps)} (paid when someone sells to a pool)`],
          ['Taxes go to', 'your wallet'],
          ['Code', r.codeLocked ? 'locked forever: nobody can change it' : 'you can still lower the taxes'],
        ], ['Your coin\'s rules', '']));
      }
      const name = input('Sam Cakes', { 'aria-label': 'Coin name', maxlength: '24' });
      const sym = input('CAKE', { 'aria-label': 'Coin symbol', maxlength: '8' });
      sym.addEventListener('input', () => { sym.value = sym.value.toUpperCase(); });
      const supply = document.createElement('select');
      supply.setAttribute('aria-label', 'Supply');
      for (const n of Ledger.SUPPLY_CHOICES) {
        const o = make('option', null, n.toLocaleString('en-US'));
        o.value = String(n);
        if (n === Ledger.OWN_SUPPLY) o.selected = true;
        supply.append(o);
      }
      const buyTax = input('0', { inputmode: 'decimal', 'aria-label': 'Buy tax percent' });
      const sellTax = input('0', { inputmode: 'decimal', 'aria-label': 'Sell tax percent' });
      const lockCode = check('Lock the code forever (nobody, not even you, can change the rules)');
      const taxRow = make('div', 'act-row');
      taxRow.append(field('Buy tax %', buyTax), field('Sell tax %', sellTax));
      root.append(field('Name', name), field('Symbol', sym), field('How many coins, ever', supply), taxRow, lockCode.label,
        make('p', 'act-hint', 'Taxes: 0% to 10%. Most coins use 0%. After launch they can only go down.'));
      const toBps = (text) => {
        if (!/^\d{1,2}(\.\d)?$/.test(String(text).trim())) throw new Ledger.LedgerError('Taxes: a number from 0 to 10, like 0, 2 or 2.5');
        return Math.round(Number(text) * 100);
      };
      root.append(btn('🚀 Launch', () => {
        let opts;
        try {
          Ledger.checkNewToken(name.value, sym.value, Object.keys(L.tokens));
          opts = { supply: BigInt(supply.value), buyTaxBps: toBps(buyTax.value), sellTaxBps: toBps(sellTax.value), lockCode: lockCode.box.checked };
          if (opts.buyTaxBps > 1000 || opts.sellTaxBps > 1000) throw new Ledger.LedgerError('Taxes go from 0% to 10%');
        } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        preview(root, [
          `Make a new coin: ${name.value.trim()} (${sym.value}).`,
          `${opts.supply.toLocaleString('en-US')} coins, all sent to you. Nobody can ever make more.`,
          `Buy tax ${opts.buyTaxBps / 100}%, sell tax ${opts.sellTaxBps / 100}%.${opts.lockCode ? ' Code locked forever.' : ''}`,
          'Code: the checked launch template, the same one anyone can verify.',
        ], () => {
          Ledger.createToken(L, name.value, sym.value, opts);
          ctx.commit(true);
          return `🎉 ${sym.value} is born! It is in your wallet.`;
        });
      }));
    },
  },

  'airdrop-send': {
    title: 'Airdrop your coin to every practice FLOUR holder, or keep it',
    done: (ctx) => Boolean(ctx.L()?.done.drop),
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      if (L.done.drop) return root.append(make('p', 'act-say good', L.done.drop === 'kept' ? '✓ You kept your coins.' : '✓ Airdrop sent!'));
      const to = Ledger.holders(L, 'FLOUR').filter((h) => h !== L.me);
      root.append(make('p', 'act-hint', `${to.length} wallets hold practice FLOUR: ${to.join(', ')}. They get it straight away, no claim needed.`));
      const each = input(String(Ledger.ownSupply(L) / units(1000) < 1000n ? Ledger.ownSupply(L) / units(1000) : 1000n), { inputmode: 'decimal', 'aria-label': 'Coins for each holder' });
      root.append(field(`${L.own} for each holder`, each));
      const row = make('div', 'act-row');
      row.append(btn('🎁 Send the airdrop', () => {
        let a;
        try { a = parseAmount(each.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        preview(root, [`Send ${fmt(a)} ${L.own} to each of ${to.length} practice FLOUR holders, in one go.`, `Total: ${fmt(a * BigInt(to.length))} ${L.own}.`, 'Your coin passed the safety checks (checked template).'], () => {
          Ledger.airdropToHolders(L, a);
          L.done.drop = 'sent';
          ctx.commit(true);
          return `🎉 ${to.length} people just got your coin!`;
        });
      }), btn('Keep them all', () => { L.done.drop = 'kept'; ctx.commit(); ctx.rerender(); }, 'act-btn secondary'));
      root.append(row);
    },
  },

  lock: {
    title: 'Lock some of your coins',
    done: (ctx) => (ctx.L()?.locks.length ?? 0) > 0,
    after: 'Your locked coins are not in your wallet now: they sit in the token lock contract, where anyone can see them. When the days run out, come back here and press Take out.',
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      if (L.locks.length) {
        root.append(table(L.locks.map((l) => [
          `${fmt(BigInt(l.amount))} practice ${l.token}`,
          l.opened ? 'taken out ✓' : l.left > 0 ? `🔒 ${l.left} of ${l.days} days to go` : '🔓 open now',
        ]), ['In the token lock', 'Status']));
        L.locks.forEach((l, i) => {
          if (!l.opened && l.left === 0) {
            root.append(btn(`Take out ${fmt(BigInt(l.amount))} practice ${l.token}`, () => preview(root, [`Take ${fmt(BigInt(l.amount))} practice ${l.token} out of the token lock, back to your wallet.`], () => {
              Ledger.openLock(L, i);
              ctx.commit(true);
              return '🎉 Back in your wallet.';
            }), 'act-btn secondary'));
          }
        });
      }
      const tenth = Ledger.ownSupply(L) / units(10);
      const amount = input(String(tenth), { inputmode: 'decimal', 'aria-label': 'Coins to lock' });
      const days = input('365', { inputmode: 'numeric', 'aria-label': 'Days' });
      root.append(field(`${L.own} to lock`, amount), field('For how many days', days));
      root.append(btn('🔒 Lock them', () => {
        let a;
        try { a = parseAmount(amount.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const d = Number(days.value);
        preview(root, [`Lock ${fmt(a)} ${L.own} for ${d} days in the token lock.`, 'Nobody, not even you, can take them out early. Anyone can see the lock.', 'When the days are up, you take them out on this page.'], () => {
          Ledger.lockTokens(L, L.own, a, d, 'team coins');
          ctx.commit(true);
          return '🎉 Locked. Buyers can see you can not sell it all at once.';
        });
      }));
    },
  },

  stake: {
    title: 'Staking pools',
    after: 'Your staking pool holds its rewards in the staking contract. People who stake your coin get them bit by bit. Your own practice FLOUR and reward are back in your wallet.',
    done: (ctx) => (ctx.L()?.stakingPools.length ?? 0) > 0 && Boolean(ctx.L()?.done.unstake),
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      if (L.stakingPools.length === 0) {
        root.append(make('p', 'act-title', `1. Make a staking pool for ${L.own}`));
        const rewards = Ledger.ownSupply(L) / 100n;
        return root.append(btn(`🌱 Make it (${fmt(rewards)} ${L.own} of rewards)`, () => preview(root, [`Make a staking pool for ${L.own}.`, `Put in ${fmt(rewards)} ${L.own} (1% of your coins) as rewards for people who stake.`, 'People who stake your coin share these rewards over time.'], () => {
          Ledger.makeStakingPool(L, L.own, rewards);
          ctx.commit(true);
          ctx.rerender();
          return '🎉 Your staking pool is open.';
        })));
      }
      root.append(make('p', 'act-say good', `✓ Your ${L.own} staking pool is open.`), make('p', 'act-title', '2. Try staking yourself: the bakery pool pays 1% a week in practice FLOUR'));
      const staked = L.stakes.reduce((t, s) => t + BigInt(s.amount), 0n);
      const weeks = L.stakes[0]?.weeks ?? 0;
      if (L.done.unstake) return root.append(make('p', 'act-say good', '✓ You staked, waited and collected your reward.'));
      root.append(make('p', 'act-hint', 'On the real chain, rewards follow real time. Nobody can skip weeks: the skip button is only here to practice.'));
      if (staked === 0n) {
        return root.append(btn('Stake 20 practice FLOUR', () => preview(root, ['Stake 20 practice FLOUR in the bakery staking pool.', 'Take it back any time, with rewards.'], () => {
          Ledger.stake(L, units(20));
          ctx.commit(true);
          ctx.rerender();
          return 'Staked!';
        })));
      }
      root.append(make('p', 'act-big', `Staked: ${fmt(staked)} practice FLOUR · ${weeks} week${weeks === 1 ? '' : 's'}`));
      const row = make('div', 'act-row');
      row.append(btn('⏩ Practice only: skip a week', () => { Ledger.waitWeek(L); ctx.commit(); ctx.rerender(); }, 'act-btn secondary'), btn('Collect', () => preview(root, ['Take your practice FLOUR out of the bakery staking pool, with its rewards.'], () => {
        const r = Ledger.unstake(L);
        Ledger.markDone(L, 'unstake');
        ctx.commit(true);
        ctx.rerender();
        return `🎉 Your reward: ${fmt(r)} practice FLOUR!`;
      })));
      root.append(row);
    },
  },

  'early-bird': {
    title: `Claim: ${Ledger.EARLY_BIRD.title}`,
    after: 'Each claim got a little less than the one before. Coming early paid off. Late readers still get some.',
    done: (ctx) => Boolean(ctx.L()?.claims.early),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const e = Ledger.EARLY_BIRD;
      const n = Ledger.earlyBirdNext(L);
      const rows = [];
      for (let i = 1; i <= e.friendsBefore + 3; i++) {
        const who = i <= e.friendsBefore ? FRIENDS[i - 1] : (i === n ? (L.claims.early ? 'You ✓' : '👉 You') : 'Next reader');
        rows.push([`#${i}`, who, `${Ledger.earlyBirdAmount(i)} practice ${e.token}`]);
      }
      root.append(table(rows, ['Claim', 'Who', 'Gets']));
      if (L.claims.early) return root.append(make('p', 'act-say good', `✓ You claimed ${Ledger.earlyBirdAmount(n)} practice ${e.token} as claim number ${n}.`));
      const amount = Ledger.earlyBirdAmount(n);
      root.append(make('p', 'act-big', `🐦 You are claim number ${n}: ${amount} ${e.token}`));
      root.append(btn('Claim it', () => preview(root, [
        `Claim ${amount} ${e.token} from the bakery's early bird airdrop.`,
        'Each claim gets a bit less than the one before. Each wallet can claim once.',
        `Goes to your wallet ${ctx.short(L.me)}.`,
      ], () => {
        const got = Ledger.claimEarlyBird(L);
        ctx.commit(true);
        return `🎉 ${fmt(got)} ${e.token} is in your wallet!`;
      })));
    },
  },

  'look-up': {
    title: 'Look up a strange address',
    after: 'Known names help, but they are not a promise. If an address is not on the list, slow down and check it twice.',
    done: (ctx) => Boolean(ctx.L()?.done.lookup),
    render(root, ctx) {
      const L = ctx.L();
      const box = input('', { 'aria-label': 'Address to look up', placeholder: '1…' });
      const said = make('p', 'act-say');
      said.setAttribute('aria-live', 'polite');
      const row = make('div', 'act-row');
      const pick = (addr) => { box.value = addr; };
      row.append(btn('Try: the A Few Pools one', () => pick(Ledger.KNOWN[0].address), 'act-btn small secondary'), btn('Try: a stranger', () => pick(Ledger.STRANGER), 'act-btn small secondary'));
      root.append(make('p', 'act-hint', 'Paste a long address, or tap one of these:'), row, field('Address', box));
      root.append(btn('🔎 Look it up', () => {
        try {
          const k = Ledger.lookUp(box.value);
          const text = k ? `✓ Known: ${k.name}. ${k.kind}.` : '⚠️ Not on the list. Nobody knows this one. Be careful before you sign anything for it.';
          if (L) {
            // The answer shows at the top of the step after it redraws (so Next opens too).
            Ledger.markDone(L, 'lookup');
            ctx.commit();
            ctx.flash(text);
            ctx.rerender();
          } else {
            said.className = k ? 'act-say good' : 'act-say oops';
            said.textContent = text;
          }
        } catch (e) {
          said.className = 'act-say oops';
          said.textContent = err(e);
        }
      }), said);
    },
  },

  'pool-share': {
    title: 'Pooled or kept? Check your pool share',
    after: 'Pooling gets a share of the swap fees, but when the price moves, you end up with a different mix of coins. This page shows both, so you can decide.',
    done: (ctx) => Boolean(ctx.L()?.done.poolshare),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (Ledger.balanceOf(L, L.me, 'LP:BUN/FLOUR') <= 0n) return root.append(make('p', 'act-say oops', 'You have no pool shares right now.'), btn('Go add liquidity', () => ctx.goTo('add-liquidity'), 'act-btn secondary'));
      const s = Ledger.poolShare(L, 'FLOUR', 'BUN');
      const rows = [['🏊 In the pool now', `${fmt(s.now[0])} ${s.first} + ${fmt(s.now[1])} ${s.second}`, `${fmt(s.nowValue)} ${s.first}`]];
      if (s.put) rows.push(['👛 If you had just kept it', `${fmt(s.put[0])} ${s.first} + ${fmt(s.put[1])} ${s.second}`, `${fmt(s.keptValue)} ${s.first}`]);
      root.append(table(rows, ['', 'Coins', `Worth in ${s.first}`]));
      if (s.put) {
        const ahead = s.nowValue >= s.keptValue;
        root.append(make('p', 'act-big', ahead ? '🏊 Pooling is ahead right now.' : '👛 Just keeping would be ahead right now.'));
      }
      const row = make('div', 'act-row');
      row.append(btn('⏩ Practice only: shoppers swap', () => {
        Ledger.shoppersTrade(L);
        ctx.commit();
        ctx.rerender();
      }, 'act-btn secondary'), btn('✓ Got it', () => { Ledger.markDone(L, 'poolshare'); ctx.commit(); ctx.rerender(); }));
      root.append(row);
    },
  },

  poll: {
    title: 'Start a free poll and vote',
    after: 'Polls are free: one wallet, one vote, and no coins get locked. For a real decision with coins at stake, use a DAO vote.',
    done: (ctx) => Boolean(ctx.L()?.poll?.mine),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const p = L.poll;
      if (!p) {
        root.append(make('p', 'act-hint', 'Pick a question for the bakery’s friends:'));
        const list = make('div', 'act-col');
        for (const idea of Ledger.POLL_IDEAS) {
          list.append(btn(`📊 ${idea.q}`, () => preview(root, [`Start a free poll: ${idea.q}`, 'Every wallet gets one vote. Nothing is locked.'], () => {
            Ledger.startPoll(L, idea.id);
            ctx.commit(true);
            return '🎉 Your poll is open!';
          }), 'act-btn secondary'));
        }
        return root.append(list);
      }
      root.append(make('p', 'act-title', `📊 ${p.q}`), make('p', 'act-big', `👍 ${p.yes} · 👎 ${p.no} (wallets)`));
      if (p.mine) return root.append(make('p', 'act-say good', `✓ You voted ${p.mine}. One wallet, one vote.`));
      const row = make('div', 'act-row');
      for (const [choice, icon] of [['yes', '👍'], ['no', '👎']]) {
        row.append(btn(`${icon} Vote ${choice}`, () => preview(root, [`Vote ${choice} in the poll.`, 'Free. No coins locked. You can vote once.'], () => {
          Ledger.pollVote(L, choice);
          ctx.commit(true);
          return '🗳️ Voted!';
        })));
      }
      root.append(row);
    },
  },

  dao: {
    title: 'Make a proposal to the FLOUR DAO',
    done: (ctx) => Boolean(ctx.L()?.dao),
    after: 'Your proposal is open. Turn the page to vote on it.',
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.dao) return root.append(make('p', 'act-say good', `✓ Your proposal: ${L.dao.title}`));
      root.append(make('p', 'act-hint', `Anyone holding ${Ledger.PROPOSE_MIN} practice FLOUR or more can make a proposal. You hold ${fmt(Ledger.balanceOf(L, L.me, 'FLOUR'))} practice FLOUR. Pick one:`));
      const list = make('div', 'act-col');
      for (const idea of Ledger.DAO_IDEAS) {
        list.append(btn(`📜 ${idea.title}`, () => preview(root, [`Propose to the FLOUR DAO: ${idea.title}.`, 'Practice FLOUR holders vote yes or no. The side with more practice FLOUR wins.'], () => {
          Ledger.propose(L, idea.id);
          ctx.commit(true);
          return '🎉 Proposal made!';
        }), 'act-btn secondary'));
      }
      root.append(list);
    },
  },

  vote: {
    title: 'Vote in the FLOUR DAO',
    done: (ctx) => Boolean(ctx.L()?.dao?.ended),
    after: 'The DAO decided. On mainnet, the result is on the chain for everyone to see, and you can take the coins you voted with back a day after the vote ends.',
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const d = L.dao;
      if (!d) return root.append(make('p', 'act-say oops', 'Make a proposal first.'), btn('Go to the FLOUR DAO', () => ctx.goTo('dao'), 'act-btn secondary'));
      const total = BigInt(d.yes) + BigInt(d.no);
      const yesPct = total > 0n ? Number((BigInt(d.yes) * 100n) / total) : 0;
      const bar = make('progress', 'act-meter');
      bar.max = 100;
      bar.value = yesPct;
      root.append(make('p', 'act-title', `📜 ${d.title}`), make('p', 'act-big', `👍 ${fmt(BigInt(d.yes))} practice FLOUR · 👎 ${fmt(BigInt(d.no))} practice FLOUR`), bar);
      if (d.ended) return root.append(make('p', 'act-say good', d.passed ? '🎉 It passed! The bakery will do it.' : 'It did not pass this time. That is how a DAO works: the practice FLOUR holders decided.'));
      if (d.mine) {
        return root.append(make('p', 'act-say good', `✓ You voted ${d.mine} with ${fmt(BigInt(d.locked))} practice FLOUR (locked while the vote is open).`),
          btn('🏁 End the vote and count', () => { const passed = Ledger.endVote(L); ctx.flash(passed ? '🎉 It passed!' : 'It did not pass.'); ctx.commit(true); ctx.rerender(); }, 'act-btn'));
      }
      const row = make('div', 'act-row');
      for (const [choice, icon] of [['yes', '👍'], ['no', '👎']]) {
        row.append(btn(`${icon} Vote ${choice}`, () => preview(root, [`Vote ${choice} with 10 practice FLOUR.`, 'Your 10 practice FLOUR is locked until the vote ends, then it comes back.'], () => {
          Ledger.vote(L, choice, units(10));
          ctx.commit(true);
          return '🗳️ Voted!';
        })));
      }
      root.append(row);
    },
  },

  // ---- The Pay & Gift family: each pays (or signs) inside the book, like the real pages. ----

  'pay-link': {
    title: 'Pay the bakery\'s QR code',
    after: 'On the real Pay me links page, the bakery\'s phone reads the chain and shows Paid by itself.',
    done: (ctx) => Boolean(ctx.L()?.done.pay),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.done.pay) return root.append(make('p', 'act-say good', '✓ Paid! The bakery\'s phone says Paid.'));
      root.append(make('p', 'act-big', '📱 Pay 5 practice FLOUR to @bakery: one loaf'), make('p', 'act-hint', `👛 You have ${fmt(Ledger.balanceOf(L, L.me, 'FLOUR'))} practice FLOUR.`));
      root.append(btn('📷 Scan and pay', () => preview(root, [
        'Send 5 practice FLOUR to @bakery (the address in the QR code).',
        'Note: one loaf. The note stays in the link.',
        `From your wallet ${ctx.short(L.me)}.`,
      ], () => {
        Ledger.send(L, Ledger.BAKERY, 'FLOUR', units(5));
        Ledger.markDone(L, 'pay');
        ctx.commit(true);
        return '🎉 Paid! The bakery\'s phone says Paid.';
      })));
    },
  },

  'gift-link': {
    title: 'Send Lee a birthday gift',
    after: 'On the real Gift links page, the gift goes straight to Lee\'s wallet with your note. Lee does nothing, and Lee\'s wallet history shows who it is from.',
    done: (ctx) => Boolean(ctx.L()?.done.gift),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.done.gift) return root.append(make('p', 'act-say good', '✓ Lee got your gift: 3 practice FLOUR, with your note "Happy birthday, Lee!"'));
      root.append(make('p', 'act-big', '🎁 3 practice FLOUR for @lee: "Happy birthday, Lee!"'));
      root.append(btn('🎁 Send the gift', () => preview(root, [
        'Send 3 practice FLOUR from your wallet to @lee.',
        'With the note "Happy birthday, Lee!" Anyone can read it on the chain.',
        'It arrives at once. Lee has nothing to claim.',
      ], () => {
        Ledger.send(L, '@lee', 'FLOUR', units(3));
        Ledger.markDone(L, 'gift');
        ctx.commit(true);
        return '🎉 Lee\'s wallet says: Gift of 3 practice FLOUR from you, "Happy birthday, Lee!"';
      })));
    },
  },

  'split-bill': {
    title: 'Pay your share of lunch',
    after: 'On the real Split the bill page, everyone sees a tick next to each name that has paid, read from the chain.',
    done: (ctx) => Boolean(ctx.L()?.done.split),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const rows = [['@mia', '4 practice FLOUR', '✅ Paid'], ['@ana', '4 practice FLOUR', '✅ Paid'], ['You', '4 practice FLOUR', L.done.split ? '✅ Paid' : '○ Not paid yet']];
      root.append(make('p', 'act-hint', 'Mia paid 12 practice FLOUR for lunch for three and sent one bill link. Ana already paid.'), table(rows, ['Who', 'Share', 'Paid?']));
      if (L.done.split) return root.append(make('p', 'act-say good', '✓ Everyone has paid. Thanks!'));
      root.append(btn('🧾 Pay my share', () => preview(root, [
        'Send 4 practice FLOUR to @mia: your share of lunch.',
        'The bill link then shows a tick next to your name.',
      ], () => {
        Ledger.send(L, '@mia', 'FLOUR', units(4));
        Ledger.markDone(L, 'split');
        ctx.commit(true);
        return '🎉 Paid! Everyone has paid now.';
      })));
    },
  },

  'tip-jar': {
    title: 'Tip the singer',
    after: 'The tip went straight to Kim\'s wallet. On a real website the tip button is one plain link that anyone can paste.',
    done: (ctx) => Boolean(ctx.L()?.done.tip),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.done.tip) return root.append(make('p', 'act-say good', '✓ You tipped @kim. Kim says thank you!'));
      root.append(make('p', 'act-big', '🫙 Tip @kim in practice FLOUR'), make('p', 'act-hint', 'Pick an amount:'));
      const row = make('div', 'act-row');
      for (const n of [1, 2, 5]) {
        row.append(btn(`${n} practice FLOUR`, () => preview(root, [`Send ${n} practice FLOUR to @kim as a tip.`, 'It goes straight to Kim\'s wallet, with nobody in between.'], () => {
          Ledger.send(L, '@kim', 'FLOUR', units(n));
          Ledger.markDone(L, 'tip');
          ctx.commit(true);
          return `🎉 You tipped ${n} practice FLOUR!`;
        }), 'act-btn secondary'));
      }
      root.append(row);
    },
  },

  'wallet-proof': {
    title: 'Prove the wallet is yours',
    after: 'The host checked your signature and saw their own code in it, so they know the wallet is yours. On the real page, only sign messages that start with "Koinos wallet proof".',
    done: (ctx) => Boolean(ctx.L()?.done.proof),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.done.proof) return root.append(make('p', 'act-say good', '✓ Proven! The host sent your prize.'));
      const message = ['Koinos wallet proof', `Wallet: ${L.me}`, 'Note: for the bake-off host', 'Challenge: Bun8Cake', 'Signing this moves no coins and gives no access to the wallet.'];
      root.append(make('p', 'act-hint', 'The host sent you a challenge code: Bun8Cake. Here is the note you sign:'), make('pre', 'act-addr', message.join('\n')));
      root.append(btn('✍️ Sign the note', () => preview(root, [
        'Sign the note above with your wallet.',
        'No coins move. It is not a transaction.',
        'Your key never leaves your wallet: only the signature is shared.',
      ], () => {
        Ledger.markDone(L, 'proof');
        ctx.commit(true);
        return '✅ Proven: the host saw their code, signed by your wallet.';
      }, { mana: false })));
    },
  },
};

export { FRIENDS };
