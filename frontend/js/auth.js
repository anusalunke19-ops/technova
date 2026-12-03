/**
 * Session handling. The JWT comes from POST /api/auth/login or /register.
 * The browser keeps it in localStorage. The server checks it on every
 * protected request. This file never decides access by itself.
 */
(function () {
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage blocked */ } },
  };

  function decode(token) {
    try {
      const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
    } catch (e) { return null; }
  }

  const Auth = {
    getToken: () => store.get(API.TOKEN_KEY),
    getUser() {
      const raw = store.get(API.USER_KEY);
      try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
    },
    isLoggedIn() {
      const t = Auth.getToken();
      if (!t) return false;
      const p = decode(t);
      if (!p || (p.exp && p.exp * 1000 < Date.now())) { Auth.clear(); return false; }
      return true;
    },
    isAdmin() { const u = Auth.getUser(); return Boolean(u && u.role === 'admin'); },
    setSession(token, customer) {
      store.set(API.TOKEN_KEY, token);
      store.set(API.USER_KEY, JSON.stringify(customer || {}));
      document.dispatchEvent(new CustomEvent('technova:auth-changed'));
    },
    clear() {
      store.del(API.TOKEN_KEY);
      store.del(API.USER_KEY);
      document.dispatchEvent(new CustomEvent('technova:auth-changed'));
    },

    /** Login, then copy the guest cart into the customer's server cart. */
    async login(email, password) {
      const data = await API.login({ email, password });
      Auth.setSession(data.token, data.customer);
      await Cart.mergeGuestCart();
      return data;
    },
    async register(payload) {
      const data = await API.register(payload);
      Auth.setSession(data.token, data.customer);
      await Cart.mergeGuestCart();
      return data;
    },
    async logout() {
      try { await API.logout(); } catch (e) { /* the token is removed anyway */ }
      Auth.clear();
      location.href = 'index.html';
    },

    /** Sends the visitor to sign in and back to this page after login. */
    redirectToLogin(message) {
      const next = location.pathname.split('/').pop() + location.search;
      const q = new URLSearchParams({ next });
      if (message) q.set('msg', message);
      location.href = `signin.html?${q}`;
    },
    requireAuth(message) {
      if (Auth.isLoggedIn()) return true;
      Auth.redirectToLogin(message || 'Sign in to continue');
      return false;
    },
    /** Only accepts a local page name, so a link cannot send the visitor to another site. */
    safeNext(fallback = 'index.html') {
      const n = new URLSearchParams(location.search).get('next') || '';
      return /^[a-z0-9-]+\.html(\?[^#]*)?$/i.test(n) ? n : fallback;
    },
  };

  document.addEventListener('technova:session-expired', () => {
    if (window.UI) UI.toast('Your session ended. Sign in again.', 'warning');
  });

  window.Auth = Auth;
})();
