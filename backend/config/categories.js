/**
 * The eight TECHNOVA categories and the specification keys of each one.
 * The importer writes these into the MongoDB "categories" collection.
 * The comparison page reads spec_keys from GET /api/categories.
 */
module.exports = [
  {
    category_name: 'Smartphones', slug: 'smartphones', prefix: 'SP', icon: 'phone', display_order: 1,
    description: 'Flagship, mid-range and foldable 5G smartphones',
    spec_keys: [
      { key: 'processor', label: 'Processor' }, { key: 'ram', label: 'RAM' },
      { key: 'storage', label: 'Storage' }, { key: 'display', label: 'Display' },
      { key: 'refresh_rate', label: 'Refresh rate' }, { key: 'battery', label: 'Battery' },
      { key: 'rear_camera', label: 'Rear camera' }, { key: 'front_camera', label: 'Front camera' },
      { key: 'os', label: 'Operating system' }, { key: 'network_5g', label: '5G support' },
    ],
  },
  {
    category_name: 'Laptops', slug: 'laptops', prefix: 'LP', icon: 'laptop', display_order: 2,
    description: 'Ultrabooks, creator machines and gaming laptops',
    spec_keys: [
      { key: 'processor', label: 'Processor' }, { key: 'ram', label: 'RAM' },
      { key: 'storage', label: 'Storage' }, { key: 'gpu', label: 'GPU' },
      { key: 'display', label: 'Display' }, { key: 'refresh_rate', label: 'Refresh rate' },
      { key: 'battery', label: 'Battery' }, { key: 'os', label: 'Operating system' },
      { key: 'weight', label: 'Weight' },
    ],
  },
  {
    category_name: 'Tablets', slug: 'tablets', prefix: 'TB', icon: 'tablet', display_order: 3,
    description: 'Tablets for work, study, drawing and streaming',
    spec_keys: [
      { key: 'processor', label: 'Processor' }, { key: 'display', label: 'Display' },
      { key: 'ram', label: 'RAM' }, { key: 'storage', label: 'Storage' },
      { key: 'battery', label: 'Battery' }, { key: 'connectivity', label: 'Connectivity' },
      { key: 'os', label: 'Operating system' },
    ],
  },
  {
    category_name: 'Headphones & Earbuds', slug: 'headphones-earbuds', prefix: 'HP', icon: 'headphones', display_order: 4,
    description: 'Noise-cancelling headphones, earbuds and studio monitors',
    spec_keys: [
      { key: 'type', label: 'Type' }, { key: 'connectivity', label: 'Connectivity' },
      { key: 'noise_cancellation', label: 'Noise cancellation' }, { key: 'battery_life', label: 'Battery life' },
      { key: 'microphone', label: 'Microphone' }, { key: 'water_resistance', label: 'Water resistance' },
      { key: 'driver', label: 'Driver' },
    ],
  },
  {
    category_name: 'Smartwatches', slug: 'smartwatches', prefix: 'SW', icon: 'watch', display_order: 5,
    description: 'Smartwatches, GPS sports watches and fitness bands',
    spec_keys: [
      { key: 'display', label: 'Display' }, { key: 'battery', label: 'Battery' },
      { key: 'sensors', label: 'Sensors' }, { key: 'health_features', label: 'Health features' },
      { key: 'connectivity', label: 'Connectivity' }, { key: 'water_resistance', label: 'Water resistance' },
      { key: 'compatibility', label: 'Compatibility' },
    ],
  },
  {
    category_name: 'Cameras', slug: 'cameras', prefix: 'CM', icon: 'camera', display_order: 6,
    description: 'Mirrorless, DSLR, compact and action cameras',
    spec_keys: [
      { key: 'camera_type', label: 'Camera type' }, { key: 'sensor', label: 'Sensor' },
      { key: 'megapixels', label: 'Megapixels' }, { key: 'lens_mount', label: 'Lens mount' },
      { key: 'video_resolution', label: 'Video resolution' }, { key: 'autofocus', label: 'Autofocus' },
      { key: 'stabilization', label: 'Stabilization' }, { key: 'connectivity', label: 'Connectivity' },
    ],
  },
  {
    category_name: 'Computer Accessories', slug: 'computer-accessories', prefix: 'CA', icon: 'keyboard', display_order: 7,
    description: 'Mice, keyboards, monitors, storage, webcams and networking',
    spec_keys: [
      { key: 'accessory_type', label: 'Accessory type' }, { key: 'connectivity', label: 'Connectivity' },
      { key: 'compatibility', label: 'Compatibility' }, { key: 'key_specs', label: 'Key specifications' },
    ],
  },
  {
    category_name: 'Gaming', slug: 'gaming', prefix: 'GM', icon: 'gamepad', display_order: 8,
    description: 'Consoles, handhelds, controllers, VR, gaming monitors and peripherals',
    spec_keys: [
      { key: 'product_type', label: 'Product type' }, { key: 'platform', label: 'Platform' },
      { key: 'processor_gpu', label: 'Processor / GPU' }, { key: 'storage', label: 'Storage' },
      { key: 'resolution', label: 'Resolution' }, { key: 'refresh_rate', label: 'Refresh rate' },
      { key: 'connectivity', label: 'Connectivity' }, { key: 'key_features', label: 'Key features' },
    ],
  },
];
