/**
 * Category API (MongoDB "categories"). Product counts come from an
 * aggregation on the "products" collection.
 */
const Category = require('../models/mongo/Category');
const Product = require('../models/mongo/Product');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { normalizeSlug } = require('./productController');

exports.getCategories = asyncHandler(async (req, res) => {
  const [categories, counts] = await Promise.all([
    Category.find({ is_active: true }).sort({ display_order: 1, category_name: 1 }).lean(),
    Product.aggregate([{ $match: { is_active: true } }, { $group: { _id: '$category_slug', count: { $sum: 1 } } }]),
  ]);
  const countMap = new Map(counts.map((c) => [c._id, c.count]));
  res.json({ success: true, categories: categories.map((c) => ({ ...c, product_count: countMap.get(c.slug) || 0 })) });
});

exports.getCategoryBySlug = asyncHandler(async (req, res) => {
  const category = await Category.findOne({ slug: normalizeSlug(req.params.slug), is_active: true }).lean();
  if (!category) throw new AppError(404, 'Category not found');
  res.json({ success: true, category });
});
