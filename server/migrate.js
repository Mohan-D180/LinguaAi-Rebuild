import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const { Pool } = pg;
const migrationId = '001_initial';
const migrationSql = await readFile(new URL('./migrations/001_initial.sql', import.meta.url), 'utf8');
const migrationUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!migrationUrl) {
  throw new Error('Set DATABASE_URL or DATABASE_URL_UNPOOLED before running database migrations.');
}

const pool = new Pool({ connectionString: migrationUrl, max: 1, connectionTimeoutMillis: 5000 });
let client;
let transactionStarted = false;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  transactionStarted = true;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', ['linguaai-schema-migrations']);
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(120) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const existing = await client.query('SELECT id FROM schema_migrations WHERE id = $1', [migrationId]);
  if (existing.rowCount === 0) {
    await client.query(migrationSql);
    await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migrationId]);
    console.log(`Applied database migration ${migrationId}.`);
  } else {
    console.log('Database schema is up to date.');
  }
  await client.query('COMMIT');
  transactionStarted = false;
} catch (error) {
  if (transactionStarted) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Failed to roll back database migration:', rollbackError);
    }
  }
  throw error;
} finally {
  client?.release();
  await pool.end();
}
