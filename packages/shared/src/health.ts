import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  api: z.object({
    status: z.literal('up'),
    version: z.string(),
    environment: z.string(),
    uptimeSeconds: z.number(),
    serverTime: z.string(),
    timeZone: z.string(),
  }),
  database: z.object({
    status: z.enum(['up', 'down']),
    version: z.string().nullable(),
    latencyMs: z.number().nullable(),
    appliedMigrations: z.number().nullable(),
  }),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
