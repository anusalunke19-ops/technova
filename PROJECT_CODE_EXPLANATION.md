# TECHNOVA: Code Explanation

This document explains the folders, the files and the main code paths of TECHNOVA. For the database theory, read `DBMS_VIVA_GUIDE.md`. For SQL and MongoDB commands, read `SQL_COMMANDS.md`.

## 1. Folder layout

```
dbms/
├── backend/                  Node.js + Express API, also serves the frontend
│   ├── server.js             App start, middleware, routes, expiry job
│   ├── config/               Database connections, Razorpay, category definitions
│   ├── controllers/          One file for each API area
│   ├── middleware/           JWT auth, admin check, error handler
│   ├── models/mongo/         Mongoose models (Category, Product)
│   ├── models/pg/schema.sql  PostgreSQL schema (idempotent)
│   ├── services/             Inventory and payment logic shared by controllers
│   ├── utils/                Validation, product lookup
│   ├── seeds/                Catalogue data, Excel generator, importer, admin script
│   └── tests/                api.test.js, browser.e2e.js
├── frontend/                 HTML pages, css/, js/, images/
├── docs/archive/             Old documents (not current)
└── *.md                      Current documents
```

## 2. Server start (`backend/server.js`)

1. Load `backend/.env`. Stop if `JWT_SECRET` is missing or shorter than 16 characters.
2. Add CORS. Allowed origins: the server itself and the comma-separated `FRONTEND_URL` list.
3. Add `express.json` with a 200 kB limit. The `verify` hook keeps `req.rawBody` for the webhook signature.
4. Mount the API routes under `/api`. An unknown `/api` path returns JSON 404.
5. Serve `frontend/` as static files (`extensions: ['html']`). An unknown page returns `404.html`.
6. Connect MongoDB and PostgreSQL. If `PG_AUTO_MIGRATE` is not `false`, apply `models/pg/schema.sql`.
7. Start the expiry job. Every 2 minutes, `paymentService.expireStaleOrders()` handles unpaid orders after `ORDER_PAYMENT_WINDOW_MINUTES`.
8. On SIGINT or SIGTERM, stop the job and close both database pools.

## 3. Configuration (`backend/config/`)

| File | Job |
|---|---|
| `mongodb.js` | Connects Mongoose to `MONGODB_URI` |
| `postgresql.js` | `pg.Pool` from `DATABASE_URL` or `PG_*`. Exports `pool`, `withTransaction(fn)` (BEGIN, COMMIT, ROLLBACK on error) and `applySchema()` |
| `razorpay.js` | Reads the Razorpay keys. Rejects placeholders and live keys. Exports the SDK client, `verifyPaymentSignature`, `verifyWebhookSignature` and the public config |
| `categories.js` | The 8 categories: name, slug, product id prefix, icon, `spec_keys` |

## 4. API routes

All responses are JSON with `success: true` or `success: false` plus `message` and sometimes `code`.

| Area | Method and path | Auth | Controller |
|---|---|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | `me` needs a token | `authController` |
| Products | `GET /api/products` (filters, sort, page, facets) | none | `productController` |
| | `GET /api/products/search?q=` | none | |
| | `GET /api/products/home` (featured, trending, best sellers, new arrivals, deals) | none | |
| | `GET /api/products/featured`, `GET /api/products/category/:slug` | none | |
| | `GET /api/products/compare?ids=` | none | |
| | `GET /api/products/:id` (product + related) | none | |
| | `POST /api/products/:id/reviews` | customer | |
| Categories | `GET /api/categories`, `GET /api/categories/:slug` | none | `categoryController` |
| Cart | `GET`, `POST`, `DELETE /api/cart`, `PUT`, `DELETE /api/cart/:productId`, `POST /api/cart/merge` | customer | `cartController` |
| Wishlist | `GET`, `POST /api/wishlist`, `DELETE /api/wishlist/:productId`, `POST /api/wishlist/:productId/move-to-cart` | customer | `wishlistController` |
| Orders | `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` | customer | `orderController` |
| Payments | `GET /api/payments/config` | none | `paymentController` |
| | `POST /api/payments/razorpay/create-order`, `/verify`, `/failure`, `/cancel` | customer | |
| | `GET /api/payments`, `GET /api/payments/:orderId` | customer | |
| | `POST /api/payments/webhook` | Razorpay signature | |
| Inventory | `GET /api/inventory/:productId` (availability only) | none | `inventoryController` |
| | `GET /api/inventory`, `/alerts`, `/:productId/movements`, `PUT /:productId` | admin | |
| Customers | `GET`, `PUT /api/customers/profile`, `PUT /api/customers/password` | customer | `customerController` |
| Support | `POST /api/support/contact`, `POST /api/support/returns`, `GET /api/support/track/:orderId?email=` | optional | `supportController` |
| Admin | `GET /api/admin/stats`, `/consistency`, `/orders`, `/customers`, `/payments`, `/tickets`, `/inventory`, `/alerts` | admin | `adminController` |
| | `GET`, `POST /api/admin/products`, `PUT`, `DELETE /api/admin/products/:productId` | admin | |
| | `GET`, `POST /api/admin/categories`, `PUT /api/admin/categories/:slug` | admin | |
| | `PUT /api/admin/orders/:id/status`, `PUT /api/admin/inventory/:productId`, `GET /api/admin/inventory/:productId/movements` | admin | |

