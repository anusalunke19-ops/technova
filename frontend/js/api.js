/**
 * TECHNOVA API client.
 * When served by Express on port 5000 (or in production), calls use '/api'.
 * When loaded via VS Code Live Server (port 5500, etc.) or file://, calls target http://localhost:5000/api.
 */
(function () {
  const isDirectBackend = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') && location.port === '5000';
  const isLocalDev = location.protocol === 'file:' || ((location.hostname === 'localhost' || location.hostname === '127.0.0.1') && !isDirectBackend);
  const BASE = isLocalDev ? `http://${location.hostname === '127.0.0.1' ? '127.0.0.1' : 'localhost'}:5000/api` : '/api';
  const TOKEN_KEY = 'technova_token';
  const USER_KEY = 'technova_user';

  class ApiError extends Error {
    constructor(message, status, code, data) {
      super(message);
      this.status = status;
      this.code = code;
      this.data = data;
    }
  }

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }

  async function request(method, path, body, opts = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    let res;
    try {
      res = await fetch(BASE + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: opts.signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new ApiError('Cannot reach the TECHNOVA server. Check that the backend is running.', 0, 'NETWORK');
    }

    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }

    if (res.status === 401 && token && !opts.keepSession) {
      // The token expired or is not valid. Remove the old session.
      try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) { /* storage blocked */ }
      document.dispatchEvent(new CustomEvent('technova:session-expired'));
    }
    if (!res.ok || (data && data.success === false)) {
      const msg = (data && (data.message || (data.errors && data.errors[0] && data.errors[0].msg))) || `Request failed (HTTP ${res.status})`;
      throw new ApiError(msg, res.status, data && data.code, data);
    }
    return data;
  }

  const qs = (params) => {
    const u = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) return;
      u.set(k, Array.isArray(v) ? v.join(',') : String(v));
    });
    const s = u.toString();
    return s ? `?${s}` : '';
  };

  window.API = {
    BASE,
    TOKEN_KEY,
    USER_KEY,
    ApiError,
    getToken,
    request,
    get: (p, o) => request('GET', p, undefined, o),
    post: (p, b, o) => request('POST', p, b === undefined ? {} : b, o),
    put: (p, b, o) => request('PUT', p, b === undefined ? {} : b, o),
    del: (p, o) => request('DELETE', p, undefined, o),
    qs,

    // Catalogue (MongoDB)
    products: (params, o) => request('GET', `/products${qs(params)}`, undefined, o),
    search: (params, o) => request('GET', `/products/search${qs(params)}`, undefined, o),
    product: (id) => request('GET', `/products/${encodeURIComponent(id)}`),
    home: () => request('GET', '/products/home'),
    compare: (ids) => request('GET', `/products/compare${qs({ ids })}`),
    categories: () => request('GET', '/categories'),
    category: (slug) => request('GET', `/categories/${encodeURIComponent(slug)}`),
    addReview: (id, body) => request('POST', `/products/${encodeURIComponent(id)}/reviews`, body),

    // Account (PostgreSQL)
    register: (body) => request('POST', '/auth/register', body, { keepSession: true }),
    login: (body) => request('POST', '/auth/login', body, { keepSession: true }),
    logout: () => request('POST', '/auth/logout', {}, { keepSession: true }),
    me: () => request('GET', '/auth/me'),
    profile: () => request('GET', '/customers/profile'),
    updateProfile: (body) => request('PUT', '/customers/profile', body),
    changePassword: (body) => request('PUT', '/customers/password', body),

    // Cart and wishlist (PostgreSQL)
    cart: () => request('GET', '/cart'),
    cartAdd: (productId, quantity) => request('POST', '/cart', { productId, quantity }),
    cartUpdate: (productId, quantity) => request('PUT', `/cart/${encodeURIComponent(productId)}`, { quantity }),
    cartRemove: (productId) => request('DELETE', `/cart/${encodeURIComponent(productId)}`),
    cartClear: () => request('DELETE', '/cart'),
    cartMerge: (items) => request('POST', '/cart/merge', { items }),
    wishlist: () => request('GET', '/wishlist'),
    wishlistAdd: (productId) => request('POST', '/wishlist', { productId }),
    wishlistRemove: (productId) => request('DELETE', `/wishlist/${encodeURIComponent(productId)}`),
    wishlistToCart: (productId) => request('POST', `/wishlist/${encodeURIComponent(productId)}/move-to-cart`, {}),

    // Orders and payments (PostgreSQL + Razorpay Test Mode)
    createOrder: (body) => request('POST', '/orders', body),
    orders: (status) => request('GET', `/orders${qs({ status })}`),
    order: (id) => request('GET', `/orders/${encodeURIComponent(id)}`),
    cancelOrder: (id) => request('POST', `/orders/${encodeURIComponent(id)}/cancel`, {}),
    paymentConfig: () => request('GET', '/payments/config'),
    payments: () => request('GET', '/payments'),
    rzpCreate: (orderId) => request('POST', '/payments/razorpay/create-order', { order_id: orderId }),
    rzpVerify: (body) => request('POST', '/payments/razorpay/verify', body),
    rzpFailure: (body) => request('POST', '/payments/razorpay/failure', body),
    rzpCancel: (orderId) => request('POST', '/payments/razorpay/cancel', { order_id: orderId }),
    availability: (productId) => request('GET', `/inventory/${encodeURIComponent(productId)}`),

    // Support
    contact: (body) => request('POST', '/support/contact', body),
    returnRequest: (body) => request('POST', '/support/returns', body),
    track: (orderId, email) => request('GET', `/support/track/${encodeURIComponent(orderId)}${qs({ email })}`),
  };
})();
