-- =====================================================================
-- TECHNOVA PostgreSQL schema (transactional data)
--
-- This script is idempotent. You can run it on an empty database or on a
-- database that an older TECHNOVA version created. It never deletes rows.
--   * CREATE TABLE IF NOT EXISTS creates missing tables.
--   * ALTER TABLE ... ADD COLUMN IF NOT EXISTS upgrades old tables.
--   * Constraints are dropped and created again so that their rules match
--     this file.
--
-- MongoDB keeps the product catalogue. PostgreSQL stores the product
-- identifier (for example 'TECH-SP-001') as VARCHAR. There is no foreign key
-- across the two databases. The backend checks every product_id against
-- MongoDB before it writes a row here.
-- =====================================================================

SET client_min_messages = warning;

-- The reporting view depends on column types below. Drop it first and
-- create it again at the end of this script.
DROP VIEW IF EXISTS v_order_overview;

-- ---------------------------------------------------------------------
-- 1. CUSTOMERS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  customer_id   SERIAL PRIMARY KEY,
  name          VARCHAR(255) NOT NULL,
  email         VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  phone         VARCHAR(20),
  address       TEXT,
  city          VARCHAR(100),
  state         VARCHAR(100),
  zip_code      VARCHAR(20),
  country       VARCHAR(100) DEFAULT 'India',
  role          VARCHAR(20)  NOT NULL DEFAULT 'customer',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'customer';
ALTER TABLE customers ALTER COLUMN country SET DEFAULT 'India';
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_role_check;
ALTER TABLE customers ADD CONSTRAINT customers_role_check CHECK (role IN ('customer', 'admin'));
-- Case-insensitive uniqueness for e-mail addresses
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_email_lower ON customers (LOWER(email));

-- ---------------------------------------------------------------------
-- 2. ORDERS
--    status        = order status (order_status in the project brief)
--    payment_status = summary of the payment for this order
--    stock_state   = what the order did to inventory:
--                    reserved  -> stock is held for this order
--                    committed -> payment succeeded, stock is sold
--                    released  -> order cancelled, stock given back
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  order_id         SERIAL PRIMARY KEY,
  customer_id      INTEGER REFERENCES customers(customer_id) ON DELETE SET NULL,
  order_date       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  status           VARCHAR(50) DEFAULT 'pending',
  payment_status   VARCHAR(20) NOT NULL DEFAULT 'pending',
  stock_state      VARCHAR(20) NOT NULL DEFAULT 'reserved',
  total_amount     DECIMAL(12,2) NOT NULL,
  subtotal         DECIMAL(12,2),
  shipping_cost    DECIMAL(12,2) DEFAULT 0,
  tax_amount       DECIMAL(12,2) DEFAULT 0,
  shipping_address JSONB,
  delivery_method  VARCHAR(100),
  notes            TEXT,
  expires_at       TIMESTAMP,
  client_request_id VARCHAR(64),
  updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) NOT NULL DEFAULT 'pending';
