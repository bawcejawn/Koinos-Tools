// Drag and drop for every file box (upgrade pass, 2026-12-11): drop a file anywhere on a file box's form and it
// goes into that box, exactly as if it was picked with the button. Loaded by shell.js only on pages with one.
// The file never leaves the browser here: the page's own change handler reads it, as before.

export function dropTarget(input) {
  return input.closest('.form, .step-card, section, .card') ?? input.parentElement;
}

export function startDropFiles(doc = document) {
  for (const input of doc.querySelectorAll('input[type="file"]')) {
    const zone = dropTarget(input);
    if (!zone || zone.dataset.dropReady) continue;
    zone.dataset.dropReady = 'yes';
    zone.classList.add('drop-zone');
    let depth = 0;
    zone.addEventListener('dragenter', (e) => {
      if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
      depth += 1;
      zone.classList.add('drop-over');
    });
    zone.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) zone.classList.remove('drop-over');
    });
    zone.addEventListener('dragover', (e) => {
      if ([...(e.dataTransfer?.types ?? [])].includes('Files')) e.preventDefault();
    });
    zone.addEventListener('drop', (e) => {
      const files = e.dataTransfer?.files;
      if (!files?.length) return;
      e.preventDefault();
      depth = 0;
      zone.classList.remove('drop-over');
      if (input.disabled) return;
      input.files = files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
}
