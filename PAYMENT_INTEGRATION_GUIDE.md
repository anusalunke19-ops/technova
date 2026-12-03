# Payment Integration Guide (Razorpay Test Mode)

TECHNOVA uses Razorpay Standard Checkout in **Test Mode only**. No real money moves.

The server accepts only a key id that starts with `rzp_test_`. A live key (`rzp_live_`) stops the payment routes.

## 1. Rules that the code follows

- The browser never receives the Razorpay **Key Secret**. `GET /api/payments/config` returns only the public key id.
- TECHNOVA never collects card numbers, CVV, UPI PINs or bank passwords. You type them only in the Razorpay window.
- The server calculates every amount. The browser cannot change a price, a shipping cost or a total.
- An order becomes `paid` only after these two checks pass:
  1. The HMAC SHA256 signature from Razorpay Checkout is correct.
  2. The Razorpay API reports a `captured` payment for the same Razorpay order, amount and currency.
- The code never creates a payment id or a gateway response. If Razorpay is not configured, the payment routes return HTTP 503. The order stays unpaid.
- A database CHECK constraint (`payments_completed_requires_verification`) stops a payment row from becoming `completed` without `signature_verified = TRUE` and a `razorpay_payment_id`.

## 2. Configuration

Put these values in `backend/.env`. `backend/.env.example` lists them with placeholders.

| Variable | Meaning |
|---|---|
| `RAZORPAY_KEY_ID` | Test key id. It must start with `rzp_test_`. |
| `RAZORPAY_KEY_SECRET` | Test key secret. Only the server reads it. |
| `RAZORPAY_WEBHOOK_SECRET` | The secret that you type when you create the webhook in the Razorpay Dashboard. |
| `RAZORPAY_CURRENCY` | `INR` |
| `RAZORPAY_MODE` | `test` |
| `ORDER_PAYMENT_WINDOW_MINUTES` | Minutes that an unpaid order keeps its stock reservation (default 30). |

To get the test keys:

1. Sign in to the Razorpay Dashboard.
2. Switch the mode toggle to **Test Mode**.
3. Open **Account & Settings → API Keys** and generate a test key.
4. Copy the key id and the key secret into `backend/.env`.
5. Restart the server. The log shows `Razorpay SDK ready in TEST mode`.

The server rejects a value that contains `your`, `placeholder`, `here` or `xxxx`. It treats such a value as "not configured".

## 3. Payment flow

```
Browser (checkout-review.html)          TECHNOVA server                        Razorpay
-------------------------------         ------------------------------         -----------------
1 POST /api/orders  ------------------> build order from cart_items
  {shippingAddress, deliveryMethod,     prices from MongoDB
   clientRequestId}                     ONE TRANSACTION:
                                          INSERT orders, order_items
                                          INSERT payments (pending)
                                          reserve inventory (+ stock_movements)
                    <------------------ 201 {order}

2 POST /api/payments/razorpay/create-order -> razorpay.orders.create ----------> order_xxx
  {order_id}                            amount = total_amount x 100 (paise)
                                        receipt = TN-ORDER-<id>
                    <------------------ {key_id, razorpay_order_id, amount, timeout}

3 new Razorpay({...}).open()  ----------------------------------------------->  customer pays
                    <------------------------------------------------------- {razorpay_order_id,
                                                                              razorpay_payment_id,
                                                                              razorpay_signature}
4 POST /api/payments/razorpay/verify -> a. HMAC check
                                        b. razorpay.payments.fetch(id) ------> payment entity
                                           check order_id, amount, currency
                                           capture if status = authorized
                                        c. ONE TRANSACTION (SELECT ... FOR UPDATE):
                                           payments -> completed, signature_verified
                                           orders   -> processing / paid
                                           inventory: stock - q, reserved - q (sale)
                                           DELETE paid lines from cart_items
                                        d. MongoDB: products.sold_count + q
                    <------------------ {success, order_id, payment_id}
5 order-confirmation.html?order=<id>
```

### Signature check

`config/razorpay.js` computes:

```
expected = HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
```

It compares `expected` with `razorpay_signature` with `crypto.timingSafeEqual`. If they differ, the server:

- sets the payment row to `failed` with the reason "Invalid checkout signature",
- sets the order `payment_status` to `failed`,
- returns HTTP 400 with the code `INVALID_SIGNATURE`.

The stock stays reserved, so the customer can try again before the payment window ends.

## 4. Failure, cancel and expiry

