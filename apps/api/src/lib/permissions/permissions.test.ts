// Proves the permission rules of PRD sections 4 and 34 against real
// relationships in the database.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';
import { prisma } from '../prisma';
import { createActor, type Actor } from './actor';
import { can, requirePermission, uuidParam } from './authorize';
import { POLICY, type Permission } from './policy';

let scenario: Scenario;

beforeAll(async () => {
  await resetDatabase();
  scenario = await createScenario();
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

type Who = keyof Scenario['people'];
const WHO: Who[] = ['admin', 'teacherA', 'teacherB', 'student', 'cr', 'otherStudent', 'withdrawn'];

/**
 * Expected answer for every permission, checked against offering X and
 * batch 1. Columns follow WHO: admin, the course's teacher, an unrelated
 * teacher, an enrolled student, the batch's CR (also enrolled), a student of
 * another batch, and a batch-1 student who withdrew from the course.
 */
const Y = true;
const n = false;
const EXPECTED: Record<
  Permission,
  [boolean, boolean, boolean, boolean, boolean, boolean, boolean]
> = {
  //                           admin tchA tchB stud cr  other wdrn
  'user.manage': [Y, n, n, n, n, n, n],
  'role.assign': [Y, n, n, n, n, n, n],
  'batch.manage': [Y, n, n, n, n, n, n],
  'semester.manage': [Y, n, n, n, n, n, n],
  'course.manage': [Y, n, n, n, n, n, n],
  'enrollment.manage': [Y, n, n, n, n, n, n],
  'room.manage': [Y, n, n, n, n, n, n],
  'routine.manage': [Y, n, n, n, n, n, n],
  'settings.manage': [Y, n, n, n, n, n, n],
  'audit.view.all': [Y, n, n, n, n, n, n],
  'room.reserve.official': [Y, n, n, n, n, n, n],
  'notice.create.department': [Y, n, n, n, n, n, n],
  'routine.view.department': [Y, Y, Y, n, n, n, n],

  'room.availability.view': [Y, Y, Y, Y, Y, Y, Y],
  'search.use': [Y, Y, Y, Y, Y, Y, Y],
  'questionbank.view': [Y, Y, Y, Y, Y, Y, Y],
  'questionbank.upload': [Y, Y, Y, Y, Y, Y, Y],

  'offering.view': [Y, Y, n, Y, Y, n, n],
  'offering.roster.view': [Y, Y, n, n, Y, n, n],
  'material.view': [Y, Y, n, Y, Y, n, n],
  'material.upload': [Y, Y, n, n, Y, n, n],
  'material.delete': [Y, Y, n, n, n, n, n],
  'assignment.view': [Y, Y, n, Y, Y, n, n],
  'assignment.manage': [Y, Y, n, n, n, n, n],
  'assignment.submit': [n, n, n, Y, Y, n, n],
  'notice.create.course': [Y, Y, n, n, Y, n, n],
  'poll.create.course': [Y, Y, n, n, Y, n, n],
  'poll.vote.course': [n, n, n, Y, Y, n, n],
  'schedule.change': [Y, Y, n, n, Y, n, n],
  'attendance.manage': [Y, Y, n, n, n, n, n],
  'attendance.view.own': [n, n, n, Y, Y, n, n],
  'marks.manage': [Y, Y, n, n, n, n, n],
  'result.view.own': [n, n, n, Y, Y, n, n],
  'review.request': [n, n, n, Y, Y, n, n],
  'review.respond': [Y, Y, n, n, n, n, n],
  'audit.view.offering': [Y, Y, n, n, n, n, n],

  'batch.routine.view': [Y, Y, Y, Y, Y, n, Y],
  'room.reserve.class': [Y, n, n, n, Y, n, n],
  'notice.create.batch': [Y, n, n, n, Y, n, n],
  'routine.digest.send': [Y, n, n, n, Y, n, n],
  'poll.create.batch': [Y, n, n, n, Y, n, n],
  'poll.vote.batch': [n, n, n, Y, Y, n, Y],
  'questionbank.moderate': [Y, n, n, n, Y, n, n],
};

function check(actor: Actor, permission: Permission): Promise<boolean> {
  const scope =
    POLICY[permission].scope === 'offering'
      ? { offeringId: scenario.offeringX.id }
      : POLICY[permission].scope === 'batch'
        ? { batchId: scenario.batchOne.id }
        : undefined;
  return (can as (a: Actor, p: Permission, s?: unknown) => Promise<boolean>)(
    actor,
    permission,
    scope,
  );
}

describe('permission policy', () => {
  it('has an expectation for every permission', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(POLICY).sort());
  });

  it.each(Object.keys(POLICY) as Permission[])('%s', async (permission) => {
    const actual: Record<string, boolean> = {};
    const expected: Record<string, boolean> = {};
    for (const [index, who] of WHO.entries()) {
      // A fresh actor each time, so one check cannot be answered from another's cache.
      const p = scenario.people[who];
      const actor = createActor({
        userId: p.userId,
        sessionId: 's',
        roles: p.roles,
        studentProfileId: p.studentProfileId,
        teacherProfileId: p.teacherProfileId,
      });
      actual[who] = await check(actor, permission);
      expected[who] = EXPECTED[permission][index]!;
    }
    expect(actual).toEqual(expected);
  });
});

