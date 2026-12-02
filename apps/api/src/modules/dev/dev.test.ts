import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { databaseSummarySchema } from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { seedDatabase } from '../../seed/seed';
import { resetDatabase } from '../../test/db';

beforeAll(async () => {
  await resetDatabase();
  await seedDatabase(prisma);
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/dev/database-summary', () => {
  it('returns counts and semesters without any personal data', async () => {
    const response = await request(createApp()).get('/api/dev/database-summary');

    expect(response.status).toBe(200);
    const body = databaseSummarySchema.parse(response.body);
    expect(body.counts.find((c) => c.label === 'Students')?.count).toBe(97);
    expect(body.semesters.filter((s) => s.status === 'ACTIVE')).toHaveLength(3);
    expect(JSON.stringify(response.body)).not.toMatch(/@|sust\.example/);
  });
});
