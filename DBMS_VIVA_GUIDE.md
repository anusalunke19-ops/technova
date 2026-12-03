# DBMS Viva Guide: TECHNOVA

This guide explains the database design of TECHNOVA and gives short answers to likely viva questions. Every answer refers to the real code.

## 1. The project in one paragraph

TECHNOVA is an e-commerce site for technology products only: smartphones, laptops, tablets, headphones and earbuds, smartwatches, cameras, computer accessories and gaming. It uses two databases. **MongoDB** stores the product catalogue, because each category has different specifications. **PostgreSQL** stores customers, carts, wishlists, orders, payments and stock, because these need transactions, constraints and joins. Payments go through **Razorpay in Test Mode**. The backend is Node.js with Express and a REST API. The frontend is HTML, CSS and JavaScript.

## 2. Why two databases (hybrid design)

| Data | Database | Reason |
|---|---|---|
| Products, categories, specifications, images, tags, reviews | MongoDB | A phone has `rear_camera` and `network_5g`. A laptop has `gpu` and `weight`. A document with a flexible `attributes` map stores both without empty columns. Reviews are embedded, so one read gets the product page. |
| Customers, orders, order items, payments, inventory, stock movements, alerts, cart, wishlist, support tickets | PostgreSQL | Money and stock need ACID transactions, foreign keys, CHECK constraints, triggers and row locks. |

**Link between the databases:** `product_id` (for example `TECH-SP-001`). It is the unique business key in MongoDB (`uq_product_id` index) and the key in `inventory`, `order_items`, `cart_items` and `wishlist_items`. A foreign key cannot cross two databases, so the backend checks every `product_id` in MongoDB before it writes to PostgreSQL (`utils/productLookup.js`).

**Prices:** PostgreSQL copies the name and the unit price into `order_items` at order time. A later price change in MongoDB does not change an old order.

## 3. MongoDB design

### Collection `categories` (8 documents)

```json
{ "category_name": "Laptops", "slug": "laptops", "description": "...", "icon": "laptop", "display_order": 2,
  "spec_keys": [{ "key": "processor", "label": "Processor" }, { "key": "gpu", "label": "Graphics" }, ...],
  "is_active": true }
```

`spec_keys` sets the specification rows for the product page and the comparison table.

### Collection `products` (268 documents)

```json
{ "product_id": "TECH-LP-001", "name": "Apple MacBook Air 13\" M2 (8 GB / 256 GB)", "brand": "Apple",
  "price": 89900, "original_price": 99900, "category_id": ObjectId("..."), "category_slug": "laptops",
  "attributes": { "processor": "Apple M2 (8-core CPU)", "ram": "8 GB unified memory", ... },
  "images": ["/images/products/TECH-LP-001.jpg"], "image_credit": "https://commons.wikimedia.org/...",
  "launch_year": 2022, "tags": ["laptop", "notebook", "apple"],
  "rating": 0, "review_count": 0, "reviews": [], "sold_count": 0,
  "is_active": true, "is_featured": true }
```

| Index | Purpose |
|---|---|
| `uq_product_id` (unique, partial) | One document for each product id. The import cannot create duplicates. |
| `product_text_search` (text, weights name 10, brand 8, tags 5, category 4, description 1) | Text search |
| `{ category_slug: 1, price: 1 }` | Category page with price sort or price filter |
| `{ brand: 1 }`, `{ rating: -1 }`, `{ sold_count: -1 }`, `{ is_active: 1, is_featured: 1 }` | Filters and home sections |

**Embedding vs referencing:** reviews are embedded (always read with the product, small number for each product). Categories are referenced with `category_id` and copied as `category_slug` for fast filters.

**Ratings:** `rating` and `review_count` come only from real reviews. `recalculateRating()` computes them. The import sets them to 0. The project does not invent ratings.

## 4. PostgreSQL design

### ER summary

```
customers 1 ──< orders 1 ──< order_items >── (product_id) ── MongoDB products
    │              │
    │              └──1 payments
    ├──< cart_items      >── (product_id)
    ├──< wishlist_items  >── (product_id)
    └──< support_tickets

inventory 1 ──< stock_movements
    └─────< low_stock_alerts
payment_webhook_events (stand-alone, idempotency)
```

### Normalization

- **1NF:** every column holds one value. Order lines are rows in `order_items`, not a list in `orders`. (The shipping address is a JSONB snapshot on purpose. It records the address at order time and is never updated or searched.)
- **2NF:** `order_items` has the key `order_item_id`. The pair (`order_id`, `product_id`) is also UNIQUE. `product_name` and `unit_price` are snapshots at order time, not attributes that depend only on `product_id` in this database.
- **3NF:** customer details live only in `customers`. `orders` keeps only `customer_id`. Stock lives only in `inventory`.
- **Derived values:** `order_items.total_price` is a GENERATED column (`quantity * unit_price`). Available stock is computed as `stock_quantity - reserved_quantity`. It is not stored.

