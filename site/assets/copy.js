// Copy buttons, shared by every page. Text only (textContent and dataset): nothing is ever turned
// into HTML.
//  - In the page's HTML: <button class="copy" data-copy="ID"> copies the text of the element with
//    that id (every command box).
//  - Made by a page's script: copyButton(text) returns a button that copies `text` (addresses,
//    proposal ids, ABIs shown in results).

const DONE = 'Copied ✓';
const FAILED = 'Select the text and press Ctrl+C';

async function copy(button, text, label) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = DONE;
  } catch {
    button.textContent = FAILED;
  }
  setTimeout(() => { button.textContent = label; }, 2500);
}

for (const button of document.querySelectorAll('button.copy[data-copy]')) {
  const label = button.textContent;
  button.addEventListener('click', () => copy(button, document.getElementById(button.dataset.copy)?.textContent ?? '', label));
}

// One listener for every button made by copyButton(), including ones added later.
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('button[data-copy-text]');
  if (button) copy(button, button.dataset.copyText, button.dataset.label ?? 'Copy');
});

// A small Copy button for a value shown in results. `className` 'copy' gives the larger style.
export function copyButton(text, label = 'Copy', className = 'secondary copy-small') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.dataset.copyText = String(text);
  button.dataset.label = label;
  button.textContent = label;
  return button;
}
