// Starts only the local PostgreSQL server and keeps it running.
// Useful for running migrations or Prisma Studio without the whole app.
import { ensureEnv } from './lib/env.mjs';
import { startPostgres } from './lib/postgres.mjs';

ensureEnv();
const db = await startPostgres();

if (db.reused) {
  process.exit(0);
}

console.log('[db] Press Ctrl+C to stop.');
const shutdown = async () => {
  await db.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => {}, 1 << 30);
