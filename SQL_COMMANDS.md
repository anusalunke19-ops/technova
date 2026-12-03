# TECHNOVA: SQL and MongoDB Commands

All commands use the current schema in `backend/models/pg/schema.sql` and the Mongoose models in `backend/models/mongo/`.

Replace `technova` if your database has another name.

---

## Part 1: PostgreSQL

### 1.1 Connect (Windows PowerShell)

```powershell
# If psql is not in PATH, use the full path (change 16 to your version)
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h localhost -p 5432
```

### 1.2 Create the database and the schema

```sql
CREATE DATABASE technova;
\c technova
```

Then apply the schema. Use one of these two ways:

```powershell
cd backend
npm run db:init            # runs models/pg/schema.sql through Node
```

```sql
\i 'C:/path/to/dbms/backend/models/pg/schema.sql'
```

The schema is idempotent. You can run it again on a database that already has data. It adds missing columns, constraints, indexes and triggers. It deletes no rows.

### 1.3 Tables

```sql
\dt
```

| Table | Purpose | Key constraints |
|---|---|---|
| `customers` | Accounts | `email` UNIQUE (and unique `LOWER(email)` index), `role` CHECK in (`customer`, `admin`) |
| `orders` | One row for each order | FK `customer_id`, CHECK on `status`, `payment_status`, `stock_state`, `total_amount >= 0`, unique (`customer_id`, `client_request_id`) |
| `order_items` | Lines of an order | FK `order_id` ON DELETE CASCADE, `total_price` GENERATED, UNIQUE (`order_id`, `product_id`) |
| `payments` | One Razorpay payment record for each order | FK `order_id`, partial UNIQUE `razorpay_payment_id`, CHECK `payments_completed_requires_verification` |
| `inventory` | Stock for each product | `product_id` UNIQUE, CHECK `0 <= reserved_quantity <= stock_quantity`, `threshold >= 0` |
| `stock_movements` | Stock ledger | FK `product_id` to `inventory`, CHECK `movement_type` |
| `low_stock_alerts` | Alerts from the trigger | FK `inventory_id`, partial UNIQUE: one `active` alert for each inventory row |
| `cart_items` | Saved cart | UNIQUE (`customer_id`, `product_id`), CHECK `quantity` 1 to 10 |
| `wishlist_items` | Saved wishlist | UNIQUE (`customer_id`, `product_id`) |
| `support_tickets` | Contact and return requests | CHECK `ticket_type`, `status` |
| `payment_webhook_events` | Processed Razorpay webhook ids | PRIMARY KEY `event_id` (idempotency) |

View: `v_order_overview` (orders + customer + payment + item count).

### 1.4 Describe a table

```sql
\d orders
\d+ inventory
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_name = 'payments' ORDER BY ordinal_position;
```

### 1.5 Read data

```sql
SELECT customer_id, name, email, role, created_at FROM customers ORDER BY customer_id;
SELECT * FROM v_order_overview ORDER BY order_date DESC LIMIT 20;
SELECT product_id, stock_quantity, reserved_quantity,
       stock_quantity - reserved_quantity AS available, threshold
  FROM inventory ORDER BY available LIMIT 20;
```

Never select `password_hash` or `razorpay_signature` for a report.

### 1.6 Joins

```sql
-- Orders with their items and customer
SELECT o.order_id, c.name, oi.product_id, oi.product_name, oi.quantity, oi.unit_price, oi.total_price
  FROM orders o
  JOIN customers   c  ON c.customer_id = o.customer_id
  JOIN order_items oi ON oi.order_id   = o.order_id
 ORDER BY o.order_id DESC;

-- Payment status next to order status
SELECT o.order_id, o.status, o.payment_status, p.payment_status AS gateway_status,
       p.razorpay_order_id, p.razorpay_payment_id, p.signature_verified, p.payment_method
  FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id
 ORDER BY o.order_id DESC;

-- Cart of one customer with live availability
SELECT ci.product_id, ci.quantity, i.stock_quantity - i.reserved_quantity AS available
  FROM cart_items ci LEFT JOIN inventory i ON i.product_id = ci.product_id
 WHERE ci.customer_id = 1;
```

### 1.7 Aggregates

