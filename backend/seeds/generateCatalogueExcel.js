/**
 * Writes the product catalogue to Excel, CSV and JSON.
 *
 *   npm run catalogue:generate
 *
 * Source: seeds/catalogue/*.js (one file per category) + seeds/catalogue/images.json
 * Output: seeds/products_catalogue.xlsx  (sheets: Products, Categories, Columns)
 *         seeds/products_catalogue.csv   (Products sheet only)
 *         seeds/products_catalogue.json  (Products sheet only)
 *
 * In the Excel file, "attributes" is a JSON text column, so each category can
 * keep its own specification keys. importProducts.js parses it again.
 */
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const { loadCatalogue } = require('./catalogue');
const categories = require('../config/categories');

const COLUMNS = [
  ['product_id', 'Unique id. Format TECH-<category prefix>-<3 digits>. Same value in MongoDB and PostgreSQL.'],
  ['name', 'Product name with the variant (storage, colour or configuration).'],
  ['brand', 'Manufacturer.'],
  ['category', 'Category name (for reading only).'],
  ['category_slug', 'Category key. Must be one of the slugs in the Categories sheet.'],
  ['price', 'Selling price in INR, GST included.'],
  ['original_price', 'MRP / launch price in INR. The discount is calculated from it.'],
  ['description', 'Product description.'],
  ['image_url', 'Image path or URL. Several values: separate with commas. Empty = category illustration.'],
  ['image_credit', 'Source page of the image (Wikimedia Commons / Wikipedia).'],
  ['attributes', 'JSON object with the category-specific specifications.'],
  ['warranty', 'Warranty text (optional).'],
  ['launch_year', 'Year the model was launched.'],
  ['tags', 'Search tags, comma separated.'],
  ['stock_quantity', 'Initial stock for a NEW PostgreSQL inventory row. The importer never overwrites existing stock.'],
  ['threshold', 'Low-stock threshold for a NEW inventory row.'],
  ['is_active', 'true = visible in the store.'],
  ['is_featured', 'true = shown in the Featured section.'],
];

function main() {
  const rows = loadCatalogue().map((p) => ({
    product_id: p.product_id,
    name: p.name,
    brand: p.brand,
    category: p.category,
    category_slug: p.category_slug,
    price: p.price,
    original_price: p.original_price,
    description: p.description,
    image_url: p.image_url,
    image_credit: p.image_credit,
    attributes: JSON.stringify(p.attributes),
    warranty: p.warranty,
    launch_year: p.launch_year,
    tags: p.tags.join(', '),
    stock_quantity: p.stock_quantity,
    threshold: p.threshold,
    is_active: p.is_active,
    is_featured: p.is_featured,
  }));

  const ids = new Set();
  for (const r of rows) {
    if (ids.has(r.product_id)) throw new Error(`Duplicate product_id ${r.product_id}`);
    ids.add(r.product_id);
  }

  const wb = xlsx.utils.book_new();
  const products = xlsx.utils.json_to_sheet(rows, { header: COLUMNS.map((c) => c[0]) });
  products['!cols'] = [14, 48, 14, 20, 20, 10, 12, 70, 34, 40, 80, 14, 10, 40, 10, 9, 8, 10].map((w) => ({ wch: w }));
  products['!autofilter'] = { ref: products['!ref'] };
  xlsx.utils.book_append_sheet(wb, products, 'Products');

  const cats = xlsx.utils.json_to_sheet(categories.map((c) => ({
    category_slug: c.slug, category_name: c.category_name, id_prefix: `TECH-${c.prefix}-`,
    description: c.description, spec_keys: c.spec_keys.map((k) => k.key).join(', '),
    product_count: rows.filter((r) => r.category_slug === c.slug).length,
  })));
  cats['!cols'] = [{ wch: 22 }, { wch: 22 }, { wch: 12 }, { wch: 55 }, { wch: 90 }, { wch: 13 }];
  xlsx.utils.book_append_sheet(wb, cats, 'Categories');

  const cols = xlsx.utils.aoa_to_sheet([['column', 'meaning'], ...COLUMNS]);
  cols['!cols'] = [{ wch: 16 }, { wch: 110 }];
  xlsx.utils.book_append_sheet(wb, cols, 'Columns');

  const out = path.join(__dirname, 'products_catalogue.xlsx');
  xlsx.writeFile(wb, out);
  fs.writeFileSync(path.join(__dirname, 'products_catalogue.csv'), xlsx.utils.sheet_to_csv(products));
  fs.writeFileSync(path.join(__dirname, 'products_catalogue.json'), JSON.stringify(rows, null, 2));

  const withImage = rows.filter((r) => r.image_url).length;
  console.log(`Wrote ${rows.length} products in ${categories.length} categories to ${out}`);
  console.log(`Products with a photo: ${withImage}. Products with the category illustration: ${rows.length - withImage}.`);
}

main();
