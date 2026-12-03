/**
 * MongoDB collection: categories
 * The MongoDB _id is the category_id. Products refer to it in category_id.
 * slug is the readable key that URLs use (category_slug in the brief).
 */
const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema({
  category_name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, trim: true },
  icon: { type: String },
  image: { type: String },
  display_order: { type: Number, default: 0 },
  // Ordered list of attribute keys that the comparison table shows first
  spec_keys: [{ key: String, label: String }],
  is_active: { type: Boolean, default: true },
}, { timestamps: true });

categorySchema.set('toJSON', { transform: (doc, ret) => { delete ret.__v; return ret; } });

module.exports = mongoose.models.Category || mongoose.model('Category', categorySchema);