```sql
-- Revenue from paid orders, by day
SELECT DATE(order_date) AS day, COUNT(*) AS orders, SUM(total_amount) AS revenue
  FROM orders WHERE payment_status = 'paid'
 GROUP BY DATE(order_date) ORDER BY day DESC;

-- Units sold by product (from the stock ledger)
SELECT product_id, SUM(-quantity) AS units_sold
  FROM stock_movements WHERE movement_type = 'sale'
 GROUP BY product_id ORDER BY units_sold DESC LIMIT 10;

-- Customers with the highest total paid
SELECT c.customer_id, c.name, COUNT(o.order_id) AS orders, COALESCE(SUM(o.total_amount), 0) AS paid
  FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id AND o.payment_status = 'paid'
 GROUP BY c.customer_id, c.name ORDER BY paid DESC LIMIT 10;

-- Orders by status
SELECT status, payment_status, COUNT(*) FROM orders GROUP BY status, payment_status ORDER BY 1, 2;

-- Trending products (cart and wishlist adds in the last 30 days), the same rule as the home page
SELECT product_id, COUNT(*) AS score FROM (
  SELECT product_id FROM cart_items     WHERE added_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT product_id FROM wishlist_items WHERE added_at > NOW() - INTERVAL '30 days') t
 GROUP BY product_id ORDER BY score DESC LIMIT 8;
```

### 1.8 Constraints, indexes and triggers

```sql
-- CHECK, UNIQUE, FOREIGN KEY
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid)
  FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2;

-- Indexes
SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2;

-- Triggers
SELECT tgname, tgrelid::regclass FROM pg_trigger WHERE NOT tgisinternal ORDER BY 2, 1;
```

Triggers in the schema:

| Trigger | Table | Function |
|---|---|---|
| `trg_low_stock` | `inventory` (AFTER INSERT OR UPDATE OF stock_quantity, reserved_quantity, threshold) | `check_low_stock()` |
| `trg_customers_updated`, `trg_orders_updated`, `trg_payments_updated`, `trg_inventory_updated`, `trg_cart_updated` | each table (BEFORE UPDATE) | `update_updated_at_column()` |

### 1.9 The low-stock trigger

```sql
CREATE OR REPLACE FUNCTION check_low_stock()
RETURNS TRIGGER AS $$
DECLARE
  v_available INTEGER := NEW.stock_quantity - NEW.reserved_quantity;
BEGIN
  IF v_available <= NEW.threshold THEN
    UPDATE low_stock_alerts
       SET current_stock = v_available, threshold = NEW.threshold
     WHERE inventory_id = NEW.inventory_id AND alert_status = 'active';
    IF NOT FOUND THEN
      INSERT INTO low_stock_alerts (inventory_id, product_id, current_stock, threshold, alert_status)
      VALUES (NEW.inventory_id, NEW.product_id, v_available, NEW.threshold, 'active');
    END IF;
  ELSE
    UPDATE low_stock_alerts
       SET alert_status = 'resolved', resolved_at = CURRENT_TIMESTAMP
     WHERE inventory_id = NEW.inventory_id AND alert_status = 'active';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
```

Test it in a transaction, then undo the test:

```sql
BEGIN;
SELECT product_id, stock_quantity, reserved_quantity, threshold FROM inventory WHERE product_id = 'TECH-LP-001';
UPDATE inventory SET threshold = stock_quantity WHERE product_id = 'TECH-LP-001';   -- available <= threshold
SELECT alert_id, product_id, current_stock, threshold, alert_status FROM low_stock_alerts
 WHERE product_id = 'TECH-LP-001' ORDER BY alert_id DESC LIMIT 1;                  -- one 'active' row
UPDATE inventory SET threshold = 0 WHERE product_id = 'TECH-LP-001';               -- stock recovers
SELECT alert_status, resolved_at FROM low_stock_alerts
 WHERE product_id = 'TECH-LP-001' ORDER BY alert_id DESC LIMIT 1;                  -- 'resolved'
ROLLBACK;
```

Active alerts now:

```sql
SELECT a.product_id, a.current_stock, a.threshold, a.created_at
  FROM low_stock_alerts a WHERE a.alert_status = 'active' ORDER BY a.current_stock;
```

### 1.10 The order transaction (what the server runs)

