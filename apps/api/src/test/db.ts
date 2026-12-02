import { prisma } from '../lib/prisma';

/**
 * Empties every application table. Refuses to run unless connected to a
 * database whose name ends in `_test`, so it can never wipe real data.
 */
export async function resetDatabase() {
  const [current] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (!current?.name.endsWith('_test')) {
    throw new Error(`resetDatabase refused: "${current?.name}" is not a test database.`);
  }

  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;

  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