### Integrity constraints (examples)

| Constraint | Effect |
|---|---|
| `inventory_reserved_check`: `reserved_quantity BETWEEN 0 AND stock_quantity` | The server can never reserve more than exists. |
| `cart_items_quantity_check`: 1 to 10 | Maximum 10 units of one product in the cart |
| `orders_status_check`, `orders_payment_status_check`, `orders_stock_state_check` | Only valid state names |
| `payments_completed_requires_verification` | A payment can be `completed` only with `signature_verified = TRUE` and a `razorpay_payment_id` |
| Partial unique `razorpay_payment_id` | One Razorpay payment cannot pay two orders |
| Partial unique (`customer_id`, `client_request_id`) | A double click cannot create two orders |
| Partial unique `uq_alerts_one_active` on `low_stock_alerts(inventory_id) WHERE alert_status = 'active'` | One active alert for each product |
| Unique index on `LOWER(email)` | `A@x.com` and `a@x.com` are the same account |

## 5. Transactions and concurrency

### Place order (one transaction)

1. Insert `orders` (`pending`, `stock_state = 'reserved'`, `expires_at = now + 30 min`).
2. Insert `order_items`.
3. Insert `payments` (`pending`).
4. For each product (sorted by `product_id`):
   `UPDATE inventory SET reserved_quantity = reserved_quantity + q WHERE product_id = $1 AND stock_quantity - reserved_quantity >= q`.
   If no row changes, the stock is not enough. The code throws an error and PostgreSQL rolls back steps 1 to 4.
5. Insert a `reserve` row in `stock_movements`.

**Why the conditional UPDATE is safe:** PostgreSQL locks the inventory row during the UPDATE. Two customers who buy the last unit run the UPDATE one after the other. The second UPDATE sees the new `reserved_quantity` and changes 0 rows.

**Why sort by `product_id`:** every transaction locks the rows in the same order, so two orders cannot wait for each other (no deadlock).

### Verify payment (one transaction)

`SELECT ... FOR UPDATE` locks the order and the payment. Then the code deducts stock, releases the reservation, marks the payment `completed`, marks the order `paid`, and removes the paid lines from the cart. A second verify call for the same payment waits for the lock, then sees `completed` and returns without a second deduction.

### ACID in this project

| Property | Example |
|---|---|
| Atomicity | If stock is short, the order, its items and its payment row all roll back. |
| Consistency | CHECK constraints stop negative stock and unverified completed payments. |
| Isolation | Row locks (`FOR UPDATE`, conditional UPDATE) stop two buyers from taking the same last unit. |
| Durability | After COMMIT, a paid order survives a server restart. The expiry job and the webhook can finish work that a closed browser did not finish. |

## 6. Trigger

`trg_low_stock` runs `check_low_stock()` AFTER INSERT or UPDATE of `stock_quantity`, `reserved_quantity` or `threshold` on `inventory`.

- If available stock (`stock_quantity - reserved_quantity`) is less than or equal to `threshold`, it updates the active alert, or inserts one when none exists.
- Else it marks the active alert as `resolved` and sets `resolved_at`.

So a reservation can open an alert, and a cancel or a restock can close it. The partial unique index makes sure that only one alert is active for each product. The API test "low-stock trigger opens one alert and resolves it" checks this.

Other triggers set `updated_at` before each UPDATE on `customers`, `orders`, `payments`, `inventory` and `cart_items`.

## 7. Stock states of an order

| `stock_state` | Meaning | Set by |
|---|---|---|
| `reserved` | Units are held in `reserved_quantity` | Order creation |
| `committed` | Units left `stock_quantity` (sold) | Verified payment |
| `released` | Reservation returned | Cancel, or expiry after `ORDER_PAYMENT_WINDOW_MINUTES` |

`stock_movements` keeps a ledger: `initial`, `reserve`, `release`, `sale`, `restock`, `adjustment`.

## 8. Security

- **Passwords:** bcrypt hashes (`$2a$` / `$2b$`). Login returns the same message for a wrong email and a wrong password.
- **JWT:** signed with `JWT_SECRET` (minimum 16 characters, the server refuses to start without it). Admin routes read the role again from PostgreSQL on every request.
- **SQL injection:** every query uses parameters (`$1`, `$2`). The code never joins user text into SQL.
- **MongoDB injection:** search words go through `escapeRegex`. Filters accept only known parameters.
- **Validation:** `utils/validate.js` checks email, Indian mobile number, PIN code, password rules, text length and integers.
- **CORS:** only the server origin and `FRONTEND_URL` origins.
- **Secrets:** only in `backend/.env`. The Razorpay Key Secret never goes to the browser.

