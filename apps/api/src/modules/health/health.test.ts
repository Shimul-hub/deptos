import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, healthResponseSchema } from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';

const app = createApp();

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/health', () => {
  it('reports the API and the database as up', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    const body = healthResponseSchema.parse(response.body);
    expect(body.status).toBe('ok');
    expect(body.database.status).toBe('up');
    expect(body.database.version).toMatch(/^PostgreSQL \d+/);
    expect(body.database.appliedMigrations).toBeGreaterThan(0);
    expect(response.headers['x-request-id']).toBeTruthy();
  });
});

describe('error handling', () => {
  it('returns the standard error shape for an unknown route', async () => {
    const response = await request(app).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    const body = apiErrorSchema.parse(response.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBeTruthy();
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{ not json');

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('VALIDATION_FAILED');
  });

  it('does not expose the server technology', async () => {
    const response = await request(app).get('/api/health');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
