/**
 * PostgreSQL connection (transactional data: customers, orders, payments,
 * inventory, cart, wishlist, alerts).
 *
 * There is no in-memory substitute. If PostgreSQL is not available, the
 * functions in this file throw an error and the API returns HTTP 503.
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const SCHEMA_PATH = path.join(__dirname, '../models/pg/schema.sql');

function buildPoolConfig() {
  const common = {
    max: parseInt(process.env.PG_POOL_MAX, 10) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: parseInt(process.env.PG_CONNECT_TIMEOUT_MS, 10) || 5000,
  };
  if (process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL, ...common };
  }
  return {
    host: process.env.PG_HOST || 'localhost',
    port: parseInt(process.env.PG_PORT, 10) || 5432,
    database: process.env.PG_DATABASE || 'technova',
    user: process.env.PG_USER || 'postgres',
    password: process.env.PG_PASSWORD,
    ...common,
  };
}

const pool = new Pool(buildPoolConfig());

// An idle client can fail (for example when the server restarts).
// Log the error. The pool removes that client and opens a new one later.
pool.on('error', (err) => {
  console.error('PostgreSQL idle client error:', err.message);
});

let connected = false;

async function connectPostgres() {
  try {
    const client = await pool.connect();
    try {
      const { rows } = await client.query('SELECT current_database() AS db, version() AS version');
      connected = true;
      console.log(`PostgreSQL connected: database "${rows[0].db}" (${rows[0].version.split(',')[0]})`);
    } finally {
      client.release();
    }
  } catch (err) {
    // If the database does not exist yet (code 3D000), connect to the default 'postgres' database and create it
    if (err.code === '3D000') {
      const targetDb = process.env.PG_DATABASE || 'technova';
      const { Client } = require('pg');
      const adminClient = new Client({
        host: process.env.PG_HOST || 'localhost',
        port: parseInt(process.env.PG_PORT, 10) || 5432,
        database: 'postgres',
        user: process.env.PG_USER || 'postgres',
        password: process.env.PG_PASSWORD,
      });
      try {
        await adminClient.connect();
        await adminClient.query(`CREATE DATABASE "${targetDb}"`);
        console.log(`Created PostgreSQL database "${targetDb}" automatically.`);
      } catch (createErr) {
        // If it already exists or creation failed, let the original error show
        console.warn(`Could not auto-create database "${targetDb}":`, createErr.message);
      } finally {
        await adminClient.end().catch(() => {});
      }

      // Retry connecting with pool
      const client = await pool.connect();
      try {
        const { rows } = await client.query('SELECT current_database() AS db, version() AS version');
        connected = true;
        console.log(`PostgreSQL connected: database "${rows[0].db}" (${rows[0].version.split(',')[0]})`);
      } finally {
        client.release();
      }
      return;
    }
    throw err;
  }
}

/** Applies models/pg/schema.sql. The script is idempotent. */
async function applySchema() {
  const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
  console.log('PostgreSQL schema applied (tables, constraints, indexes, triggers).');
}

/**
 * Runs fn(client) inside BEGIN ... COMMIT.
 * If fn throws, the function rolls back and throws the error again.
 */
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) {
      console.error('Rollback failed:', rollbackErr.message);
    }
    throw err;
  } finally {
    client.release();
  }
}

async function closePostgres() {
  await pool.end();
  connected = false;
}

module.exports = {
  pool,
  connectPostgres,
  applySchema,
  withTransaction,
  closePostgres,
  isPostgresConnected: () => connected,
};
