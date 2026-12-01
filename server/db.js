import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const { Pool } = pg;

export const pool = process.env.DATABASE_URL
  ? new Pool({
    connectionString: process.env.DATABASE_URL,
    max: process.env.VERCEL === '1' ? 5 : 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  })
  : null;

if (pool && process.env.VERCEL === '1') {
  attachDatabasePool(pool);
}

let schemaReady;

pool?.on('error', error => {
  console.error('Unexpected PostgreSQL pool error:', error);
});

export function getPool() {
  if (!pool) {
    const error = new Error('PostgreSQL is not configured. Set DATABASE_URL and run npm run migrate.');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  return pool;
}

export async function ensureSchemaReady() {
  const database = getPool();
  if (!schemaReady) {
    schemaReady = database.query("SELECT id FROM schema_migrations WHERE id = '001_initial'")
      .then(result => {
        if (result.rowCount === 0) {
          const error = new Error('Database migrations are pending. Run npm run migrate.');
          error.code = 'DATABASE_SCHEMA_NOT_READY';
          throw error;
        }
      })
      .catch(error => {
        schemaReady = null;
        throw error;
      });
  }
  await schemaReady;
}

export async function withTransaction(callback) {
  const client = await getPool().connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await callback(client);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back PostgreSQL transaction:', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
