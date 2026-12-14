// Phone layout for data tables.
//
// Tables marked with the `m-stack` class turn into stacked cards below 768px (see index.css), so nothing has
// to scroll sideways. A card shows each cell under its column heading, so every cell needs a `data-label`.
// Rather than hand-labelling every <td> in every table, this watches the page and copies the header text onto
// the cells of each `.m-stack` table as rows are rendered. It only reads the DOM and sets attributes; it never
// touches React state.

const norm = (s: string | null) => (s || '').replace(/\s+/g, ' ').trim();

function setAttr(el: Element, name: string, value: string | null) {
  if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); return; }
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function labelTable(table: HTMLTableElement) {
  const headRow = table.tHead?.rows[0];
  if (!headRow) return;
  const heads: string[] = [];
  for (const th of Array.from(headRow.cells)) {
    for (let i = 0; i < (th.colSpan || 1); i++) heads.push(norm(th.textContent));
  }
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const span = cell.colSpan || 1;
        const head = span === 1 ? heads[col] ?? '' : '';
        col += span;
        let role: string | null = null;
        if (/^(actions?|quick)$/i.test(head) || (head === '' && span === 1 && cell.querySelector('button'))) role = 'actions';
        else if (/^amount$/i.test(head)) role = 'amount';
        setAttr(cell, 'data-label', role || !head ? null : head);
        setAttr(cell, 'data-role', role);
      }
    }
  }
}

export function initStackTables() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  const pending = new Set<HTMLTableElement>();
  let raf = 0;
  const flush = () => {
    raf = 0;
    pending.forEach(labelTable);
    pending.clear();
  };
  const queue = (node: Node) => {
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return;
    const own = el.closest<HTMLTableElement>('table.m-stack');
    if (own) pending.add(own);
    else el.querySelectorAll<HTMLTableElement>('table.m-stack').forEach((t) => pending.add(t));
    if (pending.size && !raf) raf = requestAnimationFrame(flush);
  };
  new MutationObserver((muts) => {
    for (const m of muts) m.addedNodes.forEach(queue);
  }).observe(document.body, { childList: true, subtree: true });
  queue(document.body);
}
