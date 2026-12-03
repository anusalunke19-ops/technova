/**
 * Creates or upgrades the PostgreSQL schema (tables, constraints, indexes,
 * triggers, view). It never deletes rows and it inserts no sample data.
 *
 *   npm run db:init
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { connectPostgres, applySchema, closePostgres } = require('../config/postgresql');

(async () => {
  try {
    await connectPostgres();
    await applySchema();
  } catch (err) {
    console.error(`PostgreSQL setup failed:`, err);
    process.exitCode = 1;
  } finally {
    await closePostgres().catch(() => {});
  }
})();