The project has no admin pages (the wireframes show none). An admin uses these routes with a tool such as Postman or `curl`.

## 5. Middleware (`backend/middleware/`)

- `auth.js`
  - `authenticateToken` reads `Authorization: Bearer <jwt>`, checks the signature and the expiry, and sets `req.user`.
  - `optionalAuth` sets `req.user` when a valid token is present, and continues without one.
  - `requireAdmin` reads `customers.role` from PostgreSQL on every request. A token alone cannot give admin rights.
  - `signToken` signs `{ customer_id, email, role }` with `JWT_SECRET` and `JWT_EXPIRES_IN`.
- `errorHandler.js` changes `AppError(status, message, code)` into JSON. Database connection errors become HTTP 503. Other errors become HTTP 500. The server log keeps the stack trace, and the response does not contain it.

## 6. Main code paths

### 6.1 Product listing (`productController.getProducts`)

1. Read only known query parameters: `category`, `brand` (comma list), `minPrice`, `maxPrice`, `rating`, `availability`, `featured`, `q`, `sort`, `page`, `limit`.
2. Build a MongoDB filter. Search words go through `escapeRegex`, and every word must match.
3. `availability=in_stock` first reads the in-stock product ids from PostgreSQL `inventory`.
4. Run `find` with sort and paging, `countDocuments`, and a brand facet aggregation.
5. Join the stock: one PostgreSQL query `WHERE product_id = ANY($1)` for the page.

### 6.2 Cart (`cartController`)

- Each write checks the product in MongoDB (`utils/productLookup.js`). It checks that the quantity is 1 to 10 and is not more than the available stock.
- Prices always come from MongoDB. The cart table stores only `product_id` and `quantity`.
- `POST /api/cart/merge` moves a guest cart into `cart_items` at login. It limits each line to 10 units. It skips a line that is not valid or has not enough stock, and it reports the skipped lines.

### 6.3 Place order (`orderController.createOrder`)

1. Validate the address (`utils/validate.js`: name, 10-digit mobile number that starts with 6 to 9, 6-digit PIN code, state as text of up to 100 characters). The browser offers a list of Indian states and union territories).
2. If `clientRequestId` already exists for this customer, return that order (`duplicate: true`).
3. Load the cart with current MongoDB prices. Compute the subtotal. Shipping: standard is ₹0 from ₹5,000, else ₹99. Express is ₹199. GST is included in the prices.
4. In `withTransaction`: insert `orders`, `order_items` and `payments`, then call `inventoryService.reserveItems`.
5. `reserveItems` sorts the lines by `product_id` and runs the conditional UPDATE for each line. If a line has not enough stock, it throws `INSUFFICIENT_STOCK` (409), and the transaction rolls back.

### 6.4 Payment (`paymentController` and `paymentService`)

Read `PAYMENT_INTEGRATION_GUIDE.md` for the full flow. Main functions:

| Function | Job |
|---|---|
| `fetchGatewayPayment(id)` | Calls `razorpay.payments.fetch` |
| `ensureCaptured(payment)` | Captures an `authorized` payment for its own amount |
| `finalizeSuccessfulPayment(...)` | The locked transaction: checks, stock commit, payment and order update, cart cleanup |
| `recordPaymentFailure(...)` | Marks the payment `failed` with the reason. Never touches a paid order |
| `cancelUnpaidOrder(...)` | Checks Razorpay first, then releases stock |
| `expireStaleOrders()` | The 2-minute job |
| `sanitizeGatewayPayment(p)` | Removes card, VPA, email and phone from the stored gateway copy |

After the transaction, the code increases `sold_count` in MongoDB. This step is outside the PostgreSQL transaction. If it fails, the payment stays correct and only the best-seller count is lower.

### 6.5 Inventory (`services/inventoryService.js`)

| Step | `inventory` change | `stock_state` | Movement |
|---|---|---|---|
| Place order | `reserved_quantity + q` | `reserved` | `reserve` |
| Verified payment | `stock_quantity - q`, `reserved_quantity - q` | `committed` | `sale` |
| Cancel or expiry | `reserved_quantity - q` | `released` | `release` |
| Admin restock | `stock_quantity + delta` | none | `restock` or `adjustment` |

The trigger `trg_low_stock` reacts to each of these changes.

## 7. Catalogue pipeline (`backend/seeds/`)

```
catalogue/<category>.js  ──>  catalogue/index.js loadCatalogue()  ──>  generateCatalogueExcel.js
(name, brand, price, MRP,      product_id, description, tags,           products_catalogue.xlsx
 year, specs)                   stock, image path, image credit          (+ .csv, .json)
                                                                              │
                                                                              ▼
                                                    importProducts.js  (validate, upsert MongoDB,
                                                                        insert missing inventory rows)
```

