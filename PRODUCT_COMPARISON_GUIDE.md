# Product Comparison Guide

The comparison page (`frontend/compare.html`) shows 2 to 4 products side by side.

## 1. Rules

| Rule | Where the rule is checked |
|---|---|
| At least 2 products | Browser (`compare.js`) and server (`GET /api/products/compare`, HTTP 400) |
| At most 4 products | Browser and server (HTTP 400) |
| All products from one category | Browser (toast with "Start a new comparison") and server (HTTP 400, code `CATEGORY_MISMATCH`) |
| Products must exist and be active | Server (HTTP 404 with the missing ids) |
| Missing value | Shown as **Not Available**. The page never fills in a value. |

## 2. How a customer uses it

1. Click the compare button (two vertical lines) on a product card, or click **Compare** on a product page.
2. A tray at the bottom of the page shows the selected products (up to 4).
3. Add products from the same category. A product from another category shows a warning. The customer can start a new comparison with that product.
4. Click **Compare** in the tray or in the header.
5. On the comparison page:
   - **Show only differences** hides the rows where all values are equal.
   - **Copy link** copies `compare.html?ids=A,B,C`. Another person can open the same comparison.
   - **Add to cart** and **Remove** work in each column.
   - The picker below the table adds more products from the same category.

## 3. Selection storage

`frontend/js/compare.js` keeps the selection in `localStorage` under the key `technova_compare`:

```json
[{ "product_id": "TECH-LP-001", "name": "...", "brand": "Apple", "category_slug": "laptops", "image": "/images/products/TECH-LP-001.jpg" }]
```

- The selection survives page changes and browser restarts.
- A `storage` event updates other open tabs.
- If `localStorage` is blocked (private window), the code catches the error. The comparison then works only on the current page.
- The tray is hidden on the sign-in, register, checkout and confirmation pages, so it cannot cover a form.

The page always loads the current data from the server. The stored names are only for the tray.

## 4. Server endpoint

```
GET /api/products/compare?ids=TECH-LP-001,TECH-LP-002,TECH-LP-003
```

Response:

```json
{
  "success": true,
  "category": { "name": "Laptops", "slug": "laptops",
                "spec_keys": [{ "key": "processor", "label": "Processor" }, ...] },
  "products": [ { "product_id": "TECH-LP-001", "price": 89900, "attributes": {...},
                  "stock": { "available": 13, "in_stock": true, "low_stock": false } }, ... ]
}
```

- `spec_keys` comes from the category document in MongoDB. It sets the row order and the row labels.
- `stock` comes from PostgreSQL `inventory` (`stock_quantity - reserved_quantity`).
- The products come back in the same order as `ids`.

## 5. Table rows

| Group | Rows |
|---|---|
| Overview | Price, Launch price (MRP), Discount, Brand, Customer rating, Availability, Launch year |
| Specifications | One row for each `spec_keys` entry of the category, then any extra attribute keys |

A row is marked **differs** (lime tint and label) when:

- the values are not all equal (after trimming and lower-casing), or
- some products have a value and some do not.

The lowest price is shown in lime when the prices differ.

## 6. Category specification keys

| Category | Keys |
|---|---|
| Smartphones | processor, ram, storage, display, refresh_rate, battery, rear_camera, front_camera, os, network_5g |
| Laptops | processor, ram, storage, gpu, display, refresh_rate, battery, os, weight |
| Tablets | processor, display, ram, storage, battery, connectivity, os |
| Headphones & Earbuds | type, connectivity, noise_cancellation, battery_life, microphone, water_resistance, driver |
| Smartwatches | display, battery, sensors, health_features, connectivity, water_resistance, compatibility |
| Cameras | camera_type, sensor, megapixels, lens_mount, video_resolution, autofocus, stabilization, connectivity |
| Computer Accessories | accessory_type, connectivity, compatibility, key_specs |
| Gaming | product_type, platform, processor_gpu, storage, resolution, refresh_rate, connectivity, key_features |

`backend/config/categories.js` defines these keys. The catalogue import writes them to the `categories` collection.

## 7. Responsive layout

- The table is in a scroll container. The first column (row labels) is sticky.
- Below 600 px, the tray shows only the thumbnails and the buttons.
- The page has no horizontal page scroll at 390 px width. The headless browser test checks this.

## 8. Tests that ran

From the headless browser test `backend/tests/browser.e2e.js` and the API test `backend/tests/api.test.js` (both ran on 19 November 2026):

- 3 smartphones added from cards. The tray shows 3.
- A laptop added next. The tray still shows 3 and a warning appears.
- The comparison table has 3 columns, 13 rows marked "differs" and 5 "Not Available" cells.
- "Show only differences" leaves only the marked rows.
- A shared link with a phone and a laptop is rejected by the server.
- API: 3 laptops return 200. Mixed categories return 400 `CATEGORY_MISMATCH`. 1 or 5 ids return 400.
