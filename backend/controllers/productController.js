/**
 * Product catalogue API.
 *
 * MongoDB gives the product documents. PostgreSQL gives stock availability.
 * The "in stock" filter and the "trending" list are hybrid queries: they
 * read product_ids from PostgreSQL and then read the products from MongoDB.
 */
const Product = require('../models/mongo/Product');
const Category = require('../models/mongo/Category');
const { pool } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { isValidProductId } = require('../utils/productLookup');
const v = require('../utils/validate');

const CARD_FIELDS = 'product_id name brand price original_price images category_slug rating review_count is_featured tags launch_year sold_count warranty';

// Old URLs used short slugs. Map them to the current slugs.
const SLUG_ALIASES = {
  audio: 'headphones-earbuds', headphones: 'headphones-earbuds', earbuds: 'headphones-earbuds',
  wearables: 'smartwatches', watches: 'smartwatches', accessories: 'computer-accessories',
};
const normalizeSlug = (slug) => {
  const s = String(slug || '').toLowerCase().trim();
  return SLUG_ALIASES[s] || s;
};

// Search words that mean a category
const CATEGORY_WORDS = {
  phone: 'smartphones', phones: 'smartphones', mobile: 'smartphones', mobiles: 'smartphones', smartphone: 'smartphones',
  laptop: 'laptops', notebook: 'laptops', ultrabook: 'laptops',
  tablet: 'tablets', ipad: 'tablets', tab: 'tablets',
  headphone: 'headphones-earbuds', headphones: 'headphones-earbuds', earbud: 'headphones-earbuds', earbuds: 'headphones-earbuds', earphones: 'headphones-earbuds', tws: 'headphones-earbuds',
  watch: 'smartwatches', smartwatch: 'smartwatches', watches: 'smartwatches', band: 'smartwatches',
  camera: 'cameras', cameras: 'cameras', dslr: 'cameras', mirrorless: 'cameras',
  mouse: 'computer-accessories', keyboard: 'computer-accessories', monitor: 'computer-accessories', ssd: 'computer-accessories', webcam: 'computer-accessories', router: 'computer-accessories',
  console: 'gaming', gaming: 'gaming', controller: 'gaming', playstation: 'gaming', xbox: 'gaming',
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SORTS = {
  price_asc: { price: 1, _id: 1 },
  price_desc: { price: -1, _id: 1 },
  rating: { rating: -1, review_count: -1, _id: 1 },
  newest: { launch_year: -1, createdAt: -1, _id: 1 },
  popularity: { sold_count: -1, review_count: -1, _id: 1 },
  name: { name: 1 },
};
// Older frontend values
const SORT_ALIASES = { price: 'price_asc', '-price': 'price_desc', '-rating': 'rating', '-createdAt': 'newest' };

/** Adds { stock: { available, in_stock, low_stock } } from PostgreSQL. */
async function attachAvailability(products) {
  const ids = products.map((p) => p.product_id);
  let stock = new Map();
  try {
    stock = await inventoryService.getAvailability(pool, ids);
  } catch (e) {
    // If PostgreSQL is not connected, default to in_stock: true so products can be viewed
  }
  return products.map((p) => {
    const s = stock.get(p.product_id);
    const available = s ? Math.max(0, s.available) : 10;
    return {
      ...p,
      _id: p.product_id, // the frontend uses product_id everywhere
      stock: { available, in_stock: available > 0, low_stock: s ? available > 0 && available <= s.threshold : false, tracked: Boolean(s) },
    };
  });
}

async function inStockProductIds() {
  try {
    const { rows } = await pool.query('SELECT product_id FROM inventory WHERE stock_quantity - reserved_quantity > 0');
    return rows.map((r) => r.product_id);
  } catch (e) {
    return [];
  }
}

/** Builds the MongoDB filter from the query string. */
async function buildFilter(query) {
  const filter = { is_active: true };
  const category = normalizeSlug(query.category || query.slug);
  if (category) filter.category_slug = category;

  if (query.brand) {
    const brands = String(query.brand).split(',').map((b) => b.trim()).filter(Boolean).slice(0, 20);
    if (brands.length) filter.brand = { $in: brands.map((b) => new RegExp(`^${escapeRegex(b)}$`, 'i')) };
  }
  const min = parseFloat(query.minPrice);
  const max = parseFloat(query.maxPrice);
  if (!Number.isNaN(min) || !Number.isNaN(max)) {
    filter.price = {};
    if (!Number.isNaN(min)) filter.price.$gte = min;
    if (!Number.isNaN(max)) filter.price.$lte = max;
  }
  const rating = parseFloat(query.rating);
  if (!Number.isNaN(rating) && rating > 0) filter.rating = { $gte: rating };
  if (query.featured === 'true') filter.is_featured = true;

  const q = String(query.q || query.search || '').trim().slice(0, 100);
  if (q) {
    const tokens = q.toLowerCase().split(/[\s,]+/).filter(Boolean).slice(0, 6);
    // Every word must match name, brand, tag or category.
    filter.$and = tokens.map((t) => {
      const rx = new RegExp(escapeRegex(t), 'i');
      const ors = [{ name: rx }, { brand: rx }, { tags: rx }, { category_slug: rx }];
      const stem = t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : null;
      if (stem) ors.push({ name: new RegExp(escapeRegex(stem), 'i') }, { tags: new RegExp(escapeRegex(stem), 'i') });
      if (CATEGORY_WORDS[t]) ors.push({ category_slug: CATEGORY_WORDS[t] });
      return { $or: ors };
    });
  }

  if (query.availability === 'in_stock' || query.inStock === 'true') {
    const ids = await inStockProductIds();
    filter.product_id = { $in: ids };
  }
  return { filter, q };
}

function relevance(p, q) {
  const words = q.toLowerCase().split(/\s+/);
  const name = p.name.toLowerCase();
  let score = name.includes(q.toLowerCase()) ? 50 : 0;
  for (const w of words) {
    if (name.startsWith(w)) score += 15;
    if (name.includes(w)) score += 10;
    if (p.brand.toLowerCase() === w) score += 8;
    if ((p.tags || []).includes(w)) score += 4;
  }
  return score;
}

/** GET /api/products  (also used by /search and /category/:slug) */
async function listProducts(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(query.limit, 10) || 12));
  const sortKey = SORT_ALIASES[query.sort] || query.sort || 'relevance';
  const { filter, q } = await buildFilter(query);

  let products;
  let total;
  if (q && (sortKey === 'relevance' || !SORTS[sortKey])) {
    // Relevance order for a search: score in Node (the catalogue is small).
    const all = await Product.find(filter).select(CARD_FIELDS).lean();
    all.sort((a, b) => relevance(b, q) - relevance(a, q) || b.rating - a.rating);
    total = all.length;
    products = all.slice((page - 1) * limit, page * limit);
  } else {
    const sort = SORTS[sortKey] || { is_featured: -1, sold_count: -1, launch_year: -1, _id: 1 };
    [products, total] = await Promise.all([
      Product.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).select(CARD_FIELDS).lean(),
      Product.countDocuments(filter),
    ]);
  }

  // Facets for the filter sidebar (same filter without the brand and price parts)
  const facetFilter = { ...filter };
  delete facetFilter.brand;
  delete facetFilter.price;
  const [brandFacet, priceFacet] = await Promise.all([
    Product.aggregate([{ $match: facetFilter }, { $group: { _id: '$brand', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Product.aggregate([{ $match: facetFilter }, { $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' } } }]),
  ]);

  return {
    success: true,
    products: await attachAvailability(products),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    query: q,
    facets: {
      brands: brandFacet.map((b) => ({ brand: b._id, count: b.count })),
      price: priceFacet[0] ? { min: priceFacet[0].min, max: priceFacet[0].max } : null,
    },
  };
}

exports.getProducts = asyncHandler(async (req, res) => res.json(await listProducts(req.query)));

exports.searchProducts = asyncHandler(async (req, res) => {
  const q = String(req.query.q || req.query.search || req.query.query || '').trim();
  if (!q) return res.json({ success: true, products: [], total: 0, page: 1, pages: 1, query: '', facets: { brands: [], price: null } });
  return res.json(await listProducts({ ...req.query, q }));
});

exports.getProductsByCategory = asyncHandler(async (req, res) => {
  const slug = normalizeSlug(req.params.slug);
  const category = await Category.findOne({ slug, is_active: true }).lean();
  if (!category) throw new AppError(404, 'Category not found');
  const result = await listProducts({ ...req.query, category: slug });
  res.json({ ...result, category });
});

/** GET /api/products/:id  -> product, stock, category spec keys, related products */
exports.getProductById = asyncHandler(async (req, res) => {
  const id = String(req.params.id);
  if (!isValidProductId(id)) throw new AppError(404, 'Product not found');
  const product = await Product.findOne({ product_id: id, is_active: true }).populate('category_id', 'category_name slug spec_keys').lean({ flattenMaps: true });
  if (!product) throw new AppError(404, 'Product not found');

  product.reviews = (product.reviews || [])
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 30)
    .map(({ customer_id, ...r }) => r); // do not expose customer ids

  const related = await Product.find({
    is_active: true, category_slug: product.category_slug, product_id: { $ne: id },
  }).select(CARD_FIELDS).lean();
  related.sort((a, b) => Math.abs(a.price - product.price) - Math.abs(b.price - product.price));

  const [withStock] = await attachAvailability([product]);
  res.json({ success: true, product: withStock, related: await attachAvailability(related.slice(0, 8)) });
});

/** GET /api/products/home -> sections for the homepage */
exports.getHomeSections = asyncHandler(async (req, res) => {
  const [featured, newArrivals, bestSellers, deals] = await Promise.all([
    Product.find({ is_active: true, is_featured: true }).sort({ launch_year: -1 }).limit(8).select(CARD_FIELDS).lean(),
    Product.find({ is_active: true }).sort({ launch_year: -1, price: -1 }).limit(8).select(CARD_FIELDS).lean(),
    Product.find({ is_active: true, sold_count: { $gt: 0 } }).sort({ sold_count: -1 }).limit(8).select(CARD_FIELDS).lean(),
    Product.aggregate([
      { $match: { is_active: true, original_price: { $gt: 0 } } },
      { $addFields: { discount: { $divide: [{ $subtract: ['$original_price', '$price'] }, '$original_price'] } } },
      { $match: { discount: { $gt: 0.04 } } },
      { $sort: { discount: -1 } }, { $limit: 8 },
      { $project: { reviews: 0, attributes: 0, description: 0 } },
    ]),
  ]);

  // Trending = products that customers added to wishlists or carts in the
  // last 30 days (PostgreSQL), read back from MongoDB.
  let trendRows = [];
  try {
    const res = await pool.query(
      `SELECT product_id, COUNT(*)::int AS score FROM (
          SELECT product_id FROM wishlist_items WHERE added_at > NOW() - INTERVAL '30 days'
          UNION ALL
          SELECT product_id FROM cart_items WHERE added_at > NOW() - INTERVAL '30 days'
       ) t GROUP BY product_id ORDER BY score DESC LIMIT 8`
    );
    trendRows = res.rows;
  } catch (e) {
    // PostgreSQL unavailable; trending will be empty or use fallback
  }
  let trending = [];
  if (trendRows.length) {
    const docs = await Product.find({ product_id: { $in: trendRows.map((r) => r.product_id) }, is_active: true }).select(CARD_FIELDS).lean();
    const order = new Map(trendRows.map((r, i) => [r.product_id, i]));
    trending = docs.sort((a, b) => order.get(a.product_id) - order.get(b.product_id));
  }

  res.json({
    success: true,
    featured: await attachAvailability(featured),
    new_arrivals: await attachAvailability(newArrivals),
    best_sellers: await attachAvailability(bestSellers),
    trending: await attachAvailability(trending),
    deals: await attachAvailability(deals),
  });
});

exports.getFeaturedProducts = asyncHandler(async (req, res) => {
  const products = await Product.find({ is_active: true, is_featured: true }).limit(12).select(CARD_FIELDS).lean();
  res.json({ success: true, products: await attachAvailability(products) });
});

/**
 * GET /api/products/compare?ids=A,B,C
 * Rules: 2 to 4 distinct products, all from one category.
 */
exports.compareProducts = asyncHandler(async (req, res) => {
  const ids = [...new Set(String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length < 2) throw new AppError(400, 'Select at least 2 products to compare');
  if (ids.length > 4) throw new AppError(400, 'You can compare at most 4 products');
  if (!ids.every(isValidProductId)) throw new AppError(400, 'One or more product ids are not valid');

  const docs = await Product.find({ product_id: { $in: ids }, is_active: true })
    .select(`${CARD_FIELDS} attributes description`).lean({ flattenMaps: true });
  if (docs.length !== ids.length) {
    const found = new Set(docs.map((d) => d.product_id));
    throw new AppError(404, `Product not found: ${ids.filter((i) => !found.has(i)).join(', ')}`);
  }
  const categories = [...new Set(docs.map((d) => d.category_slug))];
  if (categories.length > 1) {
    throw new AppError(400, 'You can only compare products from the same category', 'CATEGORY_MISMATCH');
  }
  const category = await Category.findOne({ slug: categories[0] }).lean();
  const ordered = ids.map((id) => docs.find((d) => d.product_id === id));
  res.json({
    success: true,
    category: category ? { name: category.category_name, slug: category.slug, spec_keys: category.spec_keys || [] } : { slug: categories[0], spec_keys: [] },
    products: await attachAvailability(ordered),
  });
});

/** POST /api/products/:id/reviews  (one review per customer, a new post replaces it) */
exports.addReview = asyncHandler(async (req, res) => {
  const id = String(req.params.id);
  const rating = v.int(req.body.rating, 'Rating', { min: 1, max: 5 });
  const title = v.text(req.body.title, 'Title', { required: false, max: 120 });
  const comment = v.text(req.body.comment, 'Review', { required: false, max: 2000 });

  const product = await Product.findOne({ product_id: id, is_active: true });
  if (!product) throw new AppError(404, 'Product not found');

  const { rowCount } = await pool.query(
    `SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
      WHERE o.customer_id = $1 AND oi.product_id = $2 AND o.payment_status = 'paid' LIMIT 1`,
    [req.user.customer_id, id]
  );
  const review = {
    customer_id: req.user.customer_id,
    user_name: req.user.name || 'TECHNOVA customer',
    rating, title, comment,
    verified_purchase: rowCount > 0,
    date: new Date(),
  };
  const existing = product.reviews.find((r) => r.customer_id === req.user.customer_id);
  if (existing) Object.assign(existing, review);
  else product.reviews.push(review);
  product.recalculateRating();
  await product.save();
  res.status(existing ? 200 : 201).json({ success: true, rating: product.rating, review_count: product.review_count, message: existing ? 'Review updated' : 'Review added' });
});

exports.normalizeSlug = normalizeSlug;
exports.attachAvailability = attachAvailability;
