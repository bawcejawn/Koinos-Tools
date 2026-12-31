// The script half of stack-table.css. Plain DOM only: it copies the page's own column names.

/** For <table class="stack"> (stack-table.css): on a phone each row is a card, and each cell says its column's name. */
export function labelCells(tbody) {
  const names = [...(tbody.closest('table')?.tHead?.rows[0]?.cells ?? [])].map((th) => th.textContent.trim());
  for (const row of tbody.rows) {
    if (row.cells.length !== names.length) continue; // a "nothing here" row across all columns
    [...row.cells].forEach((td, i) => { if (i > 0 && names[i] && names[i] !== '#') td.dataset.label = names[i]; });
  }
}