## 9. Likely viva questions

**Q1. Why not only MongoDB?** MongoDB has multi-document transactions, but this project needs foreign keys, CHECK constraints, triggers and joins for money and stock. PostgreSQL gives these directly.

**Q2. Why not only PostgreSQL?** Each category has different specification fields. In one SQL table, most columns would be NULL. An EAV table (key-value rows) would make filters and comparison hard. A MongoDB document stores the fields of each category directly.

**Q3. How do you keep the two databases consistent?** `product_id` is the shared key. The import creates the MongoDB document and the PostgreSQL inventory row for each product. The backend checks the id in MongoDB before every cart, wishlist or order write. `GET /api/admin/consistency` lists products without inventory rows and inventory rows without products. Admin product creation rolls back the MongoDB insert if the PostgreSQL insert fails.

**Q4. What happens if two customers buy the last unit at the same time?** Both run the conditional UPDATE. PostgreSQL locks the row. The first one reserves the unit. The second UPDATE changes 0 rows, so its transaction rolls back and the API returns HTTP 409 `INSUFFICIENT_STOCK`.

**Q5. What if the customer pays but closes the browser before verify?** The order stays `pending` with a Razorpay order id. The webhook (`payment.captured`) or the expiry job finds the captured payment through Razorpay and finalizes the order. The expiry job never cancels an order that Razorpay reports as paid.

**Q6. How do you stop a fake payment?** The server checks the HMAC SHA256 signature with the secret key, then fetches the payment from Razorpay and compares the order id, the amount and the currency. A database CHECK also stops a completed payment without a verified signature.

**Q7. How does the import avoid duplicates?** `updateOne({ product_id }, { $set, $setOnInsert }, { upsert: true })` and a unique index on `product_id` in MongoDB. `INSERT ... ON CONFLICT (product_id) DO NOTHING` in PostgreSQL. A second run updates 268 products, inserts 0, and keeps the existing stock.

**Q8. What is a partial index? Give an example.** An index on a subset of rows. `uq_alerts_one_active` is UNIQUE only for rows with `alert_status = 'active'`. So a product can have many resolved alerts but only one active alert.

**Q9. What is a generated column?** A column computed from other columns. `order_items.total_price` is `quantity * unit_price`, so it cannot be wrong.

**Q10. What is the difference between `stock_quantity` and `reserved_quantity`?** `stock_quantity` is the number of units in the store. `reserved_quantity` is the number held for unpaid orders. Customers can buy only `stock_quantity - reserved_quantity`.

**Q11. Where is the cart stored?** For a signed-in customer, in `cart_items` in PostgreSQL. It is the same after logout and login. A guest cart stays in the browser and merges into `cart_items` at login (`POST /api/cart/merge`), with a stock check for each line.

**Q12. How are trending and best-selling products computed?** Best sellers: `products.sold_count`, which the verify step increases. Trending: the number of `cart_items` and `wishlist_items` rows for each product in the last 30 days (a PostgreSQL GROUP BY), then the products from MongoDB.

**Q13. How do you compare products?** `GET /api/products/compare?ids=...` loads 2 to 4 products from MongoDB, rejects mixed categories, and returns the category `spec_keys`. The page marks rows with different values and shows "Not Available" for missing values.

**Q14. What is idempotency? Where do you use it?** Repeating an operation gives the same result as doing it once. Examples: `clientRequestId` for order creation, reuse of the Razorpay order, `FOR UPDATE` plus a status check in verify, the `payment_webhook_events` table for webhooks, and upserts in the import.

**Q15. How is an admin different from a customer?** `customers.role` is `customer` or `admin`. `requireAdmin` reads the role from the database on each request, so a changed token cannot give admin rights. Run `npm run admin:grant -- <email>` to give the role.

## 10. Demonstration plan (10 minutes)

1. Show `products_catalogue.xlsx` and run `npm run catalogue:import` twice. Point at "0 inserted, 268 updated" on the second run.
2. In `mongosh`, show one smartphone and one laptop document. Point at the different `attributes`.
3. In the website, filter laptops by brand and price. Open a product. Compare 3 phones.
4. Sign in, add to the cart, check out up to "Review and pay".
5. In `psql`, show `orders`, `order_items`, `payments` and `inventory.reserved_quantity` for the new order.
6. Cancel the order. Show `reserved_quantity` back to the old value and the `release` row in `stock_movements`.
7. Run the trigger test from `SQL_COMMANDS.md` section 1.9.
8. With real Razorpay test keys, pay with a test method and show `payments.signature_verified = true`.
