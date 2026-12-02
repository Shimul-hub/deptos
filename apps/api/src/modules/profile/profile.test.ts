import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogPageSchema, profileSchema } from '@damp/shared';
import { createApp } from '../../app';
import { recordAudit } from '../../lib/audit';
import { prisma } from '../../lib/prisma';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';

const app = createApp();
let scenario: Scenario;

beforeAll(async () => {
  await resetDatabase();
  scenario = await createScenario();
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

async function agentFor(who: keyof Scenario['people']) {
  const agent = request.agent(app);
  const login = await agent
    .post('/api/auth/login')
    .send({ email: scenario.people[who].email, password: TEST_PASSWORD });
  expect(login.status).toBe(200);
  return agent;
}

describe('GET /api/profiles/me', () => {
  it('requires signing in', async () => {
    expect((await request(app).get('/api/profiles/me')).status).toBe(401);
  });

  it("shows a student's batch, semester and enrolled courses with teachers", async () => {
    const response = await (await agentFor('student')).get('/api/profiles/me');
    expect(response.status).toBe(200);
    const profile = profileSchema.parse(response.body);

    expect(profile.isSelf).toBe(true);
    expect(profile.teacher).toBeNull();
    expect(profile.student?.batch.id).toBe(scenario.batchOne.id);
    expect(profile.student?.currentSemester?.code).toBe('3-2');
    expect(profile.student?.isClassRepresentative).toBe(false);
    expect(profile.student?.courses).toHaveLength(1);
    expect(profile.student?.courses[0]).toMatchObject({
      offeringId: scenario.offeringX.id,
      code: scenario.courseX.code,
      credits: 3,
      isRetake: false,
    });
    expect(profile.student?.courses[0]?.teachers).toHaveLength(1);
  });

  it('leaves out a course the student withdrew from', async () => {
    const profile = profileSchema.parse(
      (await (await agentFor('withdrawn')).get('/api/profiles/me')).body,
    );
    expect(profile.student?.courses).toHaveLength(0);
  });

  it("shows a teacher's current courses with student counts", async () => {
    const profile = profileSchema.parse(
      (await (await agentFor('teacherA')).get('/api/profiles/me')).body,
    );
    expect(profile.student).toBeNull();
    expect(profile.teacher?.designation).toBe('Lecturer');
    expect(profile.teacher?.courses).toHaveLength(1);
    // student + cr are enrolled; the withdrawn student is not counted.
    expect(profile.teacher?.courses[0]).toMatchObject({
      offeringId: scenario.offeringX.id,
      semesterCode: '3-2',
      studentCount: 2,
    });
  });
});

describe('GET /api/profiles/:userId', () => {
  const profileUrl = (who: keyof Scenario['people']) =>
    `/api/profiles/${scenario.people[who].userId}`;

  it("does not let a student open another student's profile", async () => {
    const response = await (await agentFor('student')).get(profileUrl('cr'));
    expect(response.status).toBe(403);
  });

  it('lets a teacher see students of their own course only', async () => {
    const agent = await agentFor('teacherA');

    const own = await agent.get(profileUrl('student'));
    expect(own.status).toBe(200);
    expect(profileSchema.parse(own.body).student?.registrationNo).toBeTruthy();

    const unrelated = await agent.get(profileUrl('otherStudent'));
    expect(unrelated.status).toBe(403);
  });

  it("shows any signed-in person a teacher's professional details, but not the phone", async () => {
    await prisma.user.update({
      where: { id: scenario.people.teacherA.userId },
      data: { phone: '01711000000' },
    });
    const response = await (await agentFor('otherStudent')).get(profileUrl('teacherA'));
    expect(response.status).toBe(200);
    const profile = profileSchema.parse(response.body);
    expect(profile.teacher?.courses).toHaveLength(1);
    expect(profile.phone).toBeNull();
    expect(profile.isSelf).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain('01711000000');
  });

  it('never shows a student phone number to their teacher', async () => {
    await prisma.user.update({
      where: { id: scenario.people.student.userId },
      data: { phone: '01722000000' },
    });
    const response = await (await agentFor('teacherA')).get(profileUrl('student'));
    expect(JSON.stringify(response.body)).not.toContain('01722000000');
  });

  it('lets an administrator see everything', async () => {
    const response = await (await agentFor('admin')).get(profileUrl('student'));
    expect(response.status).toBe(200);
    expect(profileSchema.parse(response.body).phone).toBe('01722000000');
  });

  it('hides a staff administrator from non-administrators', async () => {
    expect((await (await agentFor('teacherA')).get(profileUrl('admin'))).status).toBe(403);
  });

  it('answers 404 for an unknown user and 400 for a malformed id', async () => {
    const agent = await agentFor('admin');
    expect((await agent.get('/api/profiles/00000000-0000-7000-8000-000000000000')).status).toBe(
      404,
    );
    expect((await agent.get('/api/profiles/abc')).status).toBe(400);
  });
});

describe('PATCH /api/profiles/me', () => {
  it('updates the phone number and records the change', async () => {
    const agent = await agentFor('cr');
    const response = await agent.patch('/api/profiles/me').send({ phone: '01733 000000' });
    expect(response.status).toBe(200);
    expect(profileSchema.parse(response.body).phone).toBe('01733 000000');

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'profile.phone_updated', entityId: scenario.people.cr.userId },
    });
    expect(audit.actorId).toBe(scenario.people.cr.userId);
    expect(audit.actorRole).toBe('STUDENT');
    expect(audit.before).toEqual({ phone: null });
    expect(audit.after).toEqual({ phone: '01733 000000' });
    expect(audit.requestId).toBeTruthy();
  });

  it('writes no audit entry when nothing changed', async () => {
    const agent = await agentFor('cr');
    const before = await prisma.auditLog.count({ where: { action: 'profile.phone_updated' } });
    await agent.patch('/api/profiles/me').send({ phone: '01733 000000' });
    expect(await prisma.auditLog.count({ where: { action: 'profile.phone_updated' } })).toBe(
      before,
    );
  });

  it('rejects an invalid phone number and ignores attempts to change other fields', async () => {
    const agent = await agentFor('student');
    expect((await agent.patch('/api/profiles/me').send({ phone: 'call me' })).status).toBe(400);

    const sneaky = await agent
      .patch('/api/profiles/me')
      .send({ phone: null, fullName: 'Hacked', roles: ['ADMIN'], email: 'x@test.example' });
    expect(sneaky.status).toBe(200);
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: scenario.people.student.userId },
      include: { roles: true },
    });
    expect(stored.fullName).not.toBe('Hacked');
    expect(stored.email).toBe(scenario.people.student.email);
    expect(stored.roles.map((r) => r.role)).toEqual(['STUDENT']);
  });
});

