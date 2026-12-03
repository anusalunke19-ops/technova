/**
 * Shared page layer: header, footer, toasts, formatting and product cards.
 * Every page includes: api.js, auth.js, cart.js, compare.js, common.js.
 * A page puts <div id="site-header"></div> and <div id="site-footer"></div>
 * in its body. This file fills them.
 */
(function () {
  const P = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  const svg = (d, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" ${P} aria-hidden="true">${d}</svg>`;
  const ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2"/><circle cx="10" cy="20.5" r="1.2"/><circle cx="17" cy="20.5" r="1.2"/>',
    heart: '<path d="M12 20s-7.5-4.6-9.2-9.4C1.6 7.2 4 4 7.3 4c2 0 3.6 1.1 4.7 2.7C13.1 5.1 14.7 4 16.7 4 20 4 22.4 7.2 21.2 10.6 19.5 15.4 12 20 12 20z"/>',
    heartFill: '<path fill="currentColor" d="M12 20s-7.5-4.6-9.2-9.4C1.6 7.2 4 4 7.3 4c2 0 3.6 1.1 4.7 2.7C13.1 5.1 14.7 4 16.7 4 20 4 22.4 7.2 21.2 10.6 19.5 15.4 12 20 12 20z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    compare: '<path d="M8 3v18M16 3v18M3 8h5M16 16h5M3 16h5M16 8h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    filter: '<path d="M4 5h16l-6 7.5V19l-4 1.5v-8z"/>',
    truck: '<path d="M3 6h11v10H3zM14 9h4l3 3.5V16h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/>',
    shield: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
    refresh: '<path d="M4 12a8 8 0 0 1 13.7-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.7L4 15.5M4 20v-4.5h4.5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    star: '<path fill="currentColor" stroke="none" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
    laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
    tablet: '<rect x="4.5" y="3" width="15" height="18" rx="2"/><path d="M11 18h2"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>',
    watch: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-4h4l1 4M9 18l1 4h4l1-4M12 9.5V12l1.5 1"/>',
    camera: '<rect x="2.5" y="7" width="19" height="13" rx="2"/><path d="m8 7 1.5-3h5L16 7"/><circle cx="12" cy="13.5" r="3.5"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    gamepad: '<path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 3.6a2.4 2.4 0 0 1-4.1 1.1L15 16H9l-2 1.7a2.4 2.4 0 0 1-4.1-1.1L2.1 13A5 5 0 0 1 7 7z"/><path d="M8 10v4M6 12h4M16 11h.01M18 13h.01"/>',
  };
  const icon = (name, size) => svg(ICONS[name] || ICONS.box, size);

  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? inr.format(n) : inr2.format(n); };
  const date = (v, withTime) => {
    if (!v) return '';
    const d = new Date(v);
    return d.toLocaleDateString('en-IN', withTime
      ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const discount = (p) => (p.original_price && p.original_price > p.price ? Math.round((1 - p.price / p.original_price) * 100) : 0);
  const param = (k) => new URLSearchParams(location.search).get(k);

  /** First product photo, or the category illustration when no photo exists. */
  function image(p) {
    const src = (p.images && p.images[0]) || p.image;
    if (src) return { src, fallback: false };
    return { src: `images/categories/${p.category_slug || 'computer-accessories'}.svg`, fallback: true };
  }
  function tile(p, extraClass = '') {
    const img = image(p);
    const cat = CATEGORY_NAMES[p.category_slug] || '';
    return `<div class="ptile ${img.fallback ? 'is-fallback' : ''} ${extraClass}">
      <img src="${esc(img.src)}" alt="${esc(p.name)}" loading="lazy" onerror="this.onerror=null;this.src='images/categories/${esc(p.category_slug || 'computer-accessories')}.svg';this.parentElement.classList.add('is-fallback')">
      ${img.fallback && cat && !extraClass.includes('no-label') ? `<span class="fallback-label">${esc(cat)} · photo not available</span>` : ''}
    </div>`;
  }
  function stars(rating, size = 13) {
    const r = Math.round(Number(rating) || 0);
    let out = '<span class="stars" aria-label="' + (Number(rating) || 0).toFixed(1) + ' out of 5">';
    for (let i = 1; i <= 5; i++) out += `<span class="${i <= r ? '' : 'off'}">${svg(ICONS.star, size)}</span>`;
    return out + '</span>';
  }
  function ratingLine(p) {
    if (!p.review_count) return '<span class="muted small">No reviews yet</span>';
    return `${stars(p.rating)} <span>${Number(p.rating).toFixed(1)} (${p.review_count})</span>`;
  }
  function stockFlag(p) {
    const s = p.stock;
    if (!s || !s.tracked) return '';
    if (!s.in_stock) return '<span class="pcard-flag out">Out of stock</span>';
    if (s.low_stock) return `<span class="pcard-flag low">Only ${s.available} left</span>`;
    return '';
  }

  /** Product card HTML. The buttons work through bindCards(). */
  function card(p, { wished = false } = {}) {
    const off = discount(p);
    const out = p.stock && p.stock.tracked && !p.stock.in_stock;
    const href = `product.html?id=${encodeURIComponent(p.product_id)}`;
    const inCompare = window.Compare && Compare.has(p.product_id);
    return `<article class="pcard" data-id="${esc(p.product_id)}">
      <div class="pcard-flags">${off >= 5 ? `<span class="pcard-flag deal">−${off}%</span>` : ''}${stockFlag(p)}</div>
      <div class="pcard-tools">
        <button class="icon-btn ${wished ? 'active' : ''}" data-action="wish" title="${wished ? 'Remove from wishlist' : 'Add to wishlist'}" aria-label="Wishlist" aria-pressed="${wished}">${icon(wished ? 'heartFill' : 'heart', 17)}</button>
        <button class="icon-btn ${inCompare ? 'active' : ''}" data-action="compare" title="Compare" aria-label="Compare" aria-pressed="${inCompare}">${icon('compare', 17)}</button>
      </div>
      <a class="pcard-media" href="${href}">${tile(p)}</a>
      <div class="pcard-body">
        <div class="pcard-brand"><span>${esc(p.brand)}</span><span class="mono">${esc(p.product_id)}</span></div>
        <a class="pcard-name" href="${href}" title="${esc(p.name)}">${esc(p.name)}</a>
        <div class="pcard-rating">${ratingLine(p)}</div>
        <div class="pcard-foot">
          <div><span class="price">${money(p.price)}</span>${off >= 1 ? `<span class="price-mrp">${money(p.original_price)}</span>` : ''}</div>
          <button class="add-btn" data-action="add" ${out ? 'disabled' : ''} title="${out ? 'Out of stock' : 'Add to cart'}" aria-label="Add to cart">${icon('plus', 18)}</button>
        </div>
      </div>
    </article>`;
  }

  async function renderCards(container, products, empty) {
    if (!container) return;
    if (!products || products.length === 0) { container.innerHTML = empty || '<div class="empty-state">No products found.</div>'; return; }
    const wished = await Wishlist.ids();
    container.innerHTML = products.map((p) => card(p, { wished: wished.has(p.product_id) })).join('');
    const byId = new Map(products.map((p) => [p.product_id, p]));
    container._products = byId;
  }

  /** One delegated click handler for every card inside a container. */
  function bindCards(container) {
    if (!container || container._bound) return;
    container._bound = true;
    container.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const cardEl = btn.closest('[data-id]');
      const id = cardEl && cardEl.dataset.id;
      if (!id) return;
      e.preventDefault();
      const product = container._products && container._products.get(id);
      const action = btn.dataset.action;
      if (action === 'add') {
        await withBusy(btn, async () => {
          const r = await Cart.add(id, 1);
          toast(`${r.message || 'Added to cart'}. <a href="cart.html">View cart</a>`, 'success', { html: true });
        });
      } else if (action === 'wish') {
        await withBusy(btn, async () => {
          const added = await Wishlist.toggle(id);
          if (added === null) return;
          btn.classList.toggle('active', added);
          btn.setAttribute('aria-pressed', added);
          btn.innerHTML = icon(added ? 'heartFill' : 'heart', 17);
          toast(added ? 'Added to wishlist' : 'Removed from wishlist', 'success');
        });
      } else if (action === 'compare' && product) {
        Compare.toggle(product);
      }
    });
  }

  async function withBusy(btn, fn) {
    if (btn.classList.contains('is-loading')) return;
    btn.classList.add('is-loading');
    try { await fn(); } catch (err) { toast(err.message, 'error'); } finally { btn.classList.remove('is-loading'); }
  }
  function setLoading(btn, on, text) {
    if (!btn) return;
    if (on) {
      btn.dataset.label = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span>${text ? ` ${esc(text)}` : ''}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
    }
  }

  /* ---------------- Toasts ---------------- */
  function toast(message, type = 'info', opts = {}) {
    let stack = document.querySelector('.toast-stack');
    if (!stack) { stack = document.createElement('div'); stack.className = 'toast-stack'; stack.setAttribute('role', 'status'); document.body.appendChild(stack); }
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const ico = type === 'success' ? 'check' : type === 'error' ? 'alert' : type === 'warning' ? 'alert' : 'info';
    el.innerHTML = `${icon(ico, 18)}<div>${opts.html ? message : esc(message)}</div>`;
    stack.appendChild(el);
    setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 250); }, opts.duration || 4200);
    return el;
  }

  /* ---------------- Header / footer ---------------- */
  const CATEGORY_NAMES = {
    smartphones: 'Smartphones', laptops: 'Laptops', tablets: 'Tablets', 'headphones-earbuds': 'Headphones & Earbuds',
    smartwatches: 'Smartwatches', cameras: 'Cameras', 'computer-accessories': 'Computer Accessories', gaming: 'Gaming',
  };
  const CATEGORY_ICONS = {
    smartphones: 'phone', laptops: 'laptop', tablets: 'tablet', 'headphones-earbuds': 'headphones',
    smartwatches: 'watch', cameras: 'camera', 'computer-accessories': 'keyboard', gaming: 'gamepad',
  };

  function headerHTML() {
    const user = Auth.isLoggedIn() ? Auth.getUser() : null;
    const page = location.pathname.split('/').pop() || 'index.html';
    const activeCat = param('slug') || param('category');
    const q = param('q') || '';
    const cats = Object.entries(CATEGORY_NAMES).map(([slug, name]) =>
      `<a class="cat-link ${activeCat === slug ? 'active' : ''}" href="category.html?slug=${slug}">${icon(CATEGORY_ICONS[slug], 16)}${esc(name)}</a>`).join('');
    const account = user
      ? `<div class="account-menu" id="account-menu">
          <button class="hdr-btn" id="account-btn" aria-haspopup="true" aria-expanded="false">${icon('user')}<span class="lbl">${esc((user.name || 'Account').split(' ')[0])}</span></button>
          <div class="account-dropdown" role="menu">
            <div class="who"><strong>${esc(user.name || '')}</strong><span>${esc(user.email || '')}</span></div>
            <a href="account-profile.html">${icon('user', 17)}Profile</a>
            <a href="account-orders.html">${icon('orders', 17)}Orders and payments</a>
            <a href="wishlist.html">${icon('heart', 17)}Wishlist</a>
            <a href="help.html">${icon('help', 17)}Help</a>
            <button id="logout-btn">${icon('logout', 17)}Sign out</button>
          </div>
        </div>`
      : `<a class="hdr-btn" href="signin.html">${icon('user')}<span class="lbl">Sign in</span></a>`;
    return `<div class="announce">Razorpay Test Mode store for a DBMS project. No real money moves. Free standard delivery from ${money(5000)}.</div>
    <header class="site-header">
      <div class="container header-inner">
        <a class="logo" href="index.html" aria-label="TECHNOVA home"><img class="logo-mark" src="images/logo.svg" alt=""><span class="logo-word">TECH<span>NOVA</span></span></a>
        <form class="header-search" action="search.html" role="search">
          <span class="search-icon">${icon('search', 18)}</span>
          <input type="search" name="q" id="header-q" value="${esc(q)}" placeholder="Search phones, laptops, cameras…" autocomplete="off" aria-label="Search products" maxlength="100">
          <kbd>/</kbd>
        </form>
        <nav class="header-actions" aria-label="Account">
          <a class="hdr-btn ${page === 'compare.html' ? 'active' : ''}" href="compare.html" title="Compare">${icon('compare')}<span class="lbl">Compare</span><span class="hdr-badge hide" id="compare-badge">0</span></a>
          <a class="hdr-btn" href="wishlist.html" title="Wishlist">${icon('heart')}<span class="lbl">Wishlist</span></a>
          <a class="hdr-btn" href="cart.html" title="Cart">${icon('cart')}<span class="lbl">Cart</span><span class="hdr-badge hide" id="cart-badge">0</span></a>
          ${account}
        </nav>
      </div>
      <nav class="cat-nav" aria-label="Categories"><div class="container cat-nav-inner"><a class="cat-link ${page === 'shop.html' && !activeCat ? 'active' : ''}" href="shop.html">All products</a>${cats}</div></nav>
    </header>`;
  }

  function footerHTML() {
    return `<footer class="site-footer">
      <div class="container">
        <div class="footer-grid">
          <div class="footer-about">
            <a class="logo" href="index.html"><img class="logo-mark" src="images/logo.svg" alt=""><span class="logo-word">TECH<span>NOVA</span></span></a>
            <p>A technology store built as a hybrid database project. MongoDB keeps the product catalogue. PostgreSQL keeps customers, orders, payments and stock.</p>
            <div class="footer-stack"><span class="badge">MongoDB</span><span class="badge">PostgreSQL</span><span class="badge">Express</span><span class="badge badge-warning">Razorpay Test Mode</span></div>
          </div>
          <div><h4>Shop</h4><ul>${Object.entries(CATEGORY_NAMES).slice(0, 5).map(([s, n]) => `<li><a href="category.html?slug=${s}">${esc(n)}</a></li>`).join('')}</ul></div>
          <div><h4>More</h4><ul>${Object.entries(CATEGORY_NAMES).slice(5).map(([s, n]) => `<li><a href="category.html?slug=${s}">${esc(n)}</a></li>`).join('')}<li><a href="shop.html?sort=newest">New arrivals</a></li><li><a href="compare.html">Compare products</a></li></ul></div>
          <div><h4>Support</h4><ul><li><a href="help.html#track">Track an order</a></li><li><a href="help.html#returns">Returns</a></li><li><a href="help.html#faq">FAQ</a></li><li><a href="help.html#contact">Contact us</a></li><li><a href="account-orders.html">My orders</a></li></ul></div>
        </div>
        <div class="footer-bottom"><span>© ${new Date().getFullYear()} TECHNOVA · Academic project. Prices in INR include GST.</span><span>Product photos: Wikimedia Commons contributors (credit on each product page).</span></div>
      </div>
    </footer>`;
  }

  function renderLayout() {
    const h = document.getElementById('site-header');
    if (h) h.outerHTML = headerHTML();
    const f = document.getElementById('site-footer');
    if (f) f.outerHTML = footerHTML();

    const menu = document.getElementById('account-menu');
    if (menu) {
      const btn = document.getElementById('account-btn');
      btn.addEventListener('click', (e) => { e.stopPropagation(); const open = menu.classList.toggle('open'); btn.setAttribute('aria-expanded', open); });
      document.addEventListener('click', () => menu.classList.remove('open'));
      document.getElementById('logout-btn').addEventListener('click', () => Auth.logout());
    }
    const q = document.getElementById('header-q');
    if (q) {
      q.closest('form').addEventListener('submit', (e) => { if (!q.value.trim()) e.preventDefault(); });
      document.addEventListener('keydown', (e) => {
        if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
      });
    }
    document.addEventListener('technova:cart-changed', (e) => setBadge('cart-badge', e.detail.count));
    Cart.refreshBadge();
    if (window.Compare) Compare.renderTray();
  }

  function setBadge(id, n) {
    const b = document.getElementById(id);
    if (!b) return;
    b.textContent = n > 99 ? '99+' : n;
    b.classList.toggle('hide', !n);
  }

  function emptyState(iconName, title, text, actionHTML = '') {
    return `<div class="empty-state">${icon(iconName, 48)}<h3>${esc(title)}</h3><p>${esc(text)}</p>${actionHTML}</div>`;
  }
  const loading = (text = 'Loading…') => `<div class="loading-block"><span class="spinner"></span><span>${esc(text)}</span></div>`;
  const statusPill = (s) => `<span class="status ${esc(s)}"><span class="dot"></span>${esc(String(s || '').replace(/_/g, ' '))}</span>`;

  window.UI = {
    icon, ICONS, money, date, esc, discount, param, image, tile, stars, ratingLine, card, renderCards, bindCards,
    toast, setLoading, withBusy, setBadge, emptyState, loading, statusPill, CATEGORY_NAMES, CATEGORY_ICONS,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderLayout);
  else renderLayout();
})();
