import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env, isProduction } from './config/env';
import { logger } from './lib/logger';
import { authenticate } from './middleware/authenticate';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { originCheck } from './middleware/origin-check';
import { academicsRouter } from './modules/academics/academics.routes';
import { coursesRouter } from './modules/courses/courses.routes';
import { courseImportRouter } from './modules/academics/course-import/course-import.routes';
import { adminUsersRouter } from './modules/admin/admin-users.routes';
import { importRouter } from './modules/admin/import/import.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { authRouter } from './modules/auth/auth.routes';
import { devRouter } from './modules/dev/dev.routes';
import { healthRouter } from './modules/health/health.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { profileRouter } from './modules/profile/profile.routes';
import { routineAdminRouter } from './modules/routine/routine.routes';
import { roomsRouter, scheduleRouter } from './modules/routine/schedule.routes';

interface AppOptions {
  /** Lets tests mount extra routes under /api, behind the same middleware. */
  extraRoutes?: (api: Router) => void;
}

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        req.id = id;
        return id;
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(originCheck);
  app.use(authenticate);

  const api = express.Router();
  api.use('/health', healthRouter);
  if (!isProduction) api.use('/dev', devRouter);
  api.use('/auth', authRouter);
  api.use('/admin/users', adminUsersRouter);
  api.use('/admin/imports', importRouter);
  api.use('/admin/course-imports', courseImportRouter);
  api.use('/admin', academicsRouter);
  api.use('/admin', routineAdminRouter);
  api.use('/admin/audit-logs', auditRouter);
  api.use('/profiles', profileRouter);
  api.use('/routine', scheduleRouter);
  api.use('/rooms', roomsRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/courses', coursesRouter);
  // Feature modules are mounted here in later steps.
  options.extraRoutes?.(api);

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
