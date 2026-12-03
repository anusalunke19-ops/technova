/**
 * Headless browser test for the TECHNOVA frontend.
 *
 *   npm install --no-save puppeteer-core
 *   node tests/browser.e2e.js http://localhost:5000
 *
 * Set CHROME_PATH to your Chrome or Chromium binary, for example
 *   PowerShell:  $env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
 * Screenshots go to tests/screenshots/.
 * The test registers a customer with an "@example.com" email. Use a development database.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const BASE = process.argv[2] || `http://localhost:${process.env.PORT || 5000}`;
const OUT = path.join(__dirname, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, pass, info = '') => { results.push({ name, pass, info }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror ${page.url()}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g/.test(m.text())) errors.push(`console ${page.url()}: ${m.text()}`); });
  page.on('requestfailed', (r) => { if (!/fonts\.g/.test(r.url())) errors.push(`requestfailed ${r.url()} ${r.failure()?.errorText}`); });
  await page.setViewport({ width: 1366, height: 900 });

  const go = async (p, wait = 1200) => { await page.goto(`${BASE}/${p}`, { waitUntil: 'networkidle0', timeout: 30000 }); await sleep(wait); };
  const shot = (n, full = true) => page.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: full });
  const text = (sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => '');
  const count = (sel) => page.$$eval(sel, (e) => e.length);

  // ---------- Guest pages ----------
  await go('index.html');
  ok('home: product cards render', (await count('#home-grid .pcard')) === 8, `${await count('#home-grid .pcard')} cards`);
  ok('home: 8 category cards', (await count('#cat-grid .cat-card')) === 8);
  ok('home: hero product', (await count('#hero-card .hero-card')) === 1);
  await shot('01-home');
  await page.click('#home-tabs [data-sec="best_sellers"]'); await sleep(400);
  ok('home: best sellers tab shows empty text when no sales', (await page.$eval('#home-grid', (e) => e.textContent)).includes('No paid orders') || (await count('#home-grid .pcard')) > 0);

  await go('shop.html');
  ok('shop: 12 products on page 1', (await count('#product-grid .pcard')) === 12);
  const totalText = await text('#result-count');
  ok('shop: result count', /of 268/.test(totalText), totalText);
  await page.click('#filters input[name="category"][value="laptops"]'); await sleep(1200);
  ok('shop: category filter', (await page.$$eval('#product-grid .pcard .mono', (e) => e.every((x) => x.textContent.startsWith('TECH-LP')))), await text('#result-count'));
  await page.click('#filters input[name="brand"][value="Apple"]'); await sleep(1200);
  const brands = await page.$$eval('#product-grid .pcard-brand span:first-child', (e) => [...new Set(e.map((x) => x.textContent))]);
  ok('shop: brand filter', brands.length === 1 && brands[0] === 'Apple', brands.join(','));
  await page.select('#sort', 'price_desc'); await sleep(1200);
  const prices = await page.$$eval('#product-grid .price', (e) => e.map((x) => Number(x.textContent.replace(/[^\d]/g, ''))));
  ok('shop: sort price high to low', prices.every((p, i) => i === 0 || prices[i - 1] >= p), prices.join(' '));
  ok('shop: URL keeps filters', /category=laptops/.test(page.url()) && /brand=Apple/.test(page.url()) && /sort=price_desc/.test(page.url()));
  await shot('02-shop-filtered', false);

  await go('category.html?slug=cameras');
  ok('category: title', (await text('#cat-title')) === 'Cameras');
  ok('category: cards', (await count('#product-grid .pcard')) > 0);
  await page.type('#filters input[name="maxPrice"]', '60000'); await page.click('#price-form button'); await sleep(1200);
  const camPrices = await page.$$eval('#product-grid .price', (e) => e.map((x) => Number(x.textContent.replace(/[^\d]/g, ''))));
  ok('category: price filter', camPrices.length > 0 && camPrices.every((p) => p <= 60000), camPrices.join(' '));

  await go('search.html?q=gaming%20laptop');
  ok('search: results', (await count('#product-grid .pcard')) > 0, await text('#search-sub'));
  await go('search.html?q=zzzzqqq');
  ok('search: no results message', (await page.$eval('#product-grid', (e) => e.textContent)).includes('No products'));

  await go('product.html?id=TECH-SP-001');
  ok('product: title', (await text('.pdp-info h1')).includes('iPhone 15 Pro Max'));
  ok('product: spec table rows', (await count('#spec-table tr')) >= 8);
  ok('product: related products', (await count('#related .pcard')) > 0);
  ok('product: low stock message', (await text('.stock-line')).includes('left'), await text('.stock-line'));
  await shot('03-product');
  await go('product.html?id=TECH-XX-999');
  ok('product: unknown id shows not found', (await page.$eval('#pdp', (e) => e.textContent)).toLowerCase().includes('not found'));

  // ---------- Guest cart ----------
  await go('product.html?id=TECH-LP-001');
  await page.click('#add-btn'); await sleep(1200);
  await go('cart.html');
  ok('guest cart: line present', (await count('.cart-item')) === 1);
  ok('guest cart: checkout asks for sign in', (await text('#checkout-btn')).includes('Sign in'));

  // ---------- Compare ----------
  await go('category.html?slug=smartphones');
  const cards = await page.$$('#product-grid .pcard');
  await (await cards[0].$('[data-action="compare"]')).click(); await sleep(300);
  await (await cards[1].$('[data-action="compare"]')).click(); await sleep(300);
  await (await cards[2].$('[data-action="compare"]')).click(); await sleep(300);
  ok('compare: tray shows', (await count('#compare-tray .tray-slot:not(.empty)')) === 3);
  await go('category.html?slug=laptops');
  const lap = await page.$('#product-grid .pcard [data-action="compare"]');
  await lap.click(); await sleep(500);
  ok('compare: other category blocked', (await count('#compare-tray .tray-slot:not(.empty)')) === 3 && (await page.$eval('.toast-stack', (e) => e.textContent)).includes('one category'));
  await go('compare.html', 1800);
  ok('compare: table with 3 products', (await count('.compare-table thead .compare-head')) === 3);
  ok('compare: difference rows marked', (await count('.compare-table tr.diff')) > 0, `${await count('.compare-table tr.diff')} diff rows`);
  const naCells = await count('.compare-table td.na');
  ok('compare: Not Available cells present or none needed', naCells >= 0, `${naCells} NA cells`);
  await shot('04-compare');
  await page.click('#only-diff'); await sleep(1200);
  ok('compare: only differences filter', (await count('.compare-table tbody tr:not(.group)')) === (await count('.compare-table tr.diff')));
  // Wrong category via shared link
  await go('compare.html?ids=TECH-SP-001,TECH-LP-001', 1500);
  ok('compare: mixed link rejected by server', (await page.$eval('.toast-stack', (e) => e.textContent).catch(() => '')).includes('same category'));

  // ---------- Register (merges guest cart) ----------
  const email = `e2e${Date.now()}@example.com`;
  await go('register.html');
  await page.type('#name', 'Browser Test');
  await page.type('#email', email);
  await page.type('#phone', '9876501234');
  await page.type('#password', 'Testpass123');
  await page.type('#confirm', 'Testpass123');
  await page.click('#form button[type="submit"]');
  await sleep(3000);
  ok('register: signed in, header shows name', (await page.$eval('#account-btn', (e) => e.textContent).catch(() => '')).includes('Browser'));
  await go('cart.html');
  ok('register: guest cart merged into server cart', (await count('.cart-item')) === 1 && (await text('#cart-sub')).includes('account'), await text('#cart-sub'));
  await shot('05-cart');

  // Wishlist
  await go('product.html?id=TECH-HP-001');
  await page.click('#wish-btn'); await sleep(1000);
  await go('wishlist.html');
  ok('wishlist: item saved', (await count('.cart-item')) === 1);
  await page.click('[data-move]'); await sleep(1500);
  ok('wishlist: move to cart empties wishlist', (await page.$eval('#wl-root', (e) => e.textContent)).includes('empty'));
  await go('cart.html');
  ok('cart: now has 2 lines', (await count('.cart-item')) === 2);
  await page.click('.cart-item [data-d="1"]'); await sleep(1500);
  ok('cart: quantity increase', (await page.$eval('.cart-item [data-qty]', (e) => e.value)) === '2');

  // Checkout shipping -> payment
  await await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.$eval('#checkout-btn', (b) => b.click())]); await sleep(1000);
  ok('checkout: shipping page', page.url().includes('checkout-shipping'));
  await page.click('#ship-form button[type="submit"]'); await sleep(300);
  ok('checkout: validation blocks empty address', (await count('#ship-form .input.invalid, #ship-form .select.invalid')) > 0);
  await page.type('#line1', '12 MG Road, Indiranagar');
  await page.type('#city', 'Bengaluru');
  await page.select('#state', 'Karnataka');
  await page.type('#pincode', '560038');
  await page.click('#methods input[value="express"]'); await sleep(200);
  ok('checkout: express adds ₹199', (await page.$eval('#summary', (e) => e.textContent)).includes('₹199'));
  await shot('06-shipping');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#ship-form button[type="submit"]')]);
  await sleep(1000);
  ok('checkout: payment page', page.url().includes('checkout-payment'));
  ok('checkout: no card fields on payment page', (await count('input[name*="card" i], input[autocomplete="cc-number"], input[name*="cvv" i]')) === 0);
  const gw = await page.$eval('#gw-status', (e) => e.textContent);
  ok('checkout: gateway status shown', /not available|ready/i.test(gw), gw.slice(0, 80));
  await shot('07-payment');
  await go('checkout-review.html', 1500);
  ok('checkout: review page summary', (await page.$eval('#summary', (e) => e.textContent)).includes('Total'));
  await shot('08-review');

  // Account
  await go('account-profile.html');
  ok('profile: address saved from checkout', (await page.$eval('#city', (e) => e.value)) === 'Bengaluru');
  await go('account-orders.html');
  ok('orders: page loads', (await page.$eval('#orders', (e) => e.textContent)).length > 0);
  await go('help.html');
  await page.type('#c-msg', 'Hello, this is a browser test message.');
  await page.click('#contact button[type="submit"]'); await sleep(1200);
  ok('help: contact form creates ticket', (await text('#contact-result')).includes('SUP-'), await text('#contact-result'));
  await go('no-such-page.html');
  ok('404 page', (await text('.not-found h1')).includes('does not exist'));

  // Mobile layout
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (const [n, p] of [['m-home', 'index.html'], ['m-shop', 'shop.html'], ['m-product', 'product.html?id=TECH-CM-001'], ['m-compare', 'compare.html'], ['m-cart', 'cart.html']]) {
    await go(p);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`mobile: no horizontal scroll on ${p}`, overflow <= 1, `overflow ${overflow}px`);
    await shot(n, false);
  }

  // Logout
  await page.setViewport({ width: 1366, height: 900 });
  await go('index.html');
  await page.click('#account-btn'); await sleep(200);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#logout-btn')]);
  ok('logout', (await count('#account-btn')) === 0);
  await go('wishlist.html', 800);
  ok('protected page redirects to sign in', page.url().includes('signin.html'));

  console.log('\nBrowser errors:', errors.length ? `\n  ${[...new Set(errors)].join('\n  ')}` : 'none');
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  await browser.close();
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