-- Older versions took stock out of inventory when they created the order.
-- Existing rows therefore get 'committed'. New rows get 'reserved'.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_state VARCHAR(20) NOT NULL DEFAULT 'committed';
ALTER TABLE orders ALTER COLUMN stock_state SET DEFAULT 'reserved';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;
-- client_request_id makes "place order" idempotent. A repeated request with the
-- same id returns the first order and does not create a second one.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_client_request ON orders(customer_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
ALTER TABLE orders ALTER COLUMN total_amount TYPE DECIMAL(12,2);
ALTER TABLE orders ALTER COLUMN subtotal TYPE DECIMAL(12,2);
ALTER TABLE orders ALTER COLUMN shipping_cost TYPE DECIMAL(12,2);
ALTER TABLE orders ALTER COLUMN tax_amount TYPE DECIMAL(12,2);
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('pending','processing','shipped','delivered','cancelled','refunded'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check
  CHECK (payment_status IN ('pending','paid','failed','cancelled','refunded'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_stock_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_stock_state_check
  CHECK (stock_state IN ('reserved','committed','released'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_total_check;
ALTER TABLE orders ADD CONSTRAINT orders_total_check CHECK (total_amount >= 0);

-- ---------------------------------------------------------------------
-- 3. ORDER ITEMS (total_price is the line subtotal)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_items (
  order_item_id SERIAL PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
  product_id    VARCHAR(50) NOT NULL,
  product_name  VARCHAR(255),
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    DECIMAL(12,2) NOT NULL CHECK (unit_price >= 0),
  total_price   DECIMAL(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED
);
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS uq_order_items_order_product;
ALTER TABLE order_items ADD CONSTRAINT uq_order_items_order_product UNIQUE (order_id, product_id);

-- ---------------------------------------------------------------------
-- 4. PAYMENTS (one row for each order, updated as the gateway reports)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  payment_id          SERIAL PRIMARY KEY,
  order_id            INTEGER UNIQUE REFERENCES orders(order_id) ON DELETE CASCADE,
  razorpay_order_id   VARCHAR(100),
  razorpay_payment_id VARCHAR(100),
  razorpay_signature  VARCHAR(255),
  amount              DECIMAL(12,2) NOT NULL,
  currency            VARCHAR(10) DEFAULT 'INR',
  payment_status      VARCHAR(50) DEFAULT 'pending',
  payment_method      VARCHAR(50),
  payment_reference   VARCHAR(100) UNIQUE,
  signature_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  gateway_response    JSONB,
  failure_reason      TEXT,
  verified_at         TIMESTAMP,
  payment_date        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  metadata            JSONB
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(100);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS razorpay_payment_id VARCHAR(100);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS razorpay_signature VARCHAR(255);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT 'INR';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS signature_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_response JSONB;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE payments ALTER COLUMN amount TYPE DECIMAL(12,2);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_payment_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_payment_status_check
  CHECK (payment_status IN ('pending','created','completed','failed','cancelled','refunded','paid'));
-- A verified payment must have a Razorpay payment id and a verified signature
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_completed_requires_verification;
ALTER TABLE payments ADD CONSTRAINT payments_completed_requires_verification
  CHECK (payment_status <> 'completed' OR (signature_verified AND razorpay_payment_id IS NOT NULL))
  NOT VALID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_razorpay_payment ON payments(razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;
-- Copy the payment result of older rows into orders.payment_status
UPDATE orders o SET payment_status = 'paid'
  FROM payments p
 WHERE p.order_id = o.order_id AND p.payment_status IN ('completed','paid') AND o.payment_status = 'pending';

-- ---------------------------------------------------------------------
-- 5. INVENTORY
--    stock_quantity    = units physically in stock
--    reserved_quantity = units held by unpaid orders
--    available         = stock_quantity - reserved_quantity
--    threshold         = low-stock threshold
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inventory (
  inventory_id      SERIAL PRIMARY KEY,
  product_id        VARCHAR(50) UNIQUE NOT NULL,
  stock_quantity    INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  reserved_quantity INTEGER NOT NULL DEFAULT 0,
  threshold         INTEGER NOT NULL DEFAULT 10,
  updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS reserved_quantity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_reserved_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_reserved_check
  CHECK (reserved_quantity >= 0 AND reserved_quantity <= stock_quantity);
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_threshold_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_threshold_check CHECK (threshold >= 0);

-- ---------------------------------------------------------------------
-- 6. STOCK MOVEMENTS (audit trail for every inventory change)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_movements (
  movement_id   SERIAL PRIMARY KEY,
  product_id    VARCHAR(50) NOT NULL REFERENCES inventory(product_id) ON DELETE CASCADE,
  order_id      INTEGER REFERENCES orders(order_id) ON DELETE SET NULL,
  movement_type VARCHAR(20) NOT NULL
                CHECK (movement_type IN ('initial','reserve','release','sale','restock','adjustment')),
  quantity      INTEGER NOT NULL,
  note          TEXT,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------
-- 7. LOW STOCK ALERTS (written by the trigger below)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS low_stock_alerts (
  alert_id      SERIAL PRIMARY KEY,
  inventory_id  INTEGER REFERENCES inventory(inventory_id) ON DELETE CASCADE,
  product_id    VARCHAR(50),
  current_stock INTEGER,
  threshold     INTEGER,
  alert_status  VARCHAR(20) DEFAULT 'active',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  resolved_at   TIMESTAMP
);
ALTER TABLE low_stock_alerts ADD COLUMN IF NOT EXISTS product_id VARCHAR(50);
ALTER TABLE low_stock_alerts ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP;
ALTER TABLE low_stock_alerts DROP CONSTRAINT IF EXISTS low_stock_alerts_alert_status_check;
ALTER TABLE low_stock_alerts ADD CONSTRAINT low_stock_alerts_alert_status_check
  CHECK (alert_status IN ('active','resolved'));
UPDATE low_stock_alerts a SET product_id = i.product_id
  FROM inventory i WHERE a.inventory_id = i.inventory_id AND a.product_id IS NULL;
-- Old versions could create more than one active alert for one product.
-- Keep the newest active alert and resolve the others before the unique index.
UPDATE low_stock_alerts a SET alert_status = 'resolved', resolved_at = CURRENT_TIMESTAMP
  WHERE alert_status = 'active' AND EXISTS (
    SELECT 1 FROM low_stock_alerts b
    WHERE b.inventory_id = a.inventory_id AND b.alert_status = 'active' AND b.alert_id > a.alert_id);
-- At most one active alert for each inventory row
CREATE UNIQUE INDEX IF NOT EXISTS uq_alerts_one_active ON low_stock_alerts(inventory_id)
  WHERE alert_status = 'active';

-- ---------------------------------------------------------------------
-- 8. CART AND WISHLIST (persisted per customer)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cart_items (
  cart_item_id SERIAL PRIMARY KEY,
  customer_id  INTEGER NOT NULL REFERENCES customers(customer_id) ON DELETE CASCADE,
  product_id   VARCHAR(50) NOT NULL,
  quantity     INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 10),
  added_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_cart_customer_product UNIQUE (customer_id, product_id)
);

CREATE TABLE IF NOT EXISTS wishlist_items (
  wishlist_item_id SERIAL PRIMARY KEY,
  customer_id      INTEGER NOT NULL REFERENCES customers(customer_id) ON DELETE CASCADE,
  product_id       VARCHAR(50) NOT NULL,
  added_at         TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_wishlist_customer_product UNIQUE (customer_id, product_id)
);

-- ---------------------------------------------------------------------
-- 9. SUPPORT TICKETS (contact form and return requests)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS support_tickets (
  ticket_id   SERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(customer_id) ON DELETE SET NULL,
  order_id    INTEGER REFERENCES orders(order_id) ON DELETE SET NULL,
  ticket_type VARCHAR(20) NOT NULL CHECK (ticket_type IN ('contact','return')),
  name        VARCHAR(255),
  email       VARCHAR(255) NOT NULL,
  subject     VARCHAR(255),
  message     TEXT NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','closed')),
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------
-- 10. RAZORPAY WEBHOOK EVENTS (idempotency for repeated deliveries)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  event_id     VARCHAR(100) PRIMARY KEY,
  event_type   VARCHAR(100) NOT NULL,
  razorpay_order_id VARCHAR(100),
  received_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------
-- 11. INDEXES
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_pending_expiry ON orders(expires_at) WHERE stock_state = 'reserved';
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_razorpay_order ON payments(razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_payments_razorpay_payment ON payments(razorpay_payment_id);
CREATE INDEX IF NOT EXISTS idx_inventory_product ON inventory(product_id);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON low_stock_alerts(alert_status);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_cart_customer ON cart_items(customer_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_customer ON wishlist_items(customer_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_product ON wishlist_items(product_id);

-- ---------------------------------------------------------------------
-- 12. TRIGGER: low-stock alerts
--     Fires after INSERT or UPDATE of stock, reservation or threshold.
--     available = stock_quantity - reserved_quantity
--     available <= threshold  -> open one active alert (or refresh it)
--     available >  threshold  -> resolve the active alert
-- ---------------------------------------------------------------------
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

DROP TRIGGER IF EXISTS trg_low_stock ON inventory;
CREATE TRIGGER trg_low_stock
AFTER INSERT OR UPDATE OF stock_quantity, reserved_quantity, threshold ON inventory
FOR EACH ROW EXECUTE FUNCTION check_low_stock();

-- ---------------------------------------------------------------------
-- 13. TRIGGER: updated_at timestamps
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_customers_updated ON customers;
CREATE TRIGGER trg_customers_updated BEFORE UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trg_orders_updated ON orders;
CREATE TRIGGER trg_orders_updated BEFORE UPDATE ON orders
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trg_inventory_updated ON inventory;
CREATE TRIGGER trg_inventory_updated BEFORE UPDATE ON inventory
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trg_payments_updated ON payments;
CREATE TRIGGER trg_payments_updated BEFORE UPDATE ON payments
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trg_cart_updated ON cart_items;
CREATE TRIGGER trg_cart_updated BEFORE UPDATE ON cart_items
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------
-- 14. REPORTING VIEW: one row for each order with customer and payment
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW v_order_overview AS
SELECT o.order_id, o.order_date, o.status AS order_status, o.payment_status,
       o.total_amount, c.customer_id, c.name AS customer_name, c.email,
       p.razorpay_order_id, p.razorpay_payment_id, p.payment_method,
       p.signature_verified,
       (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.order_id) AS item_count
  FROM orders o
  LEFT JOIN customers c ON c.customer_id = o.customer_id
  LEFT JOIN payments  p ON p.order_id    = o.order_id;