- **Data:** 268 products in 8 categories (smartphones 40, laptops 36, tablets 30, headphones and earbuds 32, smartwatches 30, cameras 32, computer accessories 32, gaming 36). Prices are in INR. Specifications come from the manufacturers' published specification sheets. The files leave out a value that is not known, and the site shows "Not Available".
- **Images:** `fetchProductImages.js` searches Wikipedia and Wikimedia Commons for freely licensed photos. It accepts a file only when the brand and all model words match. A visual check after the download rejected wrong models (`catalogue/images_rejected.json`). Now 79 products have a checked photo with a credit link to the source page. The other 189 products show the category illustration with the label "photo not available".
- **Importer:**
  - `--dry-run` validates and prints, but writes nothing.
  - `--deactivate-missing` hides products that are not in the file (`is_active: false`). It deletes nothing.
  - Validation: id pattern `TECH-XX-NNN`, prefix matches the category, `price > 0`, `original_price >= price`, attributes are valid JSON, stock and threshold are whole numbers.
  - MongoDB: `updateOne({ product_id }, { $set, $setOnInsert }, { upsert: true })`. Rating, reviews and `sold_count` are set only on insert, so a re-import keeps them.
  - PostgreSQL: `INSERT INTO inventory ... ON CONFLICT (product_id) DO NOTHING` plus an `initial` movement. A re-import keeps the current stock.
  - At the end it prints a cross-database check (products without inventory and inventory without products).

Other scripts:

| Script | npm command | Job |
|---|---|---|
| `seedPostgres.js` | `npm run seed:postgres` / `npm run db:init` | Applies the schema |
| `seedMongo.js` | `npm run seed:mongo` | Runs the importer |
| `createAdmin.js` | `npm run admin:grant -- <email> [--revoke]` | Changes the role of an existing customer |
| `migrateJsonCustomers.js` | `npm run migrate:json-customers` | Copies the old `data/registered_customers.json` accounts (bcrypt hashes) into `customers` |

## 8. Frontend

### 8.1 Pages (19)

| Page | Purpose |
|---|---|
| `index.html` | Hero, categories, featured / trending / best sellers / new arrivals tabs, banners, deals, trust row |
| `shop.html`, `category.html`, `search.html` | Listing with filters, sort and pages (`js/listing.js`) |
| `product.html` | Gallery, price, stock, quantity, add to cart, buy now, wishlist, compare, specifications, reviews, related products |
| `compare.html` | Comparison table (`PRODUCT_COMPARISON_GUIDE.md`) |
| `cart.html`, `wishlist.html` | Cart and wishlist |
| `checkout-shipping.html`, `checkout-payment.html`, `checkout-review.html` | Three checkout steps (`js/checkout.js`) |
| `order-confirmation.html`, `order-details.html`, `account-orders.html` | Orders and payment history |
| `account-profile.html` | Profile, address, password |
| `signin.html`, `register.html` | Authentication |
| `help.html` | Order tracking, returns, FAQ, contact form |
| `404.html` | Unknown pages |

### 8.2 Scripts (load order)

1. `api.js`: the `API` object. One method for each endpoint. A 401 response clears the session.
2. `auth.js`: token storage, expiry check, login, register, logout, `requireAuth`, safe redirect (`next` must be a local `.html` page).
3. `cart.js`: `Cart` (guest cart in `localStorage`, server cart after login, merge at login) and `Wishlist`.
4. `compare.js`: `Compare` (selection, category rule, tray).
5. `common.js`: `UI` helpers (money in `en-IN` INR, HTML escape, product cards, toasts, loading states) plus the header and the footer.
6. Page scripts: `listing.js` and `checkout.js` where needed, then the inline script of the page.

Every value from the server goes through `UI.esc()` before it goes into HTML.

### 8.3 Styles

- `css/global.css`: colour tokens, fonts (Space Grotesk for headings, Inter for text), buttons, forms, header, footer, toasts.
- `css/components.css`: product cards, home sections, filters, product page, compare, cart, checkout, account, help.

Colour tokens: background `#101114`, surface `#191B20`, raised surface `#202329`, accent `#C7F464`, text `#F5F5F2`, secondary text `#969BA5`, border `#34373D`, silver `#D5D8DC`.

Breakpoints: 1100 px, 1024 px, 900 px (filters become a drawer), 760 px and 600 px.

## 9. Tests (`backend/tests/`)

| File | Command | What it checks |
|---|---|---|
| `api.test.js` | `npm test` (server must run) | 44 checks: catalogue, filters, search, compare rules, register and login, bcrypt, JWT, cart and wishlist rules, order transaction, stock reservation, idempotency, low-stock trigger, cancel, payment config, payment refusal without keys, webhook signature, database payment rule, support, admin access |
| `browser.e2e.js` | `npm run test:browser` (needs `puppeteer-core` and Chrome) | 53 checks in a headless browser: pages, filters, compare tray and table, register, cart, wishlist, checkout steps, profile, mobile layout |
| `legacy/` | none | Old tests from the earlier version (kept for history) |

With real Razorpay test keys, `api.test.js` runs 3 more payment checks (Razorpay order creation and reuse, invalid signature, wrong customer).