describe('GET /api/admin/audit-logs', () => {
  it('is closed to visitors, students and teachers', async () => {
    expect((await request(app).get('/api/admin/audit-logs')).status).toBe(401);
    for (const who of ['student', 'cr', 'teacherA'] as const) {
      const response = await (await agentFor(who)).get('/api/admin/audit-logs');
      expect(response.status, who).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('gives administrators the history newest first, in pages', async () => {
    for (let i = 1; i <= 5; i++) {
      await recordAudit(prisma, {
        action: 'test.event',
        entityType: 'Test',
        entityId: String(i),
        summary: `Event ${i}`,
        actorId: scenario.people.admin.userId,
        actorRole: 'ADMIN',
      });
    }
    const agent = await agentFor('admin');

    const first = await agent.get('/api/admin/audit-logs?limit=2');
    expect(first.status).toBe(200);
    const pageOne = auditLogPageSchema.parse(first.body);
    expect(pageOne.items.map((i) => i.summary)).toEqual(['Event 5', 'Event 4']);
    expect(pageOne.items[0]?.actor?.id).toBe(scenario.people.admin.userId);
    expect(pageOne.nextCursor).toBeTruthy();

    const second = await agent.get(`/api/admin/audit-logs?limit=2&cursor=${pageOne.nextCursor}`);
    const pageTwo = auditLogPageSchema.parse(second.body);
    expect(pageTwo.items.map((i) => i.summary)).toEqual(['Event 3', 'Event 2']);
  });

  it('rejects an out-of-range page size', async () => {
    const agent = await agentFor('admin');
    expect((await agent.get('/api/admin/audit-logs?limit=5000')).status).toBe(400);
    expect((await agent.get('/api/admin/audit-logs?cursor=nope')).status).toBe(400);
  });
});
