/*! Koinos transaction preview v1 · MIT · https://github.com/bawcejawn/Koinos-Tools */
// Shows a person, in plain words, what a transaction will do BEFORE their wallet signs it, with
// Continue and Cancel. Cancel stops the transaction: the app's call fails and nothing is signed or
// sent. Add it to an app with one script tag, then either:
//   - data-wrap="kondor" on the tag: every Kondor signer from window.kondor.getSigner() is covered;
//   - or one line in your code:  signer = KoinosTxPreview.wrapSigner(signer);
//
// SAFETY
// - It never sees or asks for a key. It only reads the transaction and shows it; the wallet still
//   signs, and still asks the person as it always does.
// - The explanation runs in a separate, sandboxed frame from the Koinos Tools site (its own origin),
//   so nothing this script loads runs inside the app's page. The frame only reads (the token list,
//   the ABI registry and read-only node calls).
// - Fails closed: if the preview cannot be shown or answered, the transaction is stopped, unless the
//   person presses Continue on the plain fallback box.
// - If the transaction object is changed while it is shown, it is stopped.
// - v1 is frozen (apps pin it with an integrity hash). Changes go to a new version folder.
(function () {
  'use strict';

  const root = globalThis;
  if (root.KoinosTxPreview) return; // loaded twice: keep the first

  const MSG = 'koinos-tx-preview';
  const OFFICIAL_FRAME = 'https://bawcejawn.github.io/Koinos-Tools/sign-preview/v1/frame.html';
  const READY_MS = 15000; // how long the frame may take to load before the fallback box shows
  const AFTER_LOAD_MS = 4000; // loaded, but no word from it: show the plain box
  const REMEMBER_MS = 5 * 60 * 1000; // an approved transaction, once signed, may be sent without a second preview
  const WRAPPED = typeof Symbol === 'function' ? Symbol.for('koinos-tx-preview.wrapped') : '__koinosTxPreviewWrapped';
  const DOC = typeof document !== 'undefined' ? document : null;
  const script = DOC && DOC.currentScript ? DOC.currentScript : null;
  const attr = (name) => (script && script.getAttribute ? script.getAttribute(name) : null);

  // The frame sits next to this file when loaded from the Koinos Tools site (or a local copy of it).
  function defaultFrameUrl() {
    const own = attr('data-frame');
    if (own) return own;
    try {
      const src = new URL(script.src);
      if (src.pathname.endsWith('/sign-preview/v1/preview.js')) return new URL('frame.html', src).href;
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

  // A plain-data copy of the transaction: what is shown, and what must not change before signing.
  function snapshot(tx) {
    if (!tx || typeof tx !== 'object' || !Array.isArray(tx.operations) || tx.operations.length === 0) {
      throw cancelled('The transaction preview stopped this: it is not a transaction (it has no operations). Nothing was signed or sent.');
    }
    let text;
    try {
      text = JSON.stringify(tx);
    } catch (e) {
      text = undefined;
    }
    if (typeof text !== 'string') throw cancelled('The transaction preview could not read this transaction, so it was stopped. Nothing was signed or sent.');
    return text;
  }

  const approved = new Map(); // operations JSON -> time approved
  function opsKey(tx) {
    try {
      return JSON.stringify(tx.operations);
    } catch (e) {
      return null;
    }
  }
  function wasApproved(key) {
    const now = Date.now();
    for (const [k, t] of approved) if (now - t > REMEMBER_MS) approved.delete(k);
    return key !== null && approved.has(key);
  }

  // One preview at a time, in the order they were asked for.
  let queue = Promise.resolve();
  function preview(transaction, options) {
    const opts = Object.assign({}, defaults, options || {});
    const run = queue.then(() => {
      const data = JSON.parse(snapshot(transaction));
      return typeof opts.ask === 'function' ? opts.ask(data) : showModal(data, opts);
    }).then((answer) => answer === true);
    queue = run.catch(() => {});
    return run;
  }

  // Throws (TX_PREVIEW_CANCELLED) unless the person pressed Continue for exactly this transaction.
  async function guard(tx, options) {
    const before = snapshot(tx);
    const key = opsKey(tx);
    // Signing and then sending the same approved transaction asks only once.
    if (Array.isArray(tx.signatures) && tx.signatures.length > 0 && wasApproved(key)) return;
    let ok = false;
    try {
      ok = (await preview(tx, options)) === true;
    } catch (e) {
      ok = false; // anything unexpected blocks the transaction
    }
    if (!ok) throw cancelled();
    if (snapshot(tx) !== before) throw cancelled('This transaction changed while it was being shown, so it was stopped. Nothing was signed or sent.');
    if (key !== null) approved.set(key, Date.now());
  }

  /**
   * Returns the same signer, except that signTransaction and sendTransaction first show the preview.
   * Everything else (getAddress, provider, signMessage…) works as before.
   */
  function wrapSigner(signer, options) {
    if (!signer || (typeof signer !== 'object' && typeof signer !== 'function')) throw new TypeError('KoinosTxPreview.wrapSigner needs a signer object');
    if (signer[WRAPPED]) return signer;
    return new Proxy(signer, {
      get(target, prop) {
        if (prop === WRAPPED) return true;
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        if (prop === 'signTransaction' || prop === 'sendTransaction') {
          return async function previewFirst(tx, ...rest) {
            await guard(tx, options);
            return value.call(target, tx, ...rest);
          };
        }
        return value.bind(target);
      },
    });
  }

  // Kondor through its script tag (window.kondor): wrap every signer it hands out.
  function wrapKondor(options) {
    const k = root.kondor;
    if (!k || typeof k.getSigner !== 'function') return false;
    if (k[WRAPPED]) return true;
    const original = k.getSigner;
    k.getSigner = function getSigner(...args) {
      return wrapSigner(original.apply(this, args), options);
    };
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

  function showModal(transaction, opts) {
    if (!DOC || !DOC.body) return Promise.reject(new Error('no page to show the preview on'));
    return new Promise((resolve) => {
      const frameUrl = new URL(opts.frameUrl, root.location.href);
      const id = randomId();
      const returnFocus = DOC.activeElement;
      let done = false;
      let sent = false;

      const host = css(DOC.createElement('div'), {
        position: 'fixed', inset: '0', 'z-index': '2147483647', display: 'flex',
        'align-items': 'center', 'justify-content': 'center', background: 'rgba(10, 10, 20, 0.6)',
      });
      host.setAttribute('data-koinos-tx-preview', '');
      const shadow = host.attachShadow({ mode: 'open' });
      const box = css(DOC.createElement('div'), {
        width: 'min(560px, 94vw)', height: 'min(700px, 92vh)', background: '#ffffff', color: '#1c1c22',
        'border-radius': '14px', overflow: 'hidden', 'box-shadow': '0 12px 48px rgba(0,0,0,0.35)',
        display: 'flex', 'flex-direction': 'column',
        font: '15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      });
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', 'Check this transaction before you sign it');
      const frame = css(DOC.createElement('iframe'), { width: '100%', height: '100%', border: '0', flex: '1' });
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.title = 'Check this transaction before you sign it';
      frame.src = frameUrl.href;
      box.append(frame);
      shadow.append(box);

      function finish(answer) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        root.removeEventListener('message', onMessage);
        DOC.removeEventListener('keydown', onKey, true);
        host.remove();
        if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
        resolve(answer === true);
      }

      // The plain box, used when the explanation cannot be loaded. Text only.
      function fallback(reason) {
        if (done) return;
        clearTimeout(timer);
        root.removeEventListener('message', onMessage);
        const wrap = css(DOC.createElement('div'), { padding: '24px', display: 'flex', 'flex-direction': 'column', gap: '12px', 'overflow-y': 'auto' });
        const title = css(DOC.createElement('strong'), { 'font-size': '18px' });
        title.textContent = 'We could not explain this transaction';
        const p1 = DOC.createElement('p');
        p1.textContent = `${reason} Check it carefully in your wallet before you approve it. If you are not sure what it does, press Cancel.`;
        const list = DOC.createElement('ul');
        for (const op of transaction.operations.slice(0, 10)) {
          const li = DOC.createElement('li');
          const call = op && op.call_contract;
          li.textContent = call ? `Calls contract ${String(call.contract_id).slice(0, 60)}` : `Operation: ${Object.keys(op || {}).join(', ').slice(0, 60) || 'unknown'}`;
          list.append(li);
        }
        const row = css(DOC.createElement('div'), { display: 'flex', gap: '10px', 'justify-content': 'flex-end', 'margin-top': 'auto' });
        const cancel = button('Cancel', true);
        const go = button('Continue to my wallet', false);
        go.disabled = true;
        setTimeout(() => { go.disabled = false; }, 1000); // no accidental double click
        cancel.addEventListener('click', () => finish(false));
        go.addEventListener('click', () => finish(true));
        row.append(go, cancel);
        wrap.append(title, p1, list, row);
        box.replaceChildren(wrap);
        cancel.focus();
      }

      function onMessage(event) {
        if (event.source !== frame.contentWindow || event.origin !== frameUrl.origin) return;
        const data = event.data;
        if (!data || data.type !== MSG) return;
        if (data.kind === 'ready' && !sent) {
          sent = true;
          clearTimeout(timer);
          const node = opts.node === undefined ? undefined : (opts.node === 'none' || opts.node === null ? null : String(opts.node));
          frame.contentWindow.postMessage({ type: MSG, kind: 'explain', id, transaction, node }, frameUrl.origin);
        } else if (data.kind === 'answer' && data.id === id) {
          finish(data.confirm === true);
        }
      }

      function onKey(event) {
        if (event.key === 'Escape') {
          event.stopPropagation();
          finish(false);
        }
      }

      root.addEventListener('message', onMessage);
      DOC.addEventListener('keydown', onKey, true);
      const notLoaded = () => fallback('The explanation did not load (no connection, or this site blocks it).');
      let timer = setTimeout(notLoaded, READY_MS);
      // The frame finished loading but never said it was ready (an error page): do not wait long.
      frame.addEventListener('load', () => {
        if (sent || done) return;
        clearTimeout(timer);
        timer = setTimeout(notLoaded, AFTER_LOAD_MS);
      });
      DOC.body.append(host);
      frame.focus();
    });
  }

  const api = Object.freeze({
    version: '1',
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
