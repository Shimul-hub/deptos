import { createApp } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { startJobs, stopJobs, type JobDefinition } from './lib/jobs';
import { attachRealtime, closeRealtime } from './lib/realtime';
import { prepareStorage } from './lib/storage';
import {
  DIGEST_CRON,
  DIGEST_QUEUE,
  sendTomorrowDigest,
} from './modules/notifications/digest.service';
import { pruneRead } from './modules/notifications/notifications.service';
import { PUSH_QUEUE, pushNotifications } from './modules/notifications/push.service';
import { prisma } from './lib/prisma';

const app = createApp();

const server = app.listen(env.API_PORT, () => {
  logger.info(`API listening on http://localhost:${env.API_PORT}/api (${env.NODE_ENV})`);
});

attachRealtime(server);
void prepareStorage();

const jobs = [
  // Browser push for notifications just written.
  { name: PUSH_QUEUE, handler: pushNotifications, retries: 3 },
  // "Tomorrow's classes" at 11 PM.
  { name: DIGEST_QUEUE, handler: () => sendTomorrowDigest(), cron: DIGEST_CRON, retries: 2 },
  // Housekeeping: read notifications older than 90 days, at 3:30 AM.
  { name: 'notification-prune', handler: () => pruneRead(90), cron: '30 3 * * *' },
] as JobDefinition<object>[];
startJobs(jobs).catch((error: unknown) => {
  // The app works without them; only push and the 11 PM message wait.
  logger.error({ err: error }, 'Background jobs could not start');
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    logger.fatal(
      `Port ${env.API_PORT} is already in use. Stop the other process or change API_PORT.`,
    );
  } else {
    logger.fatal({ err: error }, 'API failed to start');
  }
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  // Stop accepting new requests, let running ones finish, then close the database.
  void closeRealtime();
  void stopJobs();
  server.close(async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
});
