import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { requireEnv, rootDir } from './env.mjs';

const dataDir = path.join(rootDir, '.data', 'postgres');

function connectionConfig(database) {
  return {
    host: 'localhost',
    port: Number(requireEnv('DB_PORT')),
    user: requireEnv('DB_USER'),
    password: requireEnv('DB_PASSWORD'),
    database,
    connectionTimeoutMillis: 2000,
  };
}

/** True when a PostgreSQL server already answers on the configured port. */
async function isServerUp() {
  const client = new pg.Client(connectionConfig('postgres'));
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

async function ensureDatabase(name) {
  const client = new pg.Client(connectionConfig('postgres'));
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) {
      // Identifier cannot be parameterised; restrict it to a safe pattern.
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
        throw new Error(`Unsafe database name in DB_NAME: ${name}`);
      }
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`[db] Created database "${name}".`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Starts the project's embedded PostgreSQL server (or reuses one that is
 * already running on the port) and makes sure the application database exists.
 * Returns a `stop` function; it does nothing when the server was reused.
 */
export async function startPostgres() {
  const port = Number(requireEnv('DB_PORT'));
  const dbName = requireEnv('DB_NAME');

  if (await isServerUp()) {
    console.log(`[db] PostgreSQL already running on port ${port}; reusing it.`);
    await ensureDatabase(dbName);
    return { reused: true, stop: async () => {} };
  }

  mkdirSync(path.dirname(dataDir), { recursive: true });
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user: requireEnv('DB_USER'),
    password: requireEnv('DB_PASSWORD'),
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: (message) => {
      const text = String(message ?? '').trim();
      if (text) console.error(`[db] ${text}`);
    },
  });

  if (!existsSync(path.join(dataDir, 'PG_VERSION'))) {
    console.log('[db] First run: creating the local database cluster...');
    await server.initialise();
  }
  await server.start();
  await ensureDatabase(dbName);
  console.log(`[db] PostgreSQL ready on port ${port}.`);

  let stopped = false;
  return {
    reused: false,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await server.stop();
      console.log('[db] PostgreSQL stopped.');
    },
  };
}