describe('rules stated in the requirements', () => {
  const offering = () => ({ offeringId: scenario.offeringX.id });
  const batch = () => ({ batchId: scenario.batchOne.id });

  it('a normal student cannot change attendance, marks, materials or the routine', async () => {
    const { actor } = scenario.people.student;
    expect(await can(actor, 'attendance.manage', offering())).toBe(false);
    expect(await can(actor, 'marks.manage', offering())).toBe(false);
    expect(await can(actor, 'material.delete', offering())).toBe(false);
    expect(await can(actor, 'material.upload', offering())).toBe(false);
    expect(await can(actor, 'schedule.change', offering())).toBe(false);
    expect(await can(actor, 'room.reserve.class', batch())).toBe(false);
    expect(await can(actor, 'routine.manage')).toBe(false);
  });

  it('a Class Representative runs operations but is never an academic authority', async () => {
    const { actor } = scenario.people.cr;
    // Can: operational work for their batch.
    expect(await can(actor, 'schedule.change', offering())).toBe(true);
    expect(await can(actor, 'room.reserve.class', batch())).toBe(true);
    expect(await can(actor, 'poll.create.batch', batch())).toBe(true);
    expect(await can(actor, 'material.upload', offering())).toBe(true);
    // Cannot: marks, attendance, results, system configuration, official reservations.
    expect(await can(actor, 'marks.manage', offering())).toBe(false);
    expect(await can(actor, 'attendance.manage', offering())).toBe(false);
    expect(await can(actor, 'review.respond', offering())).toBe(false);
    expect(await can(actor, 'settings.manage')).toBe(false);
    expect(await can(actor, 'room.reserve.official')).toBe(false);
    expect(await can(actor, 'user.manage')).toBe(false);
  });

  it("a Class Representative has no power over another batch's courses", async () => {
    const { actor } = scenario.people.cr;
    expect(await can(actor, 'schedule.change', { offeringId: scenario.offeringY.id })).toBe(false);
    expect(await can(actor, 'material.upload', { offeringId: scenario.offeringY.id })).toBe(false);
    expect(await can(actor, 'room.reserve.class', { batchId: scenario.batchTwo.id })).toBe(false);
    expect(await can(actor, 'offering.view', { offeringId: scenario.offeringY.id })).toBe(false);
  });

  it('a teacher cannot touch courses they do not teach', async () => {
    const { actor } = scenario.people.teacherA;
    expect(await can(actor, 'marks.manage', offering())).toBe(true);
    for (const permission of [
      'marks.manage',
      'attendance.manage',
      'material.upload',
      'assignment.manage',
      'offering.roster.view',
      'review.respond',
    ] as const) {
      expect(await can(actor, permission, { offeringId: scenario.offeringY.id }), permission).toBe(
        false,
      );
    }
  });

  it('a student cannot see a course they are not enrolled in', async () => {
    const { actor } = scenario.people.otherStudent;
    expect(await can(actor, 'material.view', offering())).toBe(false);
    expect(await can(actor, 'result.view.own', offering())).toBe(false);
    expect(await can(actor, 'material.view', { offeringId: scenario.offeringY.id })).toBe(true);
  });

  it('removing the Class Representative assignment removes the powers at once', async () => {
    const student = scenario.people.cr;
    await prisma.classRepresentative.updateMany({
      where: { studentId: student.studentProfileId! },
      data: { revokedAt: new Date(Date.now() + 1000) },
    });
    const fresh = createActor({
      userId: student.userId,
      sessionId: 's',
      roles: student.roles,
      studentProfileId: student.studentProfileId,
      teacherProfileId: null,
    });
    expect(await can(fresh, 'schedule.change', offering())).toBe(false);
    expect(await can(fresh, 'room.reserve.class', batch())).toBe(false);
    // Still an enrolled student.
    expect(await can(fresh, 'material.view', offering())).toBe(true);

    await prisma.classRepresentative.create({
      data: { studentId: student.studentProfileId!, batchId: scenario.batchOne.id },
    });
  });

  it('answers no for an offering or batch that does not exist', async () => {
    const missing = '00000000-0000-7000-8000-000000000000';
    expect(await can(scenario.people.teacherA.actor, 'marks.manage', { offeringId: missing })).toBe(
      false,
    );
    expect(await can(scenario.people.cr.actor, 'room.reserve.class', { batchId: missing })).toBe(
      false,
    );
  });

  it('refuses to check a scoped permission without its scope', async () => {
    const unsafe = can as unknown as (a: Actor, p: Permission) => Promise<boolean>;
    await expect(unsafe(scenario.people.admin.actor, 'marks.manage')).rejects.toThrow(/offeringId/);
  });
});

describe('requirePermission route guard', () => {
  const app = createApp({
    extraRoutes: (api) => {
      api.post(
        '/test/offerings/:offeringId/marks',
        requirePermission('marks.manage', (req) => ({ offeringId: uuidParam(req, 'offeringId') })),
        (_req, res) => res.json({ ok: true }),
      );
    },
  });

  async function agentFor(who: Who) {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: scenario.people[who].email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    return agent;
  }

  const url = () => `/api/test/offerings/${scenario.offeringX.id}/marks`;

  it('answers 401 when nobody is signed in', async () => {
    const response = await request(app).post(url());
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('lets the teacher of the course through', async () => {
    expect((await (await agentFor('teacherA')).post(url())).status).toBe(200);
  });

  it('answers 403 to a student, a Class Representative and an unrelated teacher', async () => {
    for (const who of ['student', 'cr', 'teacherB'] as const) {
      const response = await (await agentFor(who)).post(url());
      expect(response.status, who).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('answers 400 for a malformed id instead of querying with it', async () => {
    const response = await (
      await agentFor('admin')
    ).post('/api/test/offerings/1%27%20OR%201/marks');
    expect(response.status).toBe(400);
  });
});
