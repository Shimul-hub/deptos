import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

/**
 * Tests never run against the development database. They use a sibling
 * database on the same server whose name ends in `_test`.
 */
export function getTestDatabaseUrl(): { url: string; adminUrl: string; name: string } {
  const here = path.dirname(fileURLToPath(import.meta.url));
  dotenv.config({ path: path.resolve(here, '../../../../.env'), quiet: true });

  const base = process.env.DATABASE_URL_BASE ?? process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is not set; run "npm run dev" once to create .env.');

  const url = new URL(base);
  const devName = url.pathname.replace(/^\//, '').replace(/_test$/, '');
  const name = `${devName}_test`;
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe test database name: ${name}`);

  url.pathname = `/${name}`;
  const admin = new URL(url);
  admin.pathname = '/postgres';
  admin.search = '';
  return { url: url.toString(), adminUrl: admin.toString(), name };
}
