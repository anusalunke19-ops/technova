# TECHNOVA Catalogue: Generate and Import

## 1. Files

| File | Job |
|---|---|
| `catalogue/<category>.js` | Source data: name, brand, price, MRP, launch year, specifications |
| `catalogue/index.js` | `loadCatalogue()` adds the product id, description, tags, initial stock and image |
| `catalogue/images.json` | Checked product photos (file name and source page) |
| `catalogue/images_rejected.json` | Photos that showed the wrong model. The image script skips them. |
| `fetchProductImages.js` | Downloads freely licensed photos from Wikipedia and Wikimedia Commons |
| `generateCatalogueExcel.js` | Writes `products_catalogue.xlsx`, `.csv` and `.json` |
| `importProducts.js` | Reads `products_catalogue.xlsx` and writes MongoDB and PostgreSQL |

The catalogue has 268 products in 8 categories. Prices are in INR with GST included.

## 2. Workbook columns (sheet `Products`)

| Column | Meaning |
|---|---|
| `product_id` | Unique id `TECH-<prefix>-<3 digits>`. The same value is the key in MongoDB and PostgreSQL. |
| `name` | Product name with the variant |
| `brand` | Manufacturer |
| `category` | Category name (for reading only) |
| `category_slug` | Must be a slug from the `Categories` sheet |
| `price` | Selling price in INR |
| `original_price` | MRP or launch price in INR. It must be equal to or more than `price`. |
| `description` | Product description |
| `image_url` | Image path or URL. Separate several values with commas. Empty: the site shows the category illustration. |
| `image_credit` | Source page of the image |
| `attributes` | JSON object with the category specifications |
| `warranty` | Warranty text (optional) |
| `launch_year` | Launch year |
| `tags` | Search tags, separated by commas |
| `stock_quantity` | Stock for a NEW inventory row. The importer never changes existing stock. |
| `threshold` | Low-stock threshold for a NEW inventory row |
| `is_active` | `true`: the store shows the product |
| `is_featured` | `true`: the Featured section shows the product |

The workbook has no rating or review columns. Ratings come only from customer reviews on the site.

Category prefixes: `SP` smartphones, `LP` laptops, `TB` tablets, `HP` headphones and earbuds, `SW` smartwatches, `CM` cameras, `CA` computer accessories, `GM` gaming.

## 3. Add or change a product

1. Edit the category file in `catalogue/`, or edit `products_catalogue.xlsx` directly.
2. For a new product, use the next free number in that category.
3. Put only specification values from the manufacturer. Leave out a value that you do not know. The site shows "Not Available".
4. If you edited a category file, run `npm run catalogue:generate`.
5. Run `npm run catalogue:import`.

## 4. Commands (run in `backend/`)

```powershell
npm run catalogue:generate                       # write the workbook from catalogue/*.js
node seeds/importProducts.js --dry-run           # validate only, write nothing
npm run catalogue:import                         # import into MongoDB and PostgreSQL
node seeds/importProducts.js --deactivate-missing  # also hide products that are not in the file
npm run catalogue:images                         # optional: look for more free photos (slow, needs internet)
```

`npm run catalogue:generate` overwrites `products_catalogue.xlsx`. If you edited the workbook by hand, do not run it, or copy your changes into `catalogue/*.js` first.

## 5. What the importer does

1. Validates every row. A row with an error is reported and skipped.
2. Upserts the 8 categories by slug.
3. Upserts each product by `product_id`. Rating, reviews and `sold_count` are set only for a new product.
4. Creates the MongoDB indexes.
5. Inserts a PostgreSQL inventory row and an `initial` stock movement only for a product without a row.
6. Hides old documents that have no `product_id` (from an earlier version).
7. Prints a report and a cross-database check.

A second run with the same file prints `0 inserted, 268 updated` and `0 created, 268 already existed (stock kept)`.
