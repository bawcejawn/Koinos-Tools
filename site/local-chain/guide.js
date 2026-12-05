// Tabs, copy buttons and the fund-command helper on the guide page.
// Without JavaScript every tab's steps simply show one after another.
import { fundCommand, nextTab } from './guide-logic.js';

for (const root of document.querySelectorAll('[data-tabs]')) {
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const select = (index, focus = false) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tabs[index].focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(i));
    tab.addEventListener('keydown', (event) => {
      const next = nextTab(i, tabs.length, event.key);
      if (next !== null) { event.preventDefault(); select(next, true); }
    });
  });
  select(0);
}

for (const button of document.querySelectorAll('button.copy')) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    const text = document.getElementById(button.dataset.copy)?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied ✓';
    } catch {
      button.textContent = 'Select the text below and press Ctrl+C';
    }
    setTimeout(() => { button.textContent = label; }, 2500);
  });
}

const address = document.getElementById('fund-address');
const command = document.getElementById('fund-command');
if (address && command) {
  address.addEventListener('input', () => { command.textContent = fundCommand(address.value); });
}
