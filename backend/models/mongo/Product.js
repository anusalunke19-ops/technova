/**
 * MongoDB collection: products
 *
 * product_id is the business key (for example 'TECH-SP-001'). PostgreSQL
 * uses the same value in inventory, order_items, cart_items and
 * wishlist_items. There is no foreign key across the databases, so the
 * backend checks the value in MongoDB before it writes to PostgreSQL.
 *
 * attributes is a flexible map. Each category stores different keys
 * (a smartphone has "rear_camera", a laptop has "gpu").
 */
const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema({
  customer_id: { type: Number, required: true },   // customers.customer_id in PostgreSQL
  user_name: { type: String, required: true, trim: true, maxlength: 80 },
  rating: { type: Number, required: true, min: 1, max: 5 },
  title: { type: String, trim: true, maxlength: 120 },
  comment: { type: String, trim: true, maxlength: 2000 },
  verified_purchase: { type: Boolean, default: false },
  date: { type: Date, default: Date.now },
});

const productSchema = new mongoose.Schema({
  product_id: { type: String, required: true, trim: true, match: /^TECH-[A-Z]{2}-\d{3}$/ },
  name: { type: String, required: true, trim: true },
  brand: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 1 },          // INR, GST included
  original_price: { type: Number, min: 1 },                   // INR (MRP)
  description: { type: String, trim: true },
  images: [{ type: String }],
  image_credit: { type: String },
  category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
  category_slug: { type: String, required: true, index: true },
  attributes: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} },
  warranty: { type: String },
  launch_year: { type: Number, min: 2010, max: 2100 },
  rating: { type: Number, default: 0, min: 0, max: 5 },     // average of reviews[].rating
  review_count: { type: Number, default: 0, min: 0 },       // reviews.length
  reviews: [reviewSchema],
  sold_count: { type: Number, default: 0, min: 0 },         // units in paid orders
  tags: [{ type: String, lowercase: true, trim: true }],
  is_active: { type: Boolean, default: true },
  is_featured: { type: Boolean, default: false },
}, { timestamps: true });

// Unique business key. The partial filter lets old documents without a
// product_id stay in the collection without breaking the index.
productSchema.index({ product_id: 1 }, { unique: true, name: 'uq_product_id', partialFilterExpression: { product_id: { $type: 'string' } } });
productSchema.index(
  { name: 'text', brand: 'text', tags: 'text', category_slug: 'text', description: 'text' },
  { weights: { name: 10, brand: 8, tags: 5, category_slug: 4, description: 1 }, name: 'product_text_search' }
);
productSchema.index({ category_slug: 1, price: 1 });
productSchema.index({ brand: 1 });
productSchema.index({ rating: -1 });
productSchema.index({ sold_count: -1 });
productSchema.index({ is_active: 1, is_featured: 1 });

/** Recomputes rating and review_count from the embedded reviews. */
productSchema.methods.recalculateRating = function recalculateRating() {
  const count = this.reviews.length;
  const sum = this.reviews.reduce((s, r) => s + r.rating, 0);
  this.review_count = count;
  this.rating = count ? Math.round((sum / count) * 10) / 10 : 0;
};

productSchema.set('toJSON', {
  flattenMaps: true,
  transform: (doc, ret) => { delete ret.__v; return ret; },
});

module.exports = mongoose.models.Product || mongoose.model('Product', productSchema);
