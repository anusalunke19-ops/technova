/**
 * Builds the full product list from the category source files.
 * generateCatalogueExcel.js writes this list to products_catalogue.xlsx.
 */
const fs = require('fs');
const path = require('path');
const categories = require('../../config/categories');

const SOURCES = {
  smartphones: require('./smartphones'),
  laptops: require('./laptops'),
  tablets: require('./tablets'),
  'headphones-earbuds': require('./headphones'),
  smartwatches: require('./smartwatches'),
  cameras: require('./cameras'),
  'computer-accessories': require('./accessories'),
  gaming: require('./gaming'),
};

const CATEGORY_TAGS = {
  smartphones: ['smartphone', 'phone', 'mobile'],
  laptops: ['laptop', 'notebook'],
  tablets: ['tablet'],
  'headphones-earbuds': ['audio', 'headphones'],
  smartwatches: ['smartwatch', 'wearable', 'fitness'],
  cameras: ['camera', 'photography'],
  'computer-accessories': ['accessory', 'computer'],
  gaming: ['gaming'],
};

// Deterministic starting stock (same result on every run). A few products
// start at or below the threshold so that the low-stock trigger has data.
function initialStock(productId) {
  let h = 0;
  for (const ch of productId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const n = h % 100;
  if (n < 6) return 2 + (h % 3);      // about 6% low stock (2-4 units)
  return 8 + (h % 53);                // 8-60 units
}

function describe(p, slug) {
  const a = p.specs;
  switch (slug) {
    case 'smartphones':
      return `${p.name} runs on the ${a.processor} with ${a.ram} RAM and ${a.storage} storage. It has a ${a.display} (${a.refresh_rate}), a ${a.rear_camera} rear camera system, a ${a.front_camera} front camera and a ${a.battery} battery. Software: ${a.os}.`;
    case 'laptops':
      return `${p.name} has the ${a.processor}, ${a.ram}, ${a.storage} and ${a.gpu}. The display is a ${a.display} at ${a.refresh_rate}. Battery: ${a.battery}. Weight: ${a.weight}. Ships with ${a.os}.`;
    case 'tablets':
      return `${p.name} uses the ${a.processor} with ${a.ram} RAM and ${a.storage} storage. Display: ${a.display}. Battery: ${a.battery}. Connectivity: ${a.connectivity}. Software: ${a.os}.`;
    case 'headphones-earbuds':
      return `${p.name}: ${a.type.toLowerCase()} with ${a.connectivity}. Noise cancellation: ${a.noise_cancellation}. Battery: ${a.battery_life}.${a.water_resistance ? ` Water resistance: ${a.water_resistance}.` : ''}${a.driver ? ` Driver: ${a.driver}.` : ''}`;
    case 'smartwatches':
      return `${p.name} has a ${a.display} and a rated battery life of ${a.battery.toLowerCase()}. Sensors: ${a.sensors}. Health features: ${a.health_features}.${a.water_resistance ? ` Water resistance: ${a.water_resistance}.` : ''}`;
    case 'cameras':
      return `${p.name} is a ${a.camera_type.toLowerCase()} camera with a ${a.megapixels} ${a.sensor} sensor and ${a.lens_mount}. Video: ${a.video_resolution}. Autofocus: ${a.autofocus}.${a.stabilization ? ` Stabilization: ${a.stabilization}.` : ''}`;
    case 'computer-accessories':
      return `${p.name} (${a.accessory_type.toLowerCase()}). Connectivity: ${a.connectivity}. Works with ${a.compatibility}. ${a.key_specs}.`;
    case 'gaming':
      return `${p.name} (${a.product_type.toLowerCase()}) for ${a.platform}.${a.processor_gpu ? ` Hardware: ${a.processor_gpu}.` : ''}${a.storage ? ` Storage: ${a.storage}.` : ''}${a.key_features ? ` ${a.key_features}.` : ''}`;
    default:
      return p.name;
  }
}

function loadImageManifest() {
  const file = path.join(__dirname, 'images.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/** Returns the flat list of catalogue rows (one object for each product). */
function loadCatalogue() {
  const images = loadImageManifest();
  const rows = [];
  for (const cat of categories) {
    const list = SOURCES[cat.slug];
    const seen = new Set();
    for (const p of list) {
      if (seen.has(p.n)) throw new Error(`Duplicate number ${p.n} in ${cat.slug}`);
      seen.add(p.n);
      const productId = `TECH-${cat.prefix}-${String(p.n).padStart(3, '0')}`;
      const img = images[productId];
      const tags = [...new Set([
        ...CATEGORY_TAGS[cat.slug], p.brand.toLowerCase(),
        ...(p.specs.network_5g === 'Yes' ? ['5g'] : []),
        ...(/gaming/i.test(p.name) || /RTX/.test(p.specs.gpu || '') ? ['gaming'] : []),
        ...(/noise|anc/i.test(p.specs.noise_cancellation || '') && !/^no/i.test(p.specs.noise_cancellation || '') ? ['anc'] : []),
        ...(p.tags || []),
      ])];
      rows.push({
        product_id: productId,
        n: p.n,
        name: p.name,
        brand: p.brand,
        category: cat.category_name,
        category_slug: cat.slug,
        price: p.price,
        original_price: p.mrp || p.price,
        description: describe(p, cat.slug),
        image_url: img ? `/images/products/${img.file}` : '',
        image_credit: img ? img.source_page : '',
        attributes: p.specs,
        warranty: p.warranty || '',
        launch_year: p.year,
        tags,
        stock_quantity: initialStock(productId),
        threshold: 5,
        is_active: true,
        is_featured: Boolean(p.featured),
        wiki: p.wiki || '',
      });
    }
  }
  return rows;
}

module.exports = { loadCatalogue, initialStock };
