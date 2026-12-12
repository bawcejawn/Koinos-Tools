/*! Koinos transaction preview v2 · MIT · https://gitlab.com/bawcejawn-group/koinos-tools */
// Shows a person, in plain words, what a transaction will do BEFORE their wallet signs it, with
// Continue and Cancel. Cancel stops the transaction: the app's call fails and nothing is signed or
// sent. Add it to an app with one script tag, then either:
//   - data-wrap="kondor" on the tag: every Kondor signer from window.kondor is covered;
//   - or one line in your code:  signer = KoinosTxPreview.wrapSigner(signer);
//
// SAFETY
// - It never sees or asks for a key. It only reads the transaction and shows it; the wallet still
//   signs, and still asks the person as it always does.
// - The wallet gets a plain copy of exactly what was shown, never the app's own object, so nothing
//   can change between the box and the wallet.
// - The explanation runs in a separate, sandboxed frame from the Koinos Tools site (its own origin),
//   so nothing it loads runs inside the app's page. The frame only reads (the token list, the ABI
//   registry and read-only node calls) and sends back its verdict, for that transaction.
// - New in v2 (audit AB-141): Continue and Cancel are drawn by THIS file, in the app's own page, so the
//   decision belongs to the file the app pinned with its integrity hash. The frame (which can't be
//   pinned) only explains: a message from it can cancel, never continue. A red verdict needs a tick
//   in "I read the warning" first; "what is shown is not what gets signed" leaves Continue off.
// - Fails closed: anything unexpected stops the transaction. If the box cannot load, a plain box
//   says so and the person chooses.
// - v2 is frozen once released (apps pin it with an integrity hash). Changes go to a new version
//   folder. The frame address below must keep working: never move the site to another domain.
(function () {
  'use strict';

  const root = globalThis;
  if (root.KoinosTxPreview) return; // loaded twice: keep the first

  const VERSION = 2;
  const MSG = 'koinos-tx-preview';
  const OFFICIAL_FRAME = 'https://koinos-tools.pages.dev/sign-preview/v2/frame.html';
  const READY_MS = 30000; // how long the frame may take to start (it loads koilib) before the plain box shows
  const VERDICT_MS = 60000; // how long the frame may take to explain (it reads the chain) before the plain box shows
  const AFTER_LOAD_MS = 4000; // the frame loaded but never spoke (an error page): show the plain box soon
  const ENABLE_MS = 1000; // Continue on the plain box waits a moment: no accidental double click
  const WRAPPED = Symbol.for('koinos-tx-preview.wrapped');
  const DOC = typeof document !== 'undefined' ? document : null;
  const script = DOC && DOC.currentScript ? DOC.currentScript : null;
  const attr = (name) => (script && script.getAttribute ? script.getAttribute(name) : null);

  // The frame sits next to this file when loaded from the Koinos Tools site (or a local copy of it).
  function defaultFrameUrl() {
    const own = attr('data-frame');
    if (own) return own;
    try {
      const src = new URL(script.src);
      if (src.pathname.endsWith('/sign-preview/v2/preview.js')) return new URL('frame.html', src).href;
    } catch (e) { /* not loaded from a URL */ }
    return OFFICIAL_FRAME;
  }

  const defaults = {
    frameUrl: DOC ? defaultFrameUrl() : OFFICIAL_FRAME,
    node: attr('data-node') || undefined, // a node URL, "none" (do not read the chain), or unset (mainnet node for mainnet transactions)
  };

  function cancelled(text) {
    const error = new Error(text || 'You cancelled this transaction in the preview. Nothing was signed or sent.');
    error.name = 'TxPreviewCancelled';
    error.code = 'TX_PREVIEW_CANCELLED';
    return error;
  }

  // A plain-data copy of the transaction (text): what is shown, and what the wallet will get.
  function snapshot(tx) {
    // Read the object once (JSON), then check that copy: a getter cannot answer twice.
    let text;
    try {
      text = tx && typeof tx === 'object' ? JSON.stringify(tx) : undefined;
    } catch (e) {
      text = undefined;
    }
    if (typeof text !== 'string') throw cancelled('The transaction preview could not read this transaction, so it was stopped. Nothing was signed or sent.');
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !Array.isArray(data.operations) || data.operations.length === 0) {
      throw cancelled('The transaction preview stopped this: it is not a transaction (it has no operations). Nothing was signed or sent.');
    }
    return text;
  }

  // The parts a signature covers, as text (signatures left out).
  function signedPart(t) {
    try {
      return JSON.stringify({ id: t.id, header: t.header, operations: t.operations });
    } catch (e) {
      return null;
    }
  }

  // One box at a time, in the order they were asked for.
  let queue = Promise.resolve();
  function inTurn(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  /** Shows the box for a transaction. Resolves true (Continue) or false (Cancel). */
  function preview(transaction, options) {
    const opts = Object.assign({}, defaults, options || {});
    return inTurn(() => {
      const data = JSON.parse(snapshot(transaction));
      return typeof opts.ask === 'function' ? opts.ask(data) : showBox(data, opts);
    }).then((answer) => answer === true);
  }

  // Asks about raw data (signHash, signBlock): nobody can read what it is, so the person must say
  // yes knowingly. full = the data as text (hex for a hash, the id for a block).
  function previewRaw(kind, full, opts) {
    const hex = full.length > 128 ? `${full.slice(0, 128)}… (${full.length} characters)` : full;
    return inTurn(() => (typeof opts.ask === 'function' ? opts.ask({ [kind]: full }) : showPlainBox(opts, {
      title: 'This app wants a signature we cannot read',
      text: 'It asks your wallet to sign raw data. Nobody can tell what it is: it could be a transaction that moves your tokens. Only continue if you started this on purpose and trust this app.',
      items: hex ? [`Data: ${hex}`] : [],
    }))).then((answer) => answer === true);
  }

  // Copies what the wallet returned (signatures, id…) back onto the app's own object, as wallets do.
  // Never throws: the wallet has already acted, so the app must get its answer.
  function copyBack(appTx, fromWallet) {
    if (!fromWallet || typeof fromWallet !== 'object' || fromWallet === appTx) return;
    for (const k of ['id', 'header', 'operations', 'signatures', 'wait']) {
      try {
        if (k in fromWallet) appTx[k] = fromWallet[k];
      } catch (e) { /* a frozen or read-only transaction object: leave it */ }
    }
  }

  // The wrapped versions of the three signing methods, for one signer.
  function makeMethods(target, options) {
    const opts = () => Object.assign({}, defaults, options || {});
    // Transactions this signer signed after a Continue: id -> what was signed. Sending one of them
    // (exactly, once) does not ask again.
    const signedHere = new Map();

    async function approved(tx) {
      const text = snapshot(tx);
      let ok = false;
      try {
        ok = (await preview(JSON.parse(text), opts())) === true;
      } catch (e) {
        ok = false; // anything unexpected blocks the transaction
      }
      if (!ok) throw cancelled();
      return JSON.parse(text); // a fresh plain copy of exactly what was shown
    }

    return {
      signTransaction: (fn) => async function signTransaction(tx, ...rest) {
        const shown = await approved(tx);
        const result = await fn.call(target, shown, ...rest);
        const signed = result && typeof result === 'object' ? result : shown;
        const part = signedPart(signed);
        if (typeof signed.id === 'string' && part !== null) signedHere.set(signed.id, part);
        if (result === shown) {
          copyBack(tx, shown);
          return tx;
        }
        return result;
      },
      sendTransaction: (fn) => async function sendTransaction(tx, ...rest) {
        // Read the app's object once; every check below and the wallet use that one copy.
        const copy = JSON.parse(snapshot(tx));
        let shown;
        if (Array.isArray(copy.signatures) && copy.signatures.length > 0 && typeof copy.id === 'string'
          && signedHere.get(copy.id) === signedPart(copy)) {
          signedHere.delete(copy.id); // signed here after a Continue, unchanged: send it without a second box
          shown = copy;
        } else {
          shown = await approved(copy);
        }
        const result = await fn.call(target, shown, ...rest);
        if (result && typeof result === 'object') copyBack(tx, result.transaction);
        return result;
      },
      signHash: (fn) => async function signHash(hash, ...rest) {
        let bytes;
        try {
          if (!ArrayBuffer.isView(hash) && !Array.isArray(hash)) throw new TypeError('not bytes');
          bytes = Uint8Array.from(hash);
        } catch (e) {
          throw cancelled('The transaction preview could not read the data to sign, so it was stopped. Nothing was signed.');
        }
        let ok = false;
        try {
          ok = (await previewRaw('signHash', Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''), opts())) === true;
        } catch (e) {
          ok = false;
        }
        if (!ok) throw cancelled('You cancelled this signature in the preview. Nothing was signed.');
        return fn.call(target, bytes, ...rest);
      },
      // A block signature covers any id it is given (even a transaction's): same plain box.
      signBlock: (fn) => async function signBlock(block, ...rest) {
        let copy;
        try {
          copy = JSON.parse(JSON.stringify(block));
        } catch (e) {
          copy = null;
        }
        if (!copy || typeof copy !== 'object') throw cancelled('The transaction preview could not read this block, so it was stopped. Nothing was signed.');
        let ok = false;
        try {
          ok = (await previewRaw('signBlock', String(copy.id ?? ''), opts())) === true;
        } catch (e) {
          ok = false;
        }
        if (!ok) throw cancelled('You cancelled this signature in the preview. Nothing was signed.');
        return fn.call(target, copy, ...rest);
      },
    };
  }

  /**
   * Returns the signer, except that signTransaction, sendTransaction and signHash first show the box.
   * Everything else (getAddress, provider, signMessage…) works as before.
   */
  function wrapSigner(signer, options) {
    if (!signer || (typeof signer !== 'object' && typeof signer !== 'function')) throw new TypeError('KoinosTxPreview.wrapSigner needs a signer object');
    if (signer[WRAPPED]) return signer;
    const methods = makeMethods(signer, options);
    const names = Object.keys(methods);
    // A frozen signer cannot be wrapped by a Proxy that changes its methods: use an object on top.
    const locked = names.some((n) => {
      const d = Object.getOwnPropertyDescriptor(signer, n);
      return d && !d.configurable && !d.writable;
    });
    if (locked) {
      const layer = Object.create(signer);
      Object.defineProperty(layer, WRAPPED, { value: true });
      for (const n of names) if (typeof signer[n] === 'function') Object.defineProperty(layer, n, { value: methods[n](signer[n]) });
      return layer;
    }
    return new Proxy(signer, {
      get(target, prop) {
        if (prop === WRAPPED) return true;
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        if (Object.prototype.hasOwnProperty.call(methods, prop)) return methods[prop](value);
        // A read-only, fixed property must be returned as it is (a rule of Proxy objects).
        const d = Object.getOwnPropertyDescriptor(target, prop);
        if (d && !d.configurable && !d.writable) return value;
        return value.bind(target);
      },
    });
  }

  // Kondor through its script tag (window.kondor): wrap every signer it hands out or builds.
  function wrapKondor(options) {
    const k = root.kondor;
    if (!k || typeof k.getSigner !== 'function') return false;
    if (k[WRAPPED]) return true;
    const original = k.getSigner;
    k.getSigner = function getSigner(...args) {
      return wrapSigner(original.apply(this, args), options);
    };
    if (typeof k.KondorSigner === 'function') {
      k.KondorSigner = new Proxy(k.KondorSigner, {
        construct(Target, args, newTarget) {
          return wrapSigner(Reflect.construct(Target, args, newTarget), options);
        },
      });
    }
    k[WRAPPED] = true;
    return true;
  }

  // ---- the box on screen ----

  function css(node, styles) {
    for (const [name, value] of Object.entries(styles)) node.style.setProperty(name, value);
    return node;
  }

  function button(text, primary) {
    const b = DOC.createElement('button');
    b.type = 'button';
    b.textContent = text;
    css(b, {
      font: '600 15px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      padding: '10px 18px', 'border-radius': '8px', cursor: 'pointer',
      border: primary ? '1px solid #5b3cc4' : '1px solid #c9c9d6',
      background: primary ? '#5b3cc4' : '#ffffff', color: primary ? '#ffffff' : '#1c1c22',
    });
    return b;
  }

  function randomId() {
    const bytes = new Uint8Array(16);
    root.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // A modal <dialog> in the browser's top layer, above everything else (also above the app's own
  // pop-ups), keeping keyboard focus inside. Returns { box, close, onCancel }.
  function openLayer(label) {
    const host = DOC.createElement('div');
    host.setAttribute('data-koinos-tx-preview', '');
    // The app's own styles must not hide or move the box.
    host.style.setProperty('all', 'initial', 'important');
    host.style.setProperty('display', 'contents', 'important');
    const shadow = host.attachShadow({ mode: 'open' });
    const layer = css(DOC.createElement('dialog'), {
      margin: '0', padding: '0', border: '0', width: '100vw', height: '100vh', 'max-width': '100vw', 'max-height': '100vh',
      display: 'flex', 'align-items': 'center', 'justify-content': 'center', background: 'rgba(10, 10, 20, 0.6)',
      position: 'fixed', inset: '0', 'z-index': '2147483647',
    });
    layer.setAttribute('aria-label', label);
    const box = css(DOC.createElement('div'), {
      width: 'min(560px, 94vw)', height: 'min(700px, 92vh)', background: '#ffffff', color: '#1c1c22',
      'border-radius': '14px', overflow: 'hidden', 'box-shadow': '0 12px 48px rgba(0,0,0,0.35)',
      display: 'flex', 'flex-direction': 'column', 'text-align': 'left',
      font: '15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    });
    layer.append(box);
    shadow.append(layer);
    DOC.body.append(host);
    try {
      layer.showModal();
    } catch (e) {
      layer.setAttribute('open', ''); // very old browser: a plain fixed layer
    }
    let cancelHandler = null;
    // Esc on the dialog (focus in the page): Cancel. If the browser closes the dialog anyway, that is
    // a Cancel too.
    layer.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (cancelHandler) cancelHandler();
    });
    layer.addEventListener('close', () => {
      if (cancelHandler) cancelHandler();
    });
    return {
      box,
      onCancel(fn) { cancelHandler = fn; },
      close() {
        try { layer.close(); } catch (e) { /* already closed */ }
        host.remove();
      },
    };
  }

  // Text-only content: a title, a sentence, a short list, Continue and Cancel.
  function fillPlain(box, { title, text, items }, finish) {
    const wrap = css(DOC.createElement('div'), { padding: '24px', display: 'flex', 'flex-direction': 'column', gap: '12px', 'overflow-y': 'auto', flex: '1' });
    const t = css(DOC.createElement('strong'), { 'font-size': '18px' });
    t.textContent = title;
    const p = DOC.createElement('p');
    p.textContent = text;
    const list = css(DOC.createElement('ul'), { 'overflow-wrap': 'anywhere' });
    for (const item of items.slice(0, 10)) {
      const li = DOC.createElement('li');
      li.textContent = item;
      list.append(li);
    }
    const row = css(DOC.createElement('div'), { display: 'flex', gap: '10px', 'justify-content': 'flex-end', 'flex-wrap': 'wrap', 'margin-top': 'auto' });
    const cancel = button('Cancel', true);
    const go = button('Continue to my wallet', false);
    go.disabled = true;
    setTimeout(() => { go.disabled = false; }, ENABLE_MS);
    cancel.addEventListener('click', () => finish(false));
    go.addEventListener('click', () => finish(true));
    row.append(go, cancel);
    wrap.append(t, p, list, row);
    box.replaceChildren(wrap);
    cancel.focus();
  }

  function showPlainBox(opts, content) {
    if (!DOC || !DOC.body) return Promise.reject(new Error('no page to show the preview on'));
    return new Promise((resolve) => {
      const returnFocus = DOC.activeElement;
      const ui = openLayer(content.title);
      let done = false;
      const finish = (answer) => {
        if (done) return;
        done = true;
        ui.close();
        if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
        resolve(answer === true);
      };
      ui.onCancel(() => finish(false));
      fillPlain(ui.box, content, finish);
    });
  }

  function showBox(transaction, opts) {
    if (!DOC || !DOC.body) return Promise.reject(new Error('no page to show the preview on'));
    return new Promise((resolve) => {
      const frameUrl = new URL(opts.frameUrl, root.location.href);
      const id = randomId();
      const returnFocus = DOC.activeElement;
      let done = false;
      let sent = false;
      let verdict = null; // the frame's first verdict for this transaction: { level, blocked }
      let timer = null;

      const ui = openLayer('Check this transaction before you sign it');
      const frame = css(DOC.createElement('iframe'), { width: '100%', height: '100%', border: '0', flex: '1' });
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.title = 'Check this transaction before you sign it';

      // Continue and Cancel live here, in the app's page, drawn by this pinned file (AB-141).
      const bar = css(DOC.createElement('div'), {
        display: 'flex', gap: '10px', 'justify-content': 'flex-end', 'align-items': 'center', 'flex-wrap': 'wrap',
        padding: '10px 20px 14px', 'border-top': '1px solid #e3e3ea', background: '#ffffff',
      });
      const tick = css(DOC.createElement('label'), { display: 'none', gap: '6px', 'align-items': 'center', 'margin-right': 'auto', color: '#c0392b', 'font-weight': '600' });
      const tickBox = DOC.createElement('input');
      tickBox.type = 'checkbox';
      tick.append(tickBox, DOC.createTextNode('I read the warning and still want to continue'));
      const cancel = button('Cancel', true);
      const go = button('Continue to my wallet', false);
      go.disabled = true;
      go.setAttribute('data-preview', 'continue');
      cancel.setAttribute('data-preview', 'cancel');
      tickBox.setAttribute('data-preview', 'tick');
      bar.append(tick, go, cancel);

      function allowed() {
        return !done && verdict !== null && !verdict.blocked && (verdict.level !== 'danger' || tickBox.checked);
      }
      function update() {
        go.disabled = !allowed();
      }

      function finish(answer) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        root.removeEventListener('message', onMessage);
        ui.close();
        if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
        resolve(answer === true);
      }

      // The plain box, used when the explanation cannot be loaded. Text only.
      function fallback(reason) {
        if (done) return;
        clearTimeout(timer);
        root.removeEventListener('message', onMessage);
        const items = transaction.operations.map((op) => {
          const call = op && op.call_contract;
          return call ? `Calls contract ${String(call.contract_id).slice(0, 60)}` : `Operation: ${Object.keys(op || {}).join(', ').slice(0, 60) || 'unknown'}`;
        });
        fillPlain(ui.box, {
          title: 'We could not explain this transaction',
          text: `${reason} Check it carefully in your wallet before you approve it. If you are not sure what it does, press Cancel.`,
          items,
        }, finish);
      }

      function onVerdict(data) {
        if (verdict !== null) return; // the first verdict counts; the frame can't change it later
        const level = ['ok', 'info', 'warning', 'danger'].includes(data.level) ? data.level : 'danger';
        verdict = { level, blocked: data.blocked !== false };
        clearTimeout(timer);
        if (verdict.blocked) {
          go.textContent = 'Cannot continue';
          css(go, { color: '#c0392b', 'border-color': '#c0392b' });
        } else if (level === 'danger') {
          go.textContent = 'Continue anyway';
          css(go, { color: '#c0392b', 'border-color': '#c0392b' });
          tick.style.setProperty('display', 'flex');
        }
        // a moment before Continue works: no accidental double click
        setTimeout(update, ENABLE_MS);
      }

      function onMessage(event) {
        if (event.source !== frame.contentWindow || event.origin !== frameUrl.origin) return;
        const data = event.data;
        if (!data || data.type !== MSG) return;
        if (data.kind === 'ready' && !sent) {
          sent = true;
          clearTimeout(timer);
          timer = setTimeout(() => fallback('The explanation took too long.'), VERDICT_MS);
          const node = opts.node === undefined ? undefined : (opts.node === 'none' || opts.node === null ? null : String(opts.node));
          frame.contentWindow.postMessage({ type: MSG, v: VERSION, kind: 'explain', id, transaction, node }, frameUrl.origin);
        } else if (data.kind === 'verdict' && data.id === id) {
          onVerdict(data);
        } else if (data.kind === 'answer' && data.id === id && data.confirm !== true) {
          finish(false); // the frame may only cancel (its Esc key); Continue is a click on this page's button
        }
      }

      tickBox.addEventListener('change', update);
      cancel.addEventListener('click', () => finish(false));
      go.addEventListener('click', () => {
        if (allowed()) finish(true);
      });
      ui.onCancel(() => finish(false));
      root.addEventListener('message', onMessage);
      const notLoaded = () => fallback('The explanation did not load (no connection, or this site blocks it).');
      timer = setTimeout(notLoaded, READY_MS);
      frame.addEventListener('load', () => {
        if (sent || done) return;
        clearTimeout(timer);
        timer = setTimeout(notLoaded, AFTER_LOAD_MS);
      });
      frame.src = frameUrl.href;
      ui.box.append(frame, bar);
      cancel.focus();
    });
  }

  const api = Object.freeze({
    version: String(VERSION),
    wrapSigner,
    preview,
    wrapKondor,
    isCancelled: (error) => Boolean(error && error.code === 'TX_PREVIEW_CANCELLED'),
  });
  Object.defineProperty(root, 'KoinosTxPreview', { value: api, writable: false, configurable: false, enumerable: false });

  if (attr('data-wrap') === 'kondor') {
    if (!wrapKondor()) {
      const retry = () => {
        if (!wrapKondor() && root.console) root.console.warn('Koinos transaction preview: window.kondor was not found. Load kondor before this script, or use KoinosTxPreview.wrapSigner(signer).');
      };
      if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', retry, { once: true });
      else retry();
    }
  }
}());
