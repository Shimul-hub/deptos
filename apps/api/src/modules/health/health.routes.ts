import { Router } from 'express';
import { APP_TIME_ZONE, type HealthResponse } from '@damp/shared';
import packageJson from '../../../package.json' with { type: 'json' };
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';

export const healthRouter = Router();

async function checkDatabase(): Promise<HealthResponse['database']> {
  const startedAt = performance.now();
  try {
    const [versionRow] = await prisma.$queryRaw<{ version: string }[]>`
      SELECT current_setting('server_version') AS version`;
    const [migrationRow] = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    return {
      status: 'up',
      version: versionRow ? `PostgreSQL ${versionRow.version}` : null,
      latencyMs: Math.round(performance.now() - startedAt),
      appliedMigrations: migrationRow?.count ?? 0,
    };
  } catch {
    return { status: 'down', version: null, latencyMs: null, appliedMigrations: null };
  }
}

healthRouter.get('/', async (_req, res) => {
  const database = await checkDatabase();
  const body: HealthResponse = {
    status: database.status === 'up' ? 'ok' : 'degraded',
    api: {
      status: 'up',
      version: packageJson.version,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      serverTime: new Date().toISOString(),
      timeZone: APP_TIME_ZONE,
    },
    database,
  };
  // 503 lets monitoring tools see a database outage without parsing the body.
  res.status(database.status === 'up' ? 200 : 503).json(body);
});
