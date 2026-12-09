// A greyed-out button says why (UX fix 12). Give it data-why-off="plain reason" and this shows the reason
// in a small line right under the button while it is greyed out, and hides it once the button works.
// Text only (textContent), never HTML.

const LINE = 'why-off';

function sync(button) {
  let line = button.nextElementSibling;
  if (!(line && line.classList.contains(LINE) && line.dataset.for === button.id)) line = null;
  if (button.disabled) {
    if (!line) {
      line = document.createElement('span');
      line.className = `hint ${LINE}`;
      line.dataset.for = button.id;
      button.insertAdjacentElement('afterend', line);
    }
    line.textContent = button.dataset.whyOff;
    line.hidden = false;
  } else if (line) {
    line.hidden = true;
  }
}

export function startWhyOff(root = document) {
  const buttons = [...root.querySelectorAll('button[data-why-off]')];
  if (!buttons.length) return null;
  for (const b of buttons) sync(b);
  const watch = new MutationObserver((changes) => {
    for (const c of changes) if (c.target instanceof HTMLButtonElement && c.target.dataset.whyOff) sync(c.target);
  });
  for (const b of buttons) watch.observe(b, { attributes: true, attributeFilter: ['disabled'] });
  return watch;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => startWhyOff());
  else startWhyOff();
}
