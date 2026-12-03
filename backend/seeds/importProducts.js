/**
 * Imports products_catalogue.xlsx into MongoDB and creates the matching
 * PostgreSQL inventory rows.
 *
 *   npm run catalogue:import                       (normal run)
 *   npm run catalogue:import -- --dry-run          (validate only, write nothing)
 *   npm run catalogue:import -- --deactivate-missing
 *        (hide MongoDB products that are not in the file; nothing is deleted)
 *
 * The import is idempotent:
 *   - MongoDB: upsert by product_id. A second run updates rows, it never
 *     duplicates them. Reviews, ratings and sold_count are kept.
 *   - PostgreSQL: INSERT ... ON CONFLICT (product_id) DO NOTHING.
 *     Existing stock levels are never overwritten.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const mongoose = require('mongoose');

const Category = require('../models/mongo/Category');
const Product = require('../models/mongo/Product');
const { pool, applySchema, closePostgres } = require('../config/postgresql');
const categories = require('../config/categories');
const { PRODUCT_ID_PATTERN } = require('../utils/productLookup');

const DRY_RUN = process.argv.includes('--dry-run');
const DEACTIVATE_MISSING = process.argv.includes('--deactivate-missing');
const FILE = path.join(__dirname, 'products_catalogue.xlsx');

const bool = (v, dflt) => (v === undefined || v === '' ? dflt : String(v).toLowerCase() === 'true');

/** Returns { product, stock, threshold } or throws an Error that names the problem. */
function parseRow(row, slugs) {
  const err = (m) => { throw new Error(m); };
  const productId = String(row.product_id || '').trim();
  if (!PRODUCT_ID_PATTERN.test(productId)) err(`product_id "${productId}" is not in the format TECH-XX-000`);
  const name = String(row.name || '').trim() || err('name is empty');
  const brand = String(row.brand || '').trim() || err('brand is empty');
  const slug = String(row.category_slug || '').trim();
  if (!slugs.has(slug)) err(`category_slug "${slug}" is not a known category`);
  const prefix = categories.find((c) => c.slug === slug).prefix;
  if (!productId.startsWith(`TECH-${prefix}-`)) err(`product_id prefix does not match category ${slug} (expected TECH-${prefix}-)`);
  const price = Number(row.price);
  if (!(price > 0)) err('price must be a positive number');
  const original = row.original_price === '' || row.original_price === undefined ? price : Number(row.original_price);
  if (!(original > 0)) err('original_price must be a positive number');
  if (original < price) err('original_price is lower than price');

  let attributes = {};
  if (row.attributes) {
    try { attributes = JSON.parse(row.attributes); } catch (e) { err('attributes is not valid JSON'); }
    if (typeof attributes !== 'object' || Array.isArray(attributes)) err('attributes must be a JSON object');
  }
  const stock = row.stock_quantity === '' || row.stock_quantity === undefined ? 0 : Number(row.stock_quantity);
  if (!Number.isInteger(stock) || stock < 0) err('stock_quantity must be a whole number >= 0');
  const threshold = row.threshold === '' || row.threshold === undefined ? 5 : Number(row.threshold);
  if (!Number.isInteger(threshold) || threshold < 0) err('threshold must be a whole number >= 0');

  const images = String(row.image_url || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    stock,
    threshold,
    product: {
      product_id: productId,
      name,
      brand,
      price,
      original_price: original,
      description: String(row.description || '').trim(),
      images,
      image_credit: String(row.image_credit || '').trim() || undefined,
      category_slug: slug,
      attributes,
      warranty: String(row.warranty || '').trim() || undefined,
      launch_year: row.launch_year ? Number(row.launch_year) : undefined,
      tags: String(row.tags || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      is_active: bool(row.is_active, true),
      is_featured: bool(row.is_featured, false),
    },
  };
}

async function main() {
  console.log(`TECHNOVA catalogue import${DRY_RUN ? ' (dry run)' : ''}`);
  if (!fs.existsSync(FILE)) throw new Error(`${FILE} not found. Run "npm run catalogue:generate" first.`);

  const wb = xlsx.readFile(FILE);
  const rows = xlsx.utils.sheet_to_json(wb.Sheets.Products || wb.Sheets[wb.SheetNames[0]], { defval: '' });
  console.log(`Read ${rows.length} rows from ${path.basename(FILE)}`);

  // 1. Validate every row before anything is written
  const slugs = new Set(categories.map((c) => c.slug));
  const valid = [];
  const failed = [];
  const seen = new Set();
  rows.forEach((row, i) => {
    try {
      const parsed = parseRow(row, slugs);
      if (seen.has(parsed.product.product_id)) throw new Error(`duplicate product_id ${parsed.product.product_id} in the file`);
      seen.add(parsed.product.product_id);
      valid.push(parsed);
    } catch (e) {
      failed.push({ row: i + 2, product_id: row.product_id, reason: e.message });
    }
  });
  console.log(`Validation: ${valid.length} valid, ${failed.length} failed`);
  failed.forEach((f) => console.log(`  row ${f.row} (${f.product_id || 'no id'}): ${f.reason}`));
  if (DRY_RUN) return;

  // 2. Connect to both databases
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/technova', { serverSelectionTimeoutMS: 8000 });
  console.log(`MongoDB connected (${mongoose.connection.name})`);
  let pgAvailable = false;
  try {
    await pool.query('SELECT 1');
    await applySchema();
    pgAvailable = true;
  } catch (err) {
    console.warn(`PostgreSQL is not running (${err.message}). Skipping PostgreSQL inventory insert.`);
  }

  // 3. Categories (upsert by slug)
  const catIds = new Map();
  for (const c of categories) {
    const doc = await Category.findOneAndUpdate(
      { slug: c.slug },
      { $set: { category_name: c.category_name, slug: c.slug, description: c.description, icon: c.icon, image: `/images/categories/${c.slug}.svg`, display_order: c.display_order, spec_keys: c.spec_keys, is_active: true } },
      { upsert: true, new: true, runValidators: true }
    );
    catIds.set(c.slug, doc._id);
  }
  console.log(`Categories upserted: ${catIds.size}`);

  // 4. Products (upsert by product_id)
  let inserted = 0; let updated = 0;
  for (const { product } of valid) {
    try {
      const res = await Product.updateOne(
        { product_id: product.product_id },
        {
          $set: { ...product, category_id: catIds.get(product.category_slug) },
          $setOnInsert: { rating: 0, review_count: 0, reviews: [], sold_count: 0 },
        },
        { upsert: true, runValidators: true }
      );
      if (res.upsertedCount) inserted++; else updated++;
    } catch (e) {
      failed.push({ product_id: product.product_id, reason: `MongoDB: ${e.message}` });
    }
  }
  await Product.syncIndexes();
  console.log(`MongoDB products: ${inserted} inserted, ${updated} updated`);

  // 5. PostgreSQL inventory (new rows only; existing stock is preserved)
  if (pgAvailable) {
    let invCreated = 0; let invKept = 0;
    for (const { product, stock, threshold } of valid) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await client.query(
          `INSERT INTO inventory (product_id, stock_quantity, threshold) VALUES ($1, $2, $3)
           ON CONFLICT (product_id) DO NOTHING RETURNING inventory_id`,
          [product.product_id, stock, threshold]
        );
        if (r.rowCount) {
          await client.query(
            `INSERT INTO stock_movements (product_id, movement_type, quantity, note) VALUES ($1, 'initial', $2, 'Catalogue import')`,
            [product.product_id, stock]
          );
          invCreated++;
        } else {
          invKept++;
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        failed.push({ product_id: product.product_id, reason: `PostgreSQL: ${e.message}` });
      } finally {
        client.release();
      }
    }
    console.log(`PostgreSQL inventory: ${invCreated} created, ${invKept} already existed (stock kept)`);
  } else {
    console.log('PostgreSQL inventory skipped (PostgreSQL not connected).');
  }

  // 6. Cross-database check
  const fileIds = valid.map((v) => v.product.product_id);
  const others = await Product.find({ product_id: { $nin: fileIds }, is_active: true }).select('product_id name').lean();
  if (others.length) {
    console.log(`${others.length} active MongoDB product(s) are not in the file${DEACTIVATE_MISSING ? ' and are now hidden' : ' (use --deactivate-missing to hide them)'}`);
    if (DEACTIVATE_MISSING) await Product.updateMany({ product_id: { $in: others.map((o) => o.product_id) } }, { $set: { is_active: false } });
  }
  // Old seed scripts created products without a product_id. They cannot map to
  // PostgreSQL, so they are hidden (not deleted).
  const legacy = await Product.updateMany({ product_id: { $exists: false }, is_active: true }, { $set: { is_active: false } });
  if (legacy.modifiedCount) console.log(`${legacy.modifiedCount} old MongoDB product(s) without a product_id are now hidden.`);
  if (pgAvailable) {
    const { rows: orphanRows } = await pool.query('SELECT product_id FROM inventory WHERE NOT (product_id = ANY($1::varchar[]))', [fileIds]);
    if (orphanRows.length) console.log(`${orphanRows.length} PostgreSQL inventory row(s) have no product in the file (kept).`);
  }

  console.log('\nSummary');
  console.log(`  valid rows        : ${valid.length}`);
  console.log(`  failed            : ${failed.length}`);
  failed.forEach((f) => console.log(`    ${f.product_id || `row ${f.row}`}: ${f.reason}`));
}

main()
  .catch((err) => { console.error(`Import stopped: ${err.message}`); process.exitCode = 1; })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
    await closePostgres().catch(() => {});
  });
