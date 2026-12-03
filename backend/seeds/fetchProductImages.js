/**
 * Downloads freely licensed product photos from Wikipedia / Wikimedia Commons.
 *
 *   node seeds/fetchProductImages.js            (only products without a saved image)
 *   node seeds/fetchProductImages.js --refresh  (search again for every product)
 *
 * Output:
 *   frontend/images/products/<product_id>.<ext>  (600 px wide copy)
 *   seeds/catalogue/images.json                  (file, source page, licence note)
 *
 * The script accepts a Commons search result only if the file title contains
 * the model words of the product. A person must still review the images
 * (see seeds/catalogue/images_rejected.json for manual rejections).
 * Products without an accepted photo use the category illustration.
 */
const fs = require('fs');
const path = require('path');
const { loadCatalogue } = require('./catalogue');

const OUT_DIR = path.join(__dirname, '../../frontend/images/products');
const MANIFEST = path.join(__dirname, 'catalogue/images.json');
const REJECTED = path.join(__dirname, 'catalogue/images_rejected.json');
const UA = 'TECHNOVA-catalogue-image-fetcher/1.0 (academic DBMS project)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.ok) return res.json();
    if (res.status === 429) { await sleep(6000 * (attempt + 1)); continue; }
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  throw new Error(`Too many retries for ${url}`);
}

const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/** Words that identify the model: drops variants in brackets, sizes and filler words. */
function modelWords(p) {
  const filler = new Set(['wireless', 'with', 'lens', 'body', 'camera', 'mirrorless', 'full', 'frame', 'console', 'edition', 'gaming', 'headphones', 'earbuds', 'true', 'noise', 'cancelling', 'digital', 'and', 'the', 'for', 'mm', 'gb', 'tb', 'wi', 'fi', 'gps', 'bluetooth', 'monitor', 'keyboard', 'mouse', 'controller', 'headset', 'smartwatch', 'tws', 'action', 'portable', 'ssd', 'drive', 'hard', 'mechanical', 'speaker', 'system', 'pro']);
  const base = p.name.replace(/\(.*?\)/g, ' ').replace(/["”]/g, ' ');
  const brand = norm(p.brand);
  return base.split(/[\s/,-]+/).map(norm).filter((w) => w && w !== brand && !filler.has(w)).slice(0, 4);
}

// A file title with one of these words shows a different variant, unless the
// product name has the same word (for example "iPhone 15" must not get "iPhone 15 Pro").
const VARIANT_WORDS = ['pro', 'max', 'ultra', 'plus', 'fe', 'lite', 'mini', 'classic', 'neo', 'air', 'se'];
function hasOtherVariant(fileTitle, productName) {
  const t = fileTitle.toLowerCase().replace(/^file:/, '').replace(/\.[a-z0-9]+$/, '').split(/[^a-z0-9+]+/);
  const n = productName.toLowerCase().split(/[^a-z0-9+]+/);
  return VARIANT_WORDS.some((w) => t.includes(w) && !n.includes(w)) || (t.includes('+') && !n.some((x) => x.endsWith('+')));
}

function modelWordsMatch(fileTitle, articleTitle) {
  const t = norm(fileTitle);
  return articleTitle.split(/[\s()]+/).map(norm).filter((w) => w.length > 0 && !['generation', 'the', 'and'].includes(w)).every((w) => t.includes(w) || /^\d+(st|nd|rd|th)$/.test(w));
}

async function fromWikipediaArticle(title) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail|name&pithumbsize=600&titles=${encodeURIComponent(title)}`;
  const data = await getJson(url);
  const page = Object.values(data.query?.pages || {})[0];
  if (!page?.thumbnail?.source || !page.pageimage) return null;
  if (/logo|\.svg$/i.test(page.pageimage)) return null;
  // The lead image of an article about a product family can show another model
  if (hasOtherVariant(page.pageimage, title) || !modelWordsMatch(page.pageimage, title)) return null;
  return { thumb: page.thumbnail.source, file: `File:${page.pageimage}`, via: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}` };
}

async function fromCommonsSearch(p) {
  const words = modelWords(p);
  if (words.length === 0) return null;
  const q = `${p.brand} ${p.name.replace(/\(.*?\)/g, '')}`.replace(/["”]/g, '');
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url|mime&iiurlwidth=600`;
  const data = await getJson(url);
  const pages = Object.values(data.query?.pages || {}).sort((a, b) => a.index - b.index);
  for (const pg of pages) {
    const info = pg.imageinfo?.[0];
    if (!info || !/image\/(jpeg|png|webp)/.test(info.mime)) continue;
    const t = norm(pg.title);
    if (/logo|icon|screenshot|box|packag|diagram|chart/i.test(pg.title)) continue;
    if (!t.includes(norm(p.brand)) && !(p.brand === 'Apple' && /iphone|ipad|macbook|airpods|watch|magic/.test(t))) continue;
    if (!words.every((w) => t.includes(w))) continue;
    if (hasOtherVariant(pg.title, p.name)) continue;
    return { thumb: info.thumburl || info.url, file: pg.title, via: info.descriptionurl };
  }
  return null;
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) throw new Error('file too small');
  fs.writeFileSync(dest, buf);
  return buf.length;
}

async function main() {
  const refresh = process.argv.includes('--refresh');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
  const rejected = fs.existsSync(REJECTED) ? JSON.parse(fs.readFileSync(REJECTED, 'utf8')) : {};
  const products = loadCatalogue();
  let found = 0; let missing = 0;

  for (const p of products) {
    if (!refresh && manifest[p.product_id] && fs.existsSync(path.join(OUT_DIR, manifest[p.product_id].file))) { found++; continue; }
    try {
      let hit = null;
      if (p.wiki) hit = await fromWikipediaArticle(p.wiki);
      if (!hit) hit = await fromCommonsSearch(p);
      if (hit && rejected[p.product_id] && rejected[p.product_id].includes(hit.file)) hit = null;
      if (!hit) { missing++; delete manifest[p.product_id]; console.log(`  -  ${p.product_id} ${p.name}: no matching free image`); continue; }
      const ext = (hit.thumb.match(/\.(jpe?g|png|webp)(?:$|\?)/i)?.[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
      const file = `${p.product_id}.${ext}`;
      const bytes = await download(hit.thumb, path.join(OUT_DIR, file));
      manifest[p.product_id] = { file, source_file: hit.file, source_page: hit.via, licence: 'See source page on Wikimedia Commons (free licence)', bytes };
      found++;
      console.log(`  +  ${p.product_id} ${p.name} <- ${hit.file}`);
    } catch (err) {
      missing++;
      console.log(`  !  ${p.product_id} ${p.name}: ${err.message}`);
    }
    await sleep(1200);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  console.log(`\nImages: ${found} saved, ${missing} without a matching free image (category illustration used).`);
}

main().catch((err) => { console.error(err); process.exit(1); });
