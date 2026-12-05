// Copy buttons: <button class="copy" data-copy="ID"> copies the text of the element with that id.
// Text only (textContent): nothing is ever turned into HTML.

for (const button of document.querySelectorAll('button.copy')) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    const text = document.getElementById(button.dataset.copy)?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied ✓';
    } catch {
      button.textContent = 'Select the text and press Ctrl+C';
    }
    setTimeout(() => { button.textContent = label; }, 2500);
  });
}
