import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { getTestDatabaseUrl } from './test-database-url';

/** Runs once before all tests: recreates the test database and migrates it. */
export default async function globalSetup() {
  const { url, adminUrl, name } = getTestDatabaseUrl();

  const client = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
  } catch {
    throw new Error(
      'Cannot reach PostgreSQL. Start it first with "npm run dev" or "npm run db:start".',
    );
  }
  try {
    // A fresh test database every run, so migrations always apply to empty tables.
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }

  const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  execSync('npx prisma migrate deploy', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
