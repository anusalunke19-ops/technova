/**
 * One-time migration. An older TECHNOVA version wrote new registrations to
 * backend/data/registered_customers.json when PostgreSQL was not running.
 * This script copies those accounts into the PostgreSQL customers table.
 * Existing emails are skipped. The password hashes are copied unchanged.
 *
 *   npm run migrate:json-customers
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const { pool, applySchema, closePostgres } = require('../config/postgresql');

const FILE = path.join(__dirname, '../data/registered_customers.json');

(async () => {
  try {
    if (!fs.existsSync(FILE)) { console.log('No JSON customer file. Nothing to migrate.'); return; }
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    await applySchema();
    let added = 0; let skipped = 0;
    for (const c of list) {
      if (!c || !c.email || !c.password_hash || !/^\$2[aby]\$/.test(c.password_hash)) { skipped++; continue; }
      const r = await pool.query(
        `INSERT INTO customers (name, email, password_hash, phone) VALUES ($1, LOWER($2), $3, $4)
         ON CONFLICT DO NOTHING RETURNING customer_id`,
        [String(c.name || 'Customer').slice(0, 80), c.email.trim(), c.password_hash, c.phone || null]
      );
      if (r.rowCount) added++; else skipped++;
    }
    console.log(`Migrated ${added} customer(s). Skipped ${skipped} (already present or not valid).`);
    console.log(`You can now delete ${FILE}.`);
  } catch (err) {
    console.error(`Migration failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await closePostgres();
  }
})();
