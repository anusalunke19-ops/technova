/**
 * Product listing with filters, sorting and pages.
 * shop.html, category.html and search.html use it.
 * All filter state is in the URL, so the back button and shared links work.
 *
 *   Listing.init({ mode: 'shop' | 'category' | 'search', fixedCategory })
 */
(function () {
  const SORTS = [
    ['relevance', 'Recommended'],
    ['popularity', 'Best selling'],
    ['newest', 'Newest first'],
    ['price_asc', 'Price: low to high'],
    ['price_desc', 'Price: high to low'],
    ['rating', 'Customer rating'],
    ['name', 'Name: A to Z'],
  ];
  const PAGE_SIZE = 12;

  function readState(fixedCategory) {
    const u = new URLSearchParams(location.search);
    return {
      q: (u.get('q') || '').trim(),
      category: fixedCategory || u.get('category') || '',
      brand: (u.get('brand') || '').split(',').filter(Boolean),
      minPrice: u.get('minPrice') || '',
      maxPrice: u.get('maxPrice') || '',
      rating: u.get('rating') || '',
      availability: u.get('availability') || '',
      featured: u.get('featured') || '',
      sort: u.get('sort') || 'relevance',
      page: Math.max(1, parseInt(u.get('page'), 10) || 1),
    };
  }

  function writeState(state, fixedCategory) {
    const u = new URLSearchParams();
    if (fixedCategory) u.set('slug', fixedCategory);
    if (state.q) u.set('q', state.q);
    if (state.category && !fixedCategory) u.set('category', state.category);
    if (state.brand.length) u.set('brand', state.brand.join(','));
    ['minPrice', 'maxPrice', 'rating', 'availability', 'featured'].forEach((k) => { if (state[k]) u.set(k, state[k]); });
    if (state.sort && state.sort !== 'relevance') u.set('sort', state.sort);
    if (state.page > 1) u.set('page', state.page);
    history.replaceState(null, '', `${location.pathname}?${u}`);
  }

  function init({ mode, fixedCategory = null, onResult } = {}) {
    const els = {
      grid: document.getElementById('product-grid'),
      filters: document.getElementById('filters'),
      count: document.getElementById('result-count'),
      sort: document.getElementById('sort'),
      active: document.getElementById('active-filters'),
      pager: document.getElementById('pager'),
      toggle: document.getElementById('filter-toggle'),
    };
    let state = readState(fixedCategory);
    let controller = null;
    let lastFacets = null;

    els.sort.innerHTML = SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    els.sort.value = SORTS.some(([v]) => v === state.sort) ? state.sort : 'relevance';
    els.sort.addEventListener('change', () => { state.sort = els.sort.value; state.page = 1; load(); });
    UI.bindCards(els.grid);
    if (els.toggle) {
      els.toggle.addEventListener('click', () => els.filters.classList.add('open'));
      els.filters.addEventListener('click', (e) => { if (e.target.closest('[data-close-filters]')) els.filters.classList.remove('open'); });
    }

    function renderFilters(facets) {
      const brandRows = (facets.brands || []).map((b) => `<label class="check"><input type="checkbox" name="brand" value="${UI.esc(b.brand)}" ${state.brand.some((x) => x.toLowerCase() === b.brand.toLowerCase()) ? 'checked' : ''}><span>${UI.esc(b.brand)}</span><span class="count">${b.count}</span></label>`).join('');
      const range = facets.price || {};
      const catRows = mode !== 'category'
        ? `<div class="filter-group"><h4>Category ${state.category ? '<button type="button" data-clear="category">Clear</button>' : ''}</h4><div class="filter-list">
            <label class="check"><input type="radio" name="category" value="" ${!state.category ? 'checked' : ''}><span>All categories</span></label>
            ${Object.entries(UI.CATEGORY_NAMES).map(([s, n]) => `<label class="check"><input type="radio" name="category" value="${s}" ${state.category === s ? 'checked' : ''}><span>${UI.esc(n)}</span></label>`).join('')}
          </div></div>` : '';
      els.filters.innerHTML = `
        <div class="row-between filter-toggle" style="margin-bottom:12px"><strong>Filters</strong><button type="button" class="btn btn-ghost btn-sm" data-close-filters>${UI.icon('x', 18)} Close</button></div>
        ${catRows}
        <div class="filter-group"><h4>Brand ${state.brand.length ? '<button type="button" data-clear="brand">Clear</button>' : ''}</h4><div class="filter-list">${brandRows || '<span class="muted small">No brands</span>'}</div></div>
        <div class="filter-group"><h4>Price (₹) ${state.minPrice || state.maxPrice ? '<button type="button" data-clear="price">Clear</button>' : ''}</h4>
          <form class="price-inputs" id="price-form">
            <input class="input" type="number" min="0" step="1" name="minPrice" placeholder="${range.min ? Math.floor(range.min) : 'Min'}" value="${UI.esc(state.minPrice)}" aria-label="Minimum price">
            <span class="muted">to</span>
            <input class="input" type="number" min="0" step="1" name="maxPrice" placeholder="${range.max ? Math.ceil(range.max) : 'Max'}" value="${UI.esc(state.maxPrice)}" aria-label="Maximum price">
            <button class="btn btn-outline btn-sm" style="grid-column:1/-1" type="submit">Apply price</button>
          </form>
          <div class="chip-row" style="margin-top:10px">
            ${[[0, 15000], [15000, 40000], [40000, 80000], [80000, '']].map(([a, b]) => `<button type="button" class="chip ${String(state.minPrice) === String(a || '') && String(state.maxPrice) === String(b) ? 'active' : ''}" data-price="${a}-${b}">${b ? `${UI.money(a)}–${UI.money(b)}` : `${UI.money(a)}+`}</button>`).join('')}
          </div>
        </div>
        <div class="filter-group"><h4>Customer rating</h4><div class="filter-list">
          ${[['', 'Any rating'], ['4', '4 ★ and above'], ['3', '3 ★ and above']].map(([v, l]) => `<label class="check"><input type="radio" name="rating" value="${v}" ${state.rating === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div></div>
        <div class="filter-group"><h4>Availability</h4><div class="filter-list">
          <label class="check"><input type="checkbox" name="availability" value="in_stock" ${state.availability === 'in_stock' ? 'checked' : ''}><span>In stock only</span></label>
          <label class="check"><input type="checkbox" name="featured" value="true" ${state.featured === 'true' ? 'checked' : ''}><span>Featured only</span></label>
        </div></div>`;
    }

    els.filters.addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === 'brand') state.brand = [...els.filters.querySelectorAll('input[name="brand"]:checked')].map((i) => i.value);
      else if (t.name === 'category') { state.category = t.value; state.brand = []; }
      else if (t.name === 'rating') state.rating = t.value;
      else if (t.name === 'availability') state.availability = t.checked ? 'in_stock' : '';
      else if (t.name === 'featured') state.featured = t.checked ? 'true' : '';
      else return;
      state.page = 1;
      load();
    });
    els.filters.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const min = f.get('minPrice'); const max = f.get('maxPrice');
      if (min && max && Number(min) > Number(max)) { UI.toast('Minimum price is higher than maximum price', 'warning'); return; }
      state.minPrice = min; state.maxPrice = max; state.page = 1; load();
    });
    els.filters.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-price]');
      if (chip) { const [a, b] = chip.dataset.price.split('-'); state.minPrice = a === '0' ? '' : a; state.maxPrice = b; state.page = 1; load(); return; }
      const clr = e.target.closest('[data-clear]');
      if (clr) {
        const k = clr.dataset.clear;
        if (k === 'brand') state.brand = [];
        if (k === 'price') { state.minPrice = ''; state.maxPrice = ''; }
        if (k === 'category') { state.category = ''; state.brand = []; }
        state.page = 1; load();
      }
    });

    function renderActive() {
      const chips = [];
      if (state.q && mode !== 'search') chips.push(['q', `“${state.q}”`]);
      if (state.category && mode !== 'category') chips.push(['category', UI.CATEGORY_NAMES[state.category] || state.category]);
      state.brand.forEach((b) => chips.push([`brand:${b}`, b]));
      if (state.minPrice || state.maxPrice) chips.push(['price', `${state.minPrice ? UI.money(state.minPrice) : '₹0'} – ${state.maxPrice ? UI.money(state.maxPrice) : 'any'}`]);
      if (state.rating) chips.push(['rating', `${state.rating}★ +`]);
      if (state.availability) chips.push(['availability', 'In stock']);
      if (state.featured) chips.push(['featured', 'Featured']);
      els.active.innerHTML = chips.length
        ? chips.map(([k, l]) => `<button class="chip active" data-remove="${UI.esc(k)}">${UI.esc(l)} <span class="x">${UI.icon('x', 14)}</span></button>`).join('') + '<button class="chip" data-remove="all">Clear all</button>'
        : '';
    }
    els.active.addEventListener('click', (e) => {
      const b = e.target.closest('[data-remove]');
      if (!b) return;
      const k = b.dataset.remove;
      if (k === 'all') state = { ...readState(fixedCategory), q: mode === 'search' ? state.q : '', category: fixedCategory || '', brand: [], minPrice: '', maxPrice: '', rating: '', availability: '', featured: '', page: 1, sort: state.sort };
      else if (k.startsWith('brand:')) state.brand = state.brand.filter((x) => x !== k.slice(6));
      else if (k === 'price') { state.minPrice = ''; state.maxPrice = ''; }
      else state[k] = '';
      state.page = 1;
      load();
    });

    function renderPager(page, pages) {
      if (pages <= 1) { els.pager.innerHTML = ''; return; }
      const nums = [];
      for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
      els.pager.innerHTML = `<button data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">${UI.icon('arrowLeft', 16)}</button>`
        + nums.map((n) => (n === '…' ? '<button disabled>…</button>' : `<button data-page="${n}" class="${n === page ? 'active' : ''}">${n}</button>`)).join('')
        + `<button data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Next page">${UI.icon('arrowRight', 16)}</button>`;
    }
    els.pager.addEventListener('click', (e) => {
      const b = e.target.closest('[data-page]');
      if (!b) return;
      state.page = parseInt(b.dataset.page, 10);
      load();
      window.scrollTo({ top: els.grid.getBoundingClientRect().top + window.scrollY - 140, behavior: 'smooth' });
    });

    async function load() {
      writeState(state, fixedCategory);
      renderActive();
      if (controller) controller.abort();
      controller = new AbortController();
      els.grid.innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton" style="aspect-ratio:3/4.4"></div>').join('');
      const params = {
        q: state.q, brand: state.brand, minPrice: state.minPrice, maxPrice: state.maxPrice, rating: state.rating,
        availability: state.availability, featured: state.featured, sort: state.sort, page: state.page, limit: PAGE_SIZE,
      };
      if (state.category) params.category = state.category;
      try {
        const data = mode === 'search' ? await API.search(params, { signal: controller.signal }) : await API.products(params, { signal: controller.signal });
        lastFacets = data.facets || lastFacets || {};
        renderFilters(lastFacets);
        const from = data.total ? (data.page - 1) * PAGE_SIZE + 1 : 0;
        const to = Math.min(data.total, data.page * PAGE_SIZE);
        els.count.textContent = data.total ? `Showing ${from}–${to} of ${data.total} products` : 'No products found';
        await UI.renderCards(els.grid, data.products, UI.emptyState('search', 'No products match these filters', 'Remove a filter or try another search word.', '<button class="btn btn-outline" data-remove="all">Clear filters</button>'));
        const clearBtn = els.grid.querySelector('[data-remove="all"]');
        if (clearBtn) clearBtn.addEventListener('click', () => els.active.querySelector('[data-remove="all"]')?.click());
        renderPager(data.page, data.pages);
        if (onResult) onResult(data, state);
      } catch (err) {
        if (err.name === 'AbortError') return;
        els.grid.innerHTML = UI.emptyState('alert', 'Products could not load', err.message, '<button class="btn btn-outline" onclick="location.reload()">Try again</button>');
        els.count.textContent = '';
      }
    }

    load();
    return { reload: load, state: () => state };
  }

  window.Listing = { init };
})();