`orderController.createOrder` runs these steps in one transaction (`withTransaction` in `config/postgresql.js`):

```sql
BEGIN;
INSERT INTO orders (customer_id, status, payment_status, stock_state, total_amount, subtotal, shipping_cost,
                    tax_amount, shipping_address, delivery_method, notes, expires_at, client_request_id)
VALUES ($1, 'pending', 'pending', 'reserved', $2, $3, $4, 0, $5, $6, 'Prices include GST',
        CURRENT_TIMESTAMP + ($8 || ' minutes')::interval, $9)     -- $8 = ORDER_PAYMENT_WINDOW_MINUTES
RETURNING *;
INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price) VALUES (...);
INSERT INTO payments (order_id, amount, currency, payment_status) VALUES ($1, $2, 'INR', 'pending');
-- for each product, sorted by product_id (same lock order everywhere, so no deadlock)
UPDATE inventory SET reserved_quantity = reserved_quantity + $2
 WHERE product_id = $1 AND stock_quantity - reserved_quantity >= $2;   -- 0 rows = not enough stock = ROLLBACK
INSERT INTO stock_movements (product_id, order_id, movement_type, quantity, note) VALUES ($1, $2, 'reserve', $3, ...);
COMMIT;
```

After a verified payment (`paymentService.finalizeSuccessfulPayment`), simplified:

```sql
BEGIN;
SELECT * FROM orders   WHERE order_id = $1 FOR UPDATE;      -- lock: a second verify call waits here
SELECT * FROM payments WHERE order_id = $1 FOR UPDATE;
-- already 'completed' with the same payment id -> COMMIT and return alreadyProcessed
-- check: Razorpay order id, amount in paise, currency, status = 'captured'
-- inventoryService.commitOrderStock, for each item sorted by product_id:
UPDATE inventory SET stock_quantity = stock_quantity - $2, reserved_quantity = reserved_quantity - $2
 WHERE product_id = $1;
INSERT INTO stock_movements (product_id, order_id, movement_type, quantity, note) VALUES ($1, $3, 'sale', -$2, ...);
UPDATE orders SET stock_state = 'committed' WHERE order_id = $3;
-- (if the reservation was already released, the code takes the stock again only when it is free;
--  if it is not free, the order becomes 'cancelled' with a note that a refund is required)
UPDATE payments SET payment_status = 'completed', razorpay_payment_id = ..., razorpay_signature = ...,
       signature_verified = TRUE, verified_at = CURRENT_TIMESTAMP, payment_method = ..., gateway_response = ...
 WHERE order_id = $1;
UPDATE orders SET status = 'processing', payment_status = 'paid' WHERE order_id = $1;
DELETE FROM cart_items WHERE customer_id = $1 AND product_id = ANY($2::varchar[]);
COMMIT;
```

### 1.11 Data checks

```sql
-- Paid orders must have a verified payment (expected: 0 rows)
SELECT o.order_id FROM orders o JOIN payments p ON p.order_id = o.order_id
 WHERE o.payment_status = 'paid' AND (p.payment_status <> 'completed' OR NOT p.signature_verified);

-- Reserved stock must equal the open reservations (expected: 0 rows)
SELECT i.product_id, i.reserved_quantity, COALESCE(SUM(oi.quantity), 0) AS open_reserved
  FROM inventory i
  LEFT JOIN order_items oi ON oi.product_id = i.product_id
  LEFT JOIN orders o ON o.order_id = oi.order_id AND o.stock_state = 'reserved'
 WHERE o.order_id IS NOT NULL OR i.reserved_quantity > 0
 GROUP BY i.product_id, i.reserved_quantity
HAVING i.reserved_quantity <> COALESCE(SUM(CASE WHEN o.order_id IS NOT NULL THEN oi.quantity END), 0);

-- Expired unpaid orders that still hold stock (the 2-minute job clears them)
SELECT order_id, expires_at FROM orders WHERE stock_state = 'reserved' AND expires_at < NOW();
```

The admin API `GET /api/admin/consistency` also compares MongoDB product ids with PostgreSQL inventory rows.

### 1.12 Admin and maintenance

