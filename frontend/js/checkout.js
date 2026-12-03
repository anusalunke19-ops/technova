/**
 * Shared checkout helpers for checkout-shipping, checkout-payment and
 * checkout-review.
 *
 * The browser keeps only the address, the delivery method and a request id
 * in sessionStorage. The server calculates every price and total.
 */
(function () {
  const KEY = 'technova_checkout';
  const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
    'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand',
    'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
    'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
  const SHIPPING = { standard: { label: 'Standard delivery', eta: '5–7 business days' }, express: { label: 'Express delivery', eta: '2–3 business days', cost: 199 } };

  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const write = (v) => { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* storage blocked */ } };

  function newRequestId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  const Checkout = {
    STATES,
    SHIPPING,
    get: read,
    save(patch) { const v = { ...read(), ...patch }; write(v); return v; },
    clear() { try { sessionStorage.removeItem(KEY); } catch (e) { /* storage blocked */ } },
    /** One id for each checkout attempt. A double click cannot create two orders. */
    requestId() {
      const v = read();
      if (v.clientRequestId) return v.clientRequestId;
      return Checkout.save({ clientRequestId: newRequestId() }).clientRequestId;
    },
    resetRequestId() { Checkout.save({ clientRequestId: newRequestId(), pendingOrderId: null }); },

    shippingCost(subtotal, method) {
      if (method === 'express') return 199;
      return subtotal >= 5000 ? 0 : 99;
    },

    steps(current) {
      const list = [['cart.html', 'Cart'], ['checkout-shipping.html', 'Shipping'], ['checkout-payment.html', 'Payment'], ['checkout-review.html', 'Review and pay']];
      return `<ol class="steps" aria-label="Checkout steps">${list.map(([href, l], i) => {
        const n = i + 1;
        const cls = n < current ? 'done' : n === current ? 'current' : '';
        const inner = `<span class="n">${n < current ? UI.icon('check', 14) : n}</span><span class="lbl">${l}</span>`;
        return `<li class="step ${cls}">${n < current ? `<a href="${href}" class="row" style="gap:10px">${inner}</a>` : inner}</li>`;
      }).join('')}</ol>`;
    },

    /** Loads the server cart. Sends the customer back to the cart page when checkout is not possible. */
    async loadCart() {
      const cart = await API.cart();
      if (!cart.items || cart.items.length === 0) { location.replace('cart.html'); return null; }
      if (!cart.can_checkout) {
        UI.toast((cart.issues && cart.issues[0] && cart.issues[0].message) || 'Your cart has items that need attention', 'warning');
        setTimeout(() => location.replace('cart.html'), 1200);
        return null;
      }
      return cart;
    },

    summaryHTML(cart, method = 'standard', { title = 'Order summary' } = {}) {
      const ship = Checkout.shippingCost(cart.subtotal, method);
      return `<h2 class="panel-title">${title}</h2>
        <div class="summary-items">${cart.items.map((it) => `<div class="summary-item">${UI.tile(it.product, 'no-label')}<div><div>${UI.esc(it.product.name)}</div><span class="qty-tag">Qty ${it.quantity} · ${UI.money(it.product.price)}</span></div><strong>${UI.money(it.line_total)}</strong></div>`).join('')}</div>
        <div class="summary-row"><span>Subtotal</span><span>${UI.money(cart.subtotal)}</span></div>
        <div class="summary-row"><span>${SHIPPING[method].label}</span><span>${ship ? UI.money(ship) : 'Free'}</span></div>
        <div class="summary-row"><span>GST</span><span>Included</span></div>
        <div class="summary-row total"><span>Total</span><span>${UI.money(cart.subtotal + ship)}</span></div>`;
    },

    addressHTML(a) {
      if (!a) return '<span class="muted">No address</span>';
      return `<div class="address-box"><strong>${UI.esc(a.name)}</strong><br>${UI.esc(a.line1)}${a.line2 ? `, ${UI.esc(a.line2)}` : ''}<br>${UI.esc(a.city)}, ${UI.esc(a.state)} ${UI.esc(a.pincode)}<br>India · ${UI.esc(a.phone)}${a.email ? `<br>${UI.esc(a.email)}` : ''}</div>`;
    },

    loadRazorpayScript() {
      if (window.Razorpay) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://checkout.razorpay.com/v1/checkout.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Razorpay Checkout could not load. Check your internet connection.'));
        document.head.appendChild(s);
      });
    },
  };

  window.Checkout = Checkout;
})();
