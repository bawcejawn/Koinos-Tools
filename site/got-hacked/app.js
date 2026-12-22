// I think I got hacked: the page. No network, no wallet calls, nothing stored or sent. The plan's links open the
// Koinos Tools page for each step, filled in with the address typed here. Everything is shown as text.
import { planLinks, readAddress } from '../lib/tools/got-hacked/src/got-hacked.js';

const $ = (id) => document.getElementById(id);
const done = new Set(); // ticks live only while the page is open

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((x) => x != null));
  return node;
}

function render(address) {
  const network = new URLSearchParams(location.search).get('network') === 'local' ? 'local' : 'mainnet';
  const steps = planLinks(address, { network });
  $('plan').replaceChildren(...steps.map((s, i) => {
    const box = make('input', { type: 'checkbox', id: `done-${s.id}`, checked: done.has(s.id) });
    box.addEventListener('change', () => {
      if (box.checked) done.add(s.id); else done.delete(s.id);
      li.classList.toggle('done', box.checked);
      markNext(steps);
    });
    const li = make('li', { class: `hack-step${done.has(s.id) ? ' done' : ''}`, id: `step-${s.id}` },
      make('span', { class: 'now-tag', text: 'Do this now' }),
      make('h3', { text: `${i + 1}. ${s.title}` }),
      make('p', { text: s.do }),
      make('p', { class: 'hint', text: `Why: ${s.why}` }),
      make('p', { class: 'actions' },
        s.href ? make('a', { class: 'button', href: s.href, target: '_blank', rel: 'noopener', text: `Open: ${s.title}` }) : null,
        make('label', { class: 'check-line', for: `done-${s.id}` }, box, ' Done')));
    return li;
  }));
  markNext(steps);
}

// The first step not ticked is the one to do: big and marked. The others stay readable, only quieter.
function markNext(steps) {
  const next = steps.find((s) => !done.has(s.id));
  for (const s of steps) $(`step-${s.id}`).classList.toggle('is-next', s === next);
  $('plan-count').textContent = `${done.size} of ${steps.length} done`;
  $('plan-bar').max = steps.length;
  $('plan-bar').value = done.size;
}

async function useAddress() {
  const status = $('status');
  try {
    const address = await readAddress($('address').value);
    render(address);
    status.textContent = address ? 'Each step now opens for this wallet.' : '';
    status.className = address ? 'result ok' : 'result';
  } catch (e) {
    render(null);
    status.textContent = e.message;
    status.className = 'result bad';
  }
}

$('use').addEventListener('click', useAddress);
$('address').addEventListener('change', useAddress);
const fromLink = new URLSearchParams(location.search).get('address');
if (fromLink) $('address').value = fromLink.slice(0, 40);
useAddress();