```sql
-- Give the admin role (or use: npm run admin:grant -- someone@example.com)
UPDATE customers SET role = 'admin' WHERE LOWER(email) = LOWER('someone@example.com');

-- Restock (prefer PUT /api/admin/inventory/:productId, which also writes stock_movements)
UPDATE inventory SET stock_quantity = stock_quantity + 20 WHERE product_id = 'TECH-SP-001';

-- Table sizes
SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY n_live_tup DESC;

-- Back up
-- PowerShell: & "C:\Program Files\PostgreSQL\16\bin\pg_dump.exe" -U postgres -d technova -f technova_backup.sql
```

---

## Part 2: MongoDB

### 2.1 Connect

```powershell
mongosh "mongodb://localhost:27017/technova"
```

### 2.2 Collections

```javascript
show collections            // categories, products
db.categories.countDocuments()   // 8
db.products.countDocuments({ is_active: true })
```

### 2.3 Read documents

```javascript
db.categories.find({}, { category_name: 1, slug: 1, spec_keys: 1, _id: 0 }).sort({ display_order: 1 })
db.products.findOne({ product_id: "TECH-SP-001" })
db.products.find({ category_slug: "laptops" }, { product_id: 1, name: 1, price: 1, _id: 0 }).limit(5)
```

### 2.4 Filters

```javascript
// Apple laptops under ₹1,50,000
db.products.find({ category_slug: "laptops", brand: "Apple", price: { $lte: 150000 } }, { name: 1, price: 1 })

// Phones with a specific attribute value (attributes is a flexible map)
db.products.find({ category_slug: "smartphones", "attributes.network_5g": "Yes" }).count()

// Products that have no value for a key (shown as "Not Available" in compare)
db.products.find({ category_slug: "headphones-earbuds", "attributes.water_resistance": { $exists: false } }, { name: 1 })

// Featured products
db.products.find({ is_featured: true, is_active: true }, { name: 1 })
```

### 2.5 Text search

```javascript
db.products.getIndexes()                                   // product_text_search, uq_product_id, ...
db.products.find({ $text: { $search: "noise cancelling" } }, { name: 1, score: { $meta: "textScore" } })
           .sort({ score: { $meta: "textScore" } }).limit(5)
```

### 2.6 Sort and limit

```javascript
db.products.find({ category_slug: "cameras" }, { name: 1, price: 1 }).sort({ price: -1 }).limit(5)
db.products.find({}, { name: 1, launch_year: 1 }).sort({ launch_year: -1 }).limit(8)   // new arrivals
db.products.find({ sold_count: { $gt: 0 } }, { name: 1, sold_count: 1 }).sort({ sold_count: -1 })  // best sellers
```

### 2.7 Aggregation

```javascript
// Products and price range by category
db.products.aggregate([
  { $match: { is_active: true } },
  { $group: { _id: "$category_slug", products: { $sum: 1 }, min: { $min: "$price" }, max: { $max: "$price" } } },
  { $sort: { _id: 1 } }
])

// Brands in one category (the same query as the filter sidebar)
db.products.aggregate([
  { $match: { category_slug: "smartphones", is_active: true } },
  { $group: { _id: "$brand", count: { $sum: 1 } } }, { $sort: { _id: 1 } }
])

// Largest discounts (home page "Top deals")
db.products.aggregate([
  { $match: { is_active: true, original_price: { $gt: 0 } } },
  { $project: { name: 1, price: 1, discount: { $subtract: [1, { $divide: ["$price", "$original_price"] }] } } },
  { $sort: { discount: -1 } }, { $limit: 8 }
])

// Average rating from embedded reviews
db.products.aggregate([
  { $unwind: "$reviews" },
  { $group: { _id: "$product_id", avg: { $avg: "$reviews.rating" }, n: { $sum: 1 } } }
])
```

### 2.8 Import and update

Use the import script. It upserts by `product_id`, so a second run creates no duplicates:

```powershell
cd backend
npm run catalogue:generate      # writes seeds/products_catalogue.xlsx
npm run catalogue:import        # MongoDB upsert + PostgreSQL inventory
```

Check for duplicates (expected: no output):

```javascript
db.products.aggregate([{ $group: { _id: "$product_id", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
```

Hide a product without deleting it (the admin API `DELETE /api/admin/products/:productId` does the same):

```javascript
db.products.updateOne({ product_id: "TECH-GM-036" }, { $set: { is_active: false } })
```
