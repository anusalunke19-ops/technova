# TECHNOVA

TECHNOVA is an e-commerce website for technology products. It is a DBMS project with a hybrid database design:

- **MongoDB** stores the product catalogue (8 categories, 268 products, flexible specifications, reviews).
- **PostgreSQL** stores customers, carts, wishlists, orders, payments, inventory, stock movements and low-stock alerts.
- **Razorpay (Test Mode only)** handles payments.
- **Node.js + Express** gives a REST API and serves the HTML, CSS and JavaScript frontend.

## Documents

| File | Contents |
|---|---|
| `PROJECT_CODE_EXPLANATION.md` | Folders, files, routes and code paths |
| `DBMS_VIVA_GUIDE.md` | Database design, transactions, trigger, viva questions |
| `SQL_COMMANDS.md` | PostgreSQL and MongoDB commands for the demonstration |
| `PAYMENT_INTEGRATION_GUIDE.md` | Razorpay flow, signature checks, webhook, test steps |
| `PRODUCT_COMPARISON_GUIDE.md` | Comparison rules and page |
| `backend/seeds/README.md` | Catalogue workbook and import |

## Requirements

- Node.js 18 or later
- PostgreSQL 13 or later
- MongoDB 6 or later (local, or MongoDB Atlas)
- A Razorpay account in Test Mode (only for payments)

## Setup on Windows (PowerShell)

1. Create the PostgreSQL database:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -c "CREATE DATABASE technova;"
   ```

2. Install the backend packages:

   ```powershell
   cd backend
   npm install
   ```

3. Create the configuration file:

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

4. In `.env`, set at least `PG_PASSWORD`, `MONGODB_URI` and `JWT_SECRET`. To make a random `JWT_SECRET`:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

5. Create the tables and import the catalogue:

   ```powershell
   npm run setup
   ```

6. Start the server:

   ```powershell
   npm start
   ```

7. Open <http://localhost:5000>.

### Optional steps

- Give the admin role to a registered customer:

  ```powershell
  npm run admin:grant -- someone@example.com
  ```

- Copy accounts from the old JSON file (`backend/data/registered_customers.json`) into PostgreSQL:

  ```powershell
  npm run migrate:json-customers
  ```

- Enable payments: put Razorpay **test** keys in `.env` and restart. Read `PAYMENT_INTEGRATION_GUIDE.md`.

## Environment variables

All variables are in `backend/.env.example`. Never commit `backend/.env`.

| Variable | Required | Meaning |
|---|---|---|
| `PORT` | no (5000) | HTTP port |
| `NODE_ENV` | no | `development` or `production` |
| `FRONTEND_URL` | no | Extra allowed browser origins, separated by commas |
| `MONGODB_URI` | yes | MongoDB connection string |
| `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD` | yes (or `DATABASE_URL`) | PostgreSQL connection |
| `DATABASE_URL` | no | One PostgreSQL connection string instead of `PG_*` |
| `PG_AUTO_MIGRATE` | no (true) | Apply the schema at server start |
| `JWT_SECRET` | yes | At least 16 characters. Use a long random value. |
| `JWT_EXPIRES_IN` | no (7d) | Token lifetime |
| `ORDER_PAYMENT_WINDOW_MINUTES` | no (30) | Time that an unpaid order holds its stock |
| `RAZORPAY_KEY_ID` | for payments | Test key id (`rzp_test_...`) |
| `RAZORPAY_KEY_SECRET` | for payments | Test key secret. Only the server reads it. |
| `RAZORPAY_WEBHOOK_SECRET` | for the webhook | Secret of the Razorpay webhook |
| `RAZORPAY_CURRENCY` | no (INR) | Currency |
| `RAZORPAY_MODE` | no (test) | Must be `test` |

## Tests

Start the server first. Then, in a second PowerShell window:

```powershell
cd backend
npm test
```

`npm test` runs `tests/api.test.js` (44 API and database checks). It creates test customers with `@example.com` emails. Use a development database.

The browser test needs Chrome and one more package:

```powershell
npm install --no-save puppeteer-core
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run test:browser
```

## Product images

79 products have a freely licensed photo from Wikipedia or Wikimedia Commons. Each product page links to the source of its photo. The other 189 products show the category illustration with the label "photo not available". To look for more photos, run `npm run catalogue:images`, check the new files, then run `npm run catalogue:generate` and `npm run catalogue:import`.
