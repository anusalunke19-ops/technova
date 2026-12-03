/**
 * Cart and wishlist.
 *
 * Signed-in customer: the cart lives in PostgreSQL (cart_items). Every
 * change goes to the API, and the server checks the product and the stock.
 *
 * Guest: the browser keeps only product ids and quantities. At login,
 * Auth calls mergeGuestCart(), and the server validates each line again.
 * Prices always come from the server.
 */
(function () {
  const GUEST_KEY = 'technova_guest_cart';
  const MAX_QTY = 10;

  const readGuest = () => {
    try {
      const v = JSON.parse(localStorage.getItem(GUEST_KEY) || '[]');
      return Array.isArray(v) ? v.filter((i) => i && i.productId) : [];
    } catch (e) { return []; }
  };
  const writeGuest = (items) => {
    try { localStorage.setItem(GUEST_KEY, JSON.stringify(items)); } catch (e) { /* storage blocked */ }
  };

  let wishlistIds = null; // Set of product ids for the signed-in customer

  const emit = (count) => document.dispatchEvent(new CustomEvent('technova:cart-changed', { detail: { count } }));

  const Cart = {
    MAX_QTY,
    guestItems: readGuest,

    async count() {
      if (!Auth.isLoggedIn()) return readGuest().reduce((s, i) => s + i.quantity, 0);
      try { return (await API.cart()).count || 0; } catch (e) { return 0; }
    },
    async refreshBadge() { emit(await Cart.count()); },

    async add(productId, quantity = 1) {
      quantity = Math.max(1, Math.min(MAX_QTY, parseInt(quantity, 10) || 1));
      if (Auth.isLoggedIn()) {
        const data = await API.cartAdd(productId, quantity);
        emit(data.cartCount ?? data.count);
        return data;
      }
      // Guest: ask the server for the stock first, so the guest sees the same limit.
      const stock = await API.availability(productId).catch(() => null);
      const items = readGuest();
      const line = items.find((i) => i.productId === productId);
      const next = Math.min(MAX_QTY, (line ? line.quantity : 0) + quantity);
      const available = stock && stock.inventory ? stock.inventory.available : null;
      if (available !== null && available !== undefined && next > available) {
        throw new API.ApiError(available > 0 ? `Only ${available} left in stock` : 'This product is out of stock', 409, 'INSUFFICIENT_STOCK');
      }
      if (line) line.quantity = next; else items.push({ productId, quantity: next });
      writeGuest(items);
      const count = items.reduce((s, i) => s + i.quantity, 0);
      emit(count);
      return { success: true, guest: true, message: 'Added to cart', cartCount: count };
    },

    async update(productId, quantity) {
      quantity = parseInt(quantity, 10);
      if (Auth.isLoggedIn()) {
        const data = await API.cartUpdate(productId, quantity);
        emit(data.cartCount ?? data.count);
        return data;
      }
      const items = readGuest();
      const line = items.find((i) => i.productId === productId);
      if (line) line.quantity = Math.max(1, Math.min(MAX_QTY, quantity));
      writeGuest(items);
      emit(items.reduce((s, i) => s + i.quantity, 0));
      return { success: true };
    },

    async remove(productId) {
      if (Auth.isLoggedIn()) {
        const data = await API.cartRemove(productId);
        emit(data.cartCount ?? data.count);
        return data;
      }
      const items = readGuest().filter((i) => i.productId !== productId);
      writeGuest(items);
      emit(items.reduce((s, i) => s + i.quantity, 0));
      return { success: true };
    },

    async clear() {
      if (Auth.isLoggedIn()) await API.cartClear();
      else writeGuest([]);
      emit(0);
    },

    /**
     * Returns the cart in the server format. For a guest, the page asks the
     * server for each product, so names, prices and stock are real.
     */
    async load() {
      if (Auth.isLoggedIn()) return API.cart();
      const items = readGuest();
      const lines = await Promise.all(items.map(async (i) => {
        try {
          const { product } = await API.product(i.productId);
          const available = product.stock ? product.stock.available : 0;
          return {
            productId: i.productId,
            quantity: i.quantity,
            available,
            line_total: product.price * i.quantity,
            product: { product_id: product.product_id, name: product.name, brand: product.brand, price: product.price, original_price: product.original_price, image: (product.images || [])[0] || null, category_slug: product.category_slug },
            issue: available <= 0 ? 'Out of stock' : (i.quantity > available ? `Only ${available} left` : null),
          };
        } catch (e) {
          return { productId: i.productId, quantity: i.quantity, missing: true, issue: 'This product is no longer available' };
        }
      }));
      const valid = lines.filter((l) => !l.missing);
      const subtotal = valid.reduce((s, l) => s + l.line_total, 0);
      return {
        success: true, guest: true, items: lines,
        issues: lines.filter((l) => l.issue).map((l) => ({ productId: l.productId, message: l.issue })),
        count: items.reduce((s, i) => s + i.quantity, 0),
        subtotal, total: subtotal,
        shipping_options: { standard: subtotal >= 5000 || subtotal === 0 ? 0 : 99, express: 199 },
        free_shipping_from: 5000,
        can_checkout: false,
      };
    },

    async mergeGuestCart() {
      const items = readGuest();
      if (items.length === 0) { Cart.refreshBadge(); return null; }
      try {
        const data = await API.cartMerge(items);
        writeGuest([]);
        emit(data.cartCount ?? data.count);
        if (data.skipped && data.skipped.length && window.UI) {
          UI.toast(`${data.skipped.length} item(s) from your guest cart were not added: ${data.skipped[0].message}`, 'warning');
        }
        return data;
      } catch (e) {
        return null;
      }
    },
  };

  const Wishlist = {
    async ids() {
      if (!Auth.isLoggedIn()) return new Set();
      if (wishlistIds) return wishlistIds;
      try {
        const data = await API.wishlist();
        wishlistIds = new Set((data.items || []).map((i) => i.product_id));
      } catch (e) { wishlistIds = new Set(); }
      return wishlistIds;
    },
    async toggle(productId) {
      if (!Auth.isLoggedIn()) { Auth.redirectToLogin('Sign in to use your wishlist'); return null; }
      const ids = await Wishlist.ids();
      if (ids.has(productId)) {
        await API.wishlistRemove(productId);
        ids.delete(productId);
        return false;
      }
      await API.wishlistAdd(productId);
      ids.add(productId);
      return true;
    },
    forget(productId) { if (wishlistIds) wishlistIds.delete(productId); },
    reset() { wishlistIds = null; },
  };

  document.addEventListener('technova:auth-changed', () => Wishlist.reset());

  window.Cart = Cart;
  window.Wishlist = Wishlist;
})();
