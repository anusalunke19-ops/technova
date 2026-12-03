/**
 * Product comparison selection.
 *   - 2 to 4 products
 *   - all products from one category
 *   - the selection stays in localStorage, so it survives page changes
 * The server checks the same rules again on GET /api/products/compare.
 */
(function () {
  const KEY = 'technova_compare';
  const MAX = 4;

  const read = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(v) ? v.filter((p) => p && p.product_id).slice(0, MAX) : [];
    } catch (e) { return []; }
  };
  const write = (items) => {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) { /* storage blocked */ }
    document.dispatchEvent(new CustomEvent('technova:compare-changed', { detail: { items } }));
  };
  const slim = (p) => ({ product_id: p.product_id, name: p.name, brand: p.brand, category_slug: p.category_slug, image: (p.images && p.images[0]) || p.image || null });

  const Compare = {
    MAX,
    items: read,
    ids: () => read().map((p) => p.product_id),
    has: (id) => read().some((p) => p.product_id === id),
    category: () => (read()[0] || {}).category_slug || null,

    /** Returns 'added', 'removed', 'full' or 'mismatch'. */
    toggle(product, { silent = false } = {}) {
      const items = read();
      const idx = items.findIndex((p) => p.product_id === product.product_id);
      if (idx >= 0) {
        items.splice(idx, 1);
        write(items);
        Compare.syncButtons();
        if (!silent) UI.toast('Removed from comparison', 'success');
        return 'removed';
      }
      if (items.length && items[0].category_slug !== product.category_slug) {
        const current = UI.CATEGORY_NAMES[items[0].category_slug] || items[0].category_slug;
        const el = UI.toast(`You can only compare products from one category. Your list has ${UI.esc(current)}. <a href="#" data-replace>Start a new comparison</a>`, 'warning', { html: true, duration: 7000 });
        const link = el.querySelector('[data-replace]');
        if (link) link.addEventListener('click', (e) => { e.preventDefault(); write([slim(product)]); Compare.syncButtons(); el.remove(); UI.toast('New comparison started', 'success'); });
        return 'mismatch';
      }
      if (items.length >= MAX) {
        UI.toast(`You can compare at most ${MAX} products. Remove one first.`, 'warning');
        return 'full';
      }
      items.push(slim(product));
      write(items);
      Compare.syncButtons();
      if (!silent) {
        UI.toast(items.length >= 2
          ? `Added to comparison (${items.length}/${MAX}). <a href="compare.html">Compare now</a>`
          : 'Added to comparison. Add 1 more product from the same category.', 'success', { html: items.length >= 2 });
      }
      return 'added';
    },
    remove(id) { write(read().filter((p) => p.product_id !== id)); Compare.syncButtons(); },
    clear() { write([]); Compare.syncButtons(); },
    set(list) { write(list.slice(0, MAX).map(slim)); Compare.syncButtons(); },

    /** Updates every compare button on the page. */
    syncButtons() {
      const ids = new Set(Compare.ids());
      document.querySelectorAll('[data-id] button[data-action="compare"]').forEach((b) => {
        const on = ids.has(b.closest('[data-id]').dataset.id);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on);
      });
      document.querySelectorAll('[data-compare-toggle]').forEach((b) => {
        const on = ids.has(b.dataset.compareToggle);
        b.classList.toggle('active', on);
        b.querySelector('.lbl') && (b.querySelector('.lbl').textContent = on ? 'In comparison' : 'Compare');
      });
    },

    renderTray() {
      const badge = document.getElementById('compare-badge');
      const items = read();
      if (badge) { badge.textContent = items.length; badge.classList.toggle('hide', items.length === 0); }
      let tray = document.getElementById('compare-tray');
      // No tray on pages where it would cover a form or the payment flow
      const hidden = /(compare|signin|register|checkout-[a-z]+|order-confirmation)\.html$/.test(location.pathname);
      if (items.length === 0 || hidden) { if (tray) tray.remove(); document.body.classList.remove('has-tray'); return; }
      document.body.classList.add('has-tray');
      if (!tray) {
        tray = document.createElement('div');
        tray.id = 'compare-tray';
        tray.className = 'compare-tray';
        tray.setAttribute('role', 'region');
        tray.setAttribute('aria-label', 'Comparison list');
        document.body.appendChild(tray);
        tray.addEventListener('click', (e) => {
          const rm = e.target.closest('[data-remove]');
          if (rm) Compare.remove(rm.dataset.remove);
          if (e.target.closest('[data-clear]')) Compare.clear();
        });
      }
      const slots = [];
      for (let i = 0; i < MAX; i++) {
        const p = items[i];
        if (!p) { slots.push('<div class="tray-slot empty"></div>'); continue; }
        const img = p.image || `images/categories/${p.category_slug}.svg`;
        slots.push(`<div class="tray-slot ${p.image ? '' : 'fallback'}" title="${UI.esc(p.name)}"><img src="${UI.esc(img)}" alt="${UI.esc(p.name)}"><button data-remove="${UI.esc(p.product_id)}" aria-label="Remove ${UI.esc(p.name)}">×</button></div>`);
      }
      const cat = UI.CATEGORY_NAMES[items[0].category_slug] || '';
      tray.innerHTML = `<div class="tray-title"><strong>Compare ${UI.esc(cat)}</strong>${items.length} of ${MAX} selected</div>
        <div class="tray-slots">${slots.join('')}</div>
        <button class="btn btn-ghost btn-sm" data-clear>Clear</button>
        <a class="btn btn-primary btn-sm ${items.length < 2 ? 'is-loading' : ''}" href="compare.html" ${items.length < 2 ? 'aria-disabled="true" title="Select at least 2 products"' : ''}>Compare ${items.length >= 2 ? `(${items.length})` : ''}</a>`;
    },
  };

  document.addEventListener('technova:compare-changed', () => Compare.renderTray());
  // Another tab changed the selection
  window.addEventListener('storage', (e) => { if (e.key === KEY) { Compare.renderTray(); Compare.syncButtons(); } });

  window.Compare = Compare;
})();
