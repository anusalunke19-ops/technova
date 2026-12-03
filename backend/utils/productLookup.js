/**
 * Product lookups in MongoDB.
 *
 * PostgreSQL code calls these functions to check that a product_id exists
 * and to read the current price. This is the "logical foreign key" between
 * the two databases. There is no file-based fallback.
 */
const Product = require('../models/mongo/Product');

const PRODUCT_ID_PATTERN = /^TECH-[A-Z]{2}-\d{3}$/;

function isValidProductId(id) {
  return typeof id === 'string' && PRODUCT_ID_PATTERN.test(id);
}

const LIST_FIELDS = 'product_id name brand price original_price images category_slug category_id rating review_count is_active is_featured attributes warranty launch_year sold_count tags';

/** Returns a plain object for one active product, or null. */
async function findProductByIdOrSku(id) {
  if (!isValidProductId(id)) return null;
  return Product.findOne({ product_id: id, is_active: true }).select(LIST_FIELDS).lean({ flattenMaps: true });
}

/** Returns Map(product_id -> product) for the active products in ids. */
async function findProductsByIdsOrSkus(ids) {
  const unique = [...new Set((ids || []).filter(isValidProductId))];
  if (unique.length === 0) return new Map();
  const docs = await Product.find({ product_id: { $in: unique }, is_active: true })
    .select(LIST_FIELDS)
    .lean({ flattenMaps: true });
  return new Map(docs.map((d) => [d.product_id, d]));
}

/** Short product shape for cart, wishlist and order responses. */
function toSummary(p) {
  if (!p) return null;
  return {
    product_id: p.product_id,
    name: p.name,
    brand: p.brand,
    price: p.price,
    original_price: p.original_price,
    image: (p.images && p.images[0]) || null,
    category_slug: p.category_slug,
    rating: p.rating,
    review_count: p.review_count,
  };
}

module.exports = { findProductByIdOrSku, findProductsByIdsOrSkus, isValidProductId, toSummary, PRODUCT_ID_PATTERN };