| Event | Route | Result |
|---|---|---|
| Razorpay reports `payment.failed` in the browser | `POST /api/payments/razorpay/failure` | If the request has a payment id, the server fetches that payment from Razorpay and records the failure only if Razorpay reports `failed`. Without a payment id, it records the reason from the browser. A failure never marks an order as paid. The stock stays reserved for a retry. |
| Customer clicks "Cancel this order" | `POST /api/payments/razorpay/cancel` or `POST /api/orders/:id/cancel` | The server first asks Razorpay for payments on the order. If a payment is captured, the server confirms the order. Otherwise it cancels the order and releases the stock. |
| Customer closes the Razorpay window | none | The order stays pending. The page shows "Pay" and "Cancel this order". |
| Payment window ends | background job every 2 minutes (`expireStaleOrders`) | Same check as cancel: captured payments confirm the order, other orders are cancelled and the stock is released. |

## 5. Idempotency (no double processing)

- **Order creation:** `clientRequestId` is unique for each customer (partial unique index). A double click returns the first order with `duplicate: true`.
- **Razorpay order:** `create-order` reuses the stored `razorpay_order_id` for the same TECHNOVA order.
- **Verify:** `finalizeSuccessfulPayment` locks the order and the payment rows with `SELECT ... FOR UPDATE`. A second call for the same payment returns `alreadyProcessed`. Stock is deducted once.
- **Webhook:** each event id goes into `payment_webhook_events` (primary key). A repeated event returns `{"status":"duplicate"}`.
- `razorpay_payment_id` has a partial unique index, so one Razorpay payment cannot pay two orders.

## 6. Webhook

Endpoint: `POST /api/payments/webhook`

1. In the Razorpay Dashboard (Test Mode), open **Webhooks → Add New Webhook**.
2. Enter the public URL of your server plus `/api/payments/webhook`. For a local server, use a tunnel tool. Razorpay cannot reach `localhost`.
3. Type a secret. Put the same secret in `RAZORPAY_WEBHOOK_SECRET`.
4. Select the events `payment.authorized`, `payment.captured`, `payment.failed` and `order.paid`.

The server checks `X-Razorpay-Signature = HMAC_SHA256(raw body, RAZORPAY_WEBHOOK_SECRET)`. It uses the raw request bytes (`req.rawBody`), not the parsed JSON. If the secret is not set, the route returns HTTP 503. A wrong signature returns HTTP 400.

The webhook signature proves that Razorpay sent the payload. For `payment.captured` and `order.paid`, the server runs the same `finalizeSuccessfulPayment` checks as the checkout path: the Razorpay order id, the amount in paise, the currency and the `captured` status must match the stored order. For `payment.authorized`, the server first captures the payment through the API. For `payment.failed`, it records the failure. An event for an unknown Razorpay order returns `{"status":"ignored"}`. If processing fails, the server removes the event row, so the next Razorpay retry runs again.

## 7. What the database stores

| Table / column | Value |
|---|---|
| `payments.razorpay_order_id` | `order_...` from Razorpay |
| `payments.razorpay_payment_id` | `pay_...` from Razorpay |
| `payments.razorpay_signature` | The checkout signature (never returned by customer APIs) |
| `payments.signature_verified`, `verified_at` | Result of the server check |
| `payments.payment_method` | `upi`, `card`, `netbanking` or `wallet` (from Razorpay) |
| `payments.gateway_response` | A reduced copy of the Razorpay payment. `sanitizeGatewayPayment()` removes card details, VPA, email and phone. |
| `payments.failure_reason` | The Razorpay error description |

## 8. How to test a payment (Test Mode)

1. Put real **test** keys in `backend/.env` and restart the server.
2. Sign in, add a product to the cart and open **Checkout**.
3. Enter an address, select delivery, then click **Review order**.
4. Click **Place order and pay**. The Razorpay window opens.
5. Pay with a test method from the Razorpay test data page (<https://razorpay.com/docs/payments/payments/test-card-details/>).
6. Check the confirmation page. It shows the payment id and "Verified by server".
7. Check the database:

```sql
SELECT order_id, status, payment_status, stock_state FROM orders ORDER BY order_id DESC LIMIT 1;
SELECT payment_status, signature_verified, razorpay_payment_id, payment_method FROM payments ORDER BY payment_id DESC LIMIT 1;
SELECT movement_type, quantity FROM stock_movements WHERE order_id = (SELECT MAX(order_id) FROM orders);
```

Expected: `processing / paid / committed`, then `completed / true / pay_...`, then one `reserve` and one `sale` row.

To test a failure, use a failing test method from the same Razorpay page. The order stays `pending` and the payment row shows `failed` with the reason.

## 9. Files

| File | Job |
|---|---|
| `backend/config/razorpay.js` | Key checks, SDK client, signature functions |
| `backend/services/paymentService.js` | Gateway fetch, capture, finalize transaction, failure, cancel, expiry |
| `backend/controllers/paymentController.js` | HTTP routes |
| `backend/routes/payments.js` | Route table |
| `frontend/checkout-review.html` | Creates the order, opens Razorpay Checkout, calls verify |
| `frontend/js/checkout.js` | Loads `https://checkout.razorpay.com/v1/checkout.js` |
