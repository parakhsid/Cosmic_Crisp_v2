import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

const globalForPg = globalThis as typeof globalThis & {
  _postgresPool?: pg.Pool;
};

function createPostgresPool(): pg.Pool {
  const newPool = new Pool({
    host: process.env.SQL_HOST,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  newPool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err.message);
  });

  return newPool;
}

export const pool = globalForPg._postgresPool ?? createPostgresPool();
if (!globalForPg._postgresPool) {
  globalForPg._postgresPool = pool;
}

export const db = drizzle(pool, { schema });
