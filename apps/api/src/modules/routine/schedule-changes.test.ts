import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  classSessionSchema,
  myRoutineSchema,
  roomAvailabilitySchema,
  scheduleChangesOverviewSchema,
  scheduleCheckSchema,
  sessionDetailSchema,
  weekStart,
} from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { localToday } from '../../lib/time';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';
import { fillPastSessions, syncEntrySessions } from './routine.service';

const app = createApp();
let scenario: Scenario;
let room603: string;
let room504: string;
/** Next week's Sunday, Monday, Tuesday, Wednesday, Friday. */
let sunday: string;
let monday: string;
let tuesday: string;
let wednesday: string;
let friday: string;

beforeEach(async () => {
  await resetDatabase();
  scenario = await createScenario();
  await prisma.systemSetting.createMany({
    data: [
      { key: 'department.home', value: 'CSE' },
      { key: 'routine.workingDays', value: ['SUN', 'MON', 'TUE', 'WED', 'THU'] },
      {
        key: 'routine.periods',
        value: [
          { start: '09:00', end: '09:45' },
          { start: '09:45', end: '10:30' },
          { start: '10:30', end: '11:15' },
          { start: '11:15', end: '12:00' },
          { start: '13:45', end: '14:30' },
          { start: '14:30', end: '15:15' },
          { start: '15:15', end: '16:00' },
        ],
      },
    ],
  });
  const today = localToday();
  await prisma.semester.updateMany({
    data: {
      startDate: new Date(`${addDays(today, -30)}T00:00:00Z`),
      endDate: new Date(`${addDays(today, 60)}T00:00:00Z`),
    },
  });
  sunday = addDays(weekStart(today), 7);
  monday = addDays(sunday, 1);
  tuesday = addDays(sunday, 2);
  wednesday = addDays(sunday, 3);
  friday = addDays(sunday, 5);
  room603 = (await prisma.room.create({ data: { code: '603' } })).id;
  room504 = (await prisma.room.create({ data: { code: '504' } })).id;
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

async function agentFor(who: keyof Scenario['people']) {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ email: scenario.people[who].email, password: TEST_PASSWORD });
  return agent;
}

async function addClass(overrides: Record<string, unknown> = {}) {
  const admin = await agentFor('admin');
  const response = await admin.post('/api/admin/routine/entries').send({
    offeringId: scenario.offeringX.id,
    dayOfWeek: 0,
    start: '09:00',
    end: '10:30',
    section: '',
    roomId: room603,
    location: null,
    allowsBatchOverlap: false,
    ...overrides,
  });
  expect(response.status).toBe(201);
  return response.body as { id: string };
}

/** The dated class of a weekly class on a day. */
async function sessionOn(entryId: string, date: string) {
  return prisma.classSession.findFirstOrThrow({
    where: { routineEntryId: entryId, date: new Date(`${date}T00:00:00Z`) },
  });
}

const to = (overrides: Record<string, unknown> = {}) => ({
  date: monday,
  start: '13:45',
  end: '15:15',
  roomId: room504,
  reason: 'The teacher has a meeting on Sunday morning.',
  ...overrides,
});

describe('moving a class (PRD section 8)', () => {
  it('lets the CR move a class of their batch; the routine changes everywhere and the original is kept', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const cr = await agentFor('cr');

    const moved = await cr.post(`/api/routine/sessions/${session.id}/move`).send(to());
    expect(moved.status).toBe(200);
    expect(classSessionSchema.parse(moved.body)).toMatchObject({
      date: monday,
      start: '13:45',
      end: '15:15',
      room: { code: '504' },
      isModified: true,
      original: { date: sunday, start: '09:00', end: '10:30', room: { code: '603' } },
      lastChange: { kind: 'MOVED', reason: 'The teacher has a meeting on Sunday morning.' },
      canChange: true,
    });

    // The students see it on Monday, with where it was.
    const student = await agentFor('student');
    const mine = myRoutineSchema.parse(
      (await student.get(`/api/routine/me?from=${sunday}&to=${monday}`)).body,
    );
    expect(mine.sessions.map((s) => [s.date, s.start, s.room?.code, s.canChange])).toEqual([
      [monday, '13:45', '504', false],
    ]);
    expect(mine.sessions[0]!.original?.room?.code).toBe('603');

    // Room 603 is free on Sunday morning now; 504 is taken on Monday afternoon.
    const sundayRooms = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${sunday}&at=09:30`)).body,
    );
    expect(sundayRooms.rooms.find((r) => r.room.id === room603)!.atTime!.free).toBe(true);
    const mondayRooms = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${monday}&at=14:00`)).body,
    );
    expect(mondayRooms.rooms.find((r) => r.room.id === room504)!.atTime!.sessionId).toBe(
      session.id,
    );

    // History and the activity log.
    const detail = sessionDetailSchema.parse(
      (await student.get(`/api/routine/sessions/${session.id}`)).body,
    );
    expect(detail.history).toHaveLength(1);
    expect(detail.history[0]).toMatchObject({
      kind: 'MOVED',
      from: { date: sunday, start: '09:00', room: { code: '603' } },
      to: { date: monday, start: '13:45', room: { code: '504' } },
      changedBy: { id: scenario.people.cr.userId },
    });
    const audit = await prisma.auditLog.findMany({ where: { action: 'schedule.class_moved' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.summary).toMatch(
      /^Moved CSE \d+ from .* 9:00 AM–10:30 AM, Room 603 to .* 1:45 PM–3:15 PM, Room 504\.$/,
    );
    expect(audit[0]!.reason).toBe('The teacher has a meeting on Sunday morning.');
  });

  it('is kept when the routine is regenerated, and the original day is not filled again', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const admin = await agentFor('admin');
    await admin.post(`/api/routine/sessions/${session.id}/move`).send(to());
    await syncEntrySessions(prisma, entry.id);
    const onSunday = await prisma.classSession.count({
      where: { routineEntryId: entry.id, date: new Date(`${sunday}T00:00:00Z`) },
    });
    expect(onSunday).toBe(0);
    expect(
      (await prisma.classSession.findUniqueOrThrow({ where: { id: session.id } })).date
        .toISOString()
        .slice(0, 10),
    ).toBe(monday);
  });

  it('forgets the original when the class is moved back to it', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const teacher = await agentFor('teacherA');
    expect((await teacher.post(`/api/routine/sessions/${session.id}/move`).send(to())).status).toBe(
      200,
    );
    const back = await teacher
      .post(`/api/routine/sessions/${session.id}/move`)
      .send(to({ date: sunday, start: '09:00', end: '10:30', roomId: room603 }));
    expect(back.status).toBe(200);
    expect(classSessionSchema.parse(back.body).original).toBeNull();
    expect(await prisma.scheduleChange.count({ where: { sessionId: session.id } })).toBe(2);
  });
});

describe('checking a move', () => {
  it('reports the room, the teacher and the students, without changing anything', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    // Batch two's class in 504 on Monday afternoon.
    await addClass({
      offeringId: scenario.offeringY.id,
      dayOfWeek: 1,
      start: '13:45',
      end: '15:15',
      roomId: room504,
    });
    // Another class of batch one on Tuesday morning, in 504.
    const otherCourse = await prisma.course.create({
      data: {
        departmentId: (await prisma.department.findFirstOrThrow()).id,
        code: 'CSE 0613 9991',
        title: 'Other',
        credits: 3,
      },
    });
    const otherOffering = await prisma.courseOffering.create({
      data: {
        courseId: otherCourse.id,
        semesterId: scenario.offeringX.semesterId,
        credits: 3,
        teachers: { create: [{ teacherId: scenario.people.teacherB.teacherProfileId! }] },
      },
    });
    await addClass({
      offeringId: otherOffering.id,
      dayOfWeek: 2,
      start: '09:00',
      end: '10:30',
      roomId: room504,
    });
    // The teacher of X also teaches batch two on Wednesday morning.
    await prisma.offeringTeacher.create({
      data: {
        offeringId: scenario.offeringY.id,
        teacherId: scenario.people.teacherA.teacherProfileId!,
        isPrimary: false,
      },
    });
    await addClass({
      offeringId: scenario.offeringY.id,
      dayOfWeek: 3,
      start: '09:00',
      end: '10:30',
      roomId: room504,
    });

    const cr = await agentFor('cr');
    const check = async (body: Record<string, unknown>) =>
      scheduleCheckSchema.parse(
        (await cr.post(`/api/routine/sessions/${session.id}/check`).send(to(body))).body,
      );

    const room = await check({});
    expect(room.ok).toBe(false);
    expect(room.clashes[0]).toMatchObject({ kind: 'ROOM' });
    expect(room.clashes[0]!.message).toMatch(
      /^Room 504 is already occupied from 1:45 PM–3:15 PM by /,
    );

    const batch = await check({ date: tuesday, start: '09:00', end: '10:30', roomId: room603 });
    expect(batch.clashes.map((c) => c.kind)).toEqual(['BATCH']);
    expect(batch.clashes[0]!.message).toMatch(
      /^The students have CSE 0613 9991, .* in Room 504\.$/,
    );

    const teacher = await check({ date: wednesday, start: '09:00', end: '10:30', roomId: room603 });
    expect(teacher.clashes.map((c) => c.kind)).toEqual(['TEACHER']);

    const free = await check({ date: wednesday, start: '13:45', end: '15:15', roomId: room603 });
    expect(free).toEqual({ ok: true, clashes: [] });
    // Nothing moved.
    expect(
      (await prisma.classSession.findUniqueOrThrow({ where: { id: session.id } })).isModified,
    ).toBe(false);

    // And the move itself refuses what the check reported.
    const refused = await cr.post(`/api/routine/sessions/${session.id}/move`).send(to());
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SCHEDULE_CONFLICT');
  });

  it('refuses a room someone has reserved: reservations outrank class changes', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const admin = await agentFor('admin');
    await admin.post('/api/rooms/reservations').send({
      roomId: room504,
      date: monday,
      start: '13:00',
      end: '16:00',
      purpose: 'EXAM',
      title: 'Midterm examination',
    });
    const response = await admin.post(`/api/routine/sessions/${session.id}/move`).send(to());
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(
      /Room 504 is reserved from 1:00 PM–4:00 PM for Midterm examination/,
    );
  });
});

describe('who and when', () => {
  it('is for the course teachers, the batch CR and administrators', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    for (const who of ['student', 'teacherB', 'otherStudent'] as const) {
      const agent = await agentFor(who);
      expect((await agent.post(`/api/routine/sessions/${session.id}/move`).send(to())).status).toBe(
        403,
      );
      expect(
        (await agent.post(`/api/routine/sessions/${session.id}/cancel`).send({ reason: 'No.' }))
          .status,
      ).toBe(403);
    }
  });

  it('keeps CRs and teachers to working days and class hours; administrators may go outside them', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const cr = await agentFor('cr');
    expect(
      (await cr.post(`/api/routine/sessions/${session.id}/move`).send(to({ date: friday }))).body
        .error.message,
    ).toBe('Choose a working day.');
    expect(
      (
        await cr
          .post(`/api/routine/sessions/${session.id}/move`)
          .send(to({ start: '17:00', end: '18:00' }))
      ).body.error.message,
    ).toMatch(/within class hours/);
    expect(
      (
        await cr
          .post(`/api/routine/sessions/${session.id}/move`)
          .send(to({ date: addDays(sunday, 90) }))
      ).body.error.message,
    ).toMatch(/within the semester/);
    const admin = await agentFor('admin');
    const evening = await admin
      .post(`/api/routine/sessions/${session.id}/move`)
      .send(to({ date: friday, start: '17:00', end: '18:30' }));
    expect(evening.status).toBe(200);
  });

  it('cannot change a class that has already started', async () => {
    const entry = await addClass();
    await fillPastSessions(prisma, scenario.offeringX.semesterId);
    const past = await prisma.classSession.findFirstOrThrow({
      where: { routineEntryId: entry.id, startsAt: { lt: new Date() } },
    });
    const admin = await agentFor('admin');
    const response = await admin
      .post(`/api/routine/sessions/${past.id}/cancel`)
      .send({ reason: 'Too late' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('SESSION_STARTED');
  });
});

describe('cancelling and restoring', () => {
  it('cancels with a reason the students see, frees the room, and can be undone', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const teacher = await agentFor('teacherA');
    expect((await teacher.post(`/api/routine/sessions/${session.id}/cancel`).send({})).status).toBe(
      400,
    );

    const cancelled = await teacher
      .post(`/api/routine/sessions/${session.id}/cancel`)
      .send({ reason: 'I am at a conference.' });
    expect(cancelled.status).toBe(200);
    expect(classSessionSchema.parse(cancelled.body)).toMatchObject({
      status: 'CANCELLED',
      lastChange: { kind: 'CANCELLED', reason: 'I am at a conference.' },
    });
    expect(await prisma.roomBooking.count({ where: { classSessionId: session.id } })).toBe(0);

    const student = await agentFor('student');
    const mine = myRoutineSchema.parse(
      (await student.get(`/api/routine/me?from=${sunday}&to=${sunday}`)).body,
    );
    expect(mine.sessions[0]).toMatchObject({
      status: 'CANCELLED',
      lastChange: { reason: 'I am at a conference.' },
    });

    const restored = await teacher.post(`/api/routine/sessions/${session.id}/restore`).send({});
    expect(restored.status).toBe(200);
    expect(classSessionSchema.parse(restored.body).status).toBe('SCHEDULED');
    expect(await prisma.roomBooking.count({ where: { classSessionId: session.id } })).toBe(1);
    expect(
      (await prisma.auditLog.findMany({ where: { action: { startsWith: 'schedule.' } } }))
        .map((a) => a.action)
        .sort(),
    ).toEqual(['schedule.class_cancelled', 'schedule.class_restored']);
  });

  it('cannot restore a class whose room was taken in the meantime', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const admin = await agentFor('admin');
    await admin.post(`/api/routine/sessions/${session.id}/cancel`).send({ reason: 'Holiday.' });
    await admin.post('/api/rooms/reservations').send({
      roomId: room603,
      date: sunday,
      start: '09:00',
      end: '12:00',
      purpose: 'SEMINAR',
      title: 'Industry seminar',
    });
    const response = await admin.post(`/api/routine/sessions/${session.id}/restore`).send({});
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(/Room 603 is reserved .* Industry seminar/);
  });
});

describe('at the same moment', () => {
  it('two classes moved into one free room: exactly one gets it', async () => {
    const x = await sessionOn((await addClass()).id, sunday);
    const y = await sessionOn(
      (
        await addClass({
          offeringId: scenario.offeringY.id,
          roomId: room504,
          start: '13:45',
          end: '15:15',
        })
      ).id,
      sunday,
    );
    const admin = await agentFor('admin');
    const target = to({ date: wednesday, start: '11:15', end: '12:00', roomId: room603 });
    const responses = await Promise.all([
      admin.post(`/api/routine/sessions/${x.id}/move`).send(target),
      admin.post(`/api/routine/sessions/${y.id}/move`).send(target),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('the overview', () => {
  it('lists the classes a CR can change and the recent changes of their batch', async () => {
    const entry = await addClass();
    const session = await sessionOn(entry.id, sunday);
    const admin = await agentFor('admin');
    await admin.post(`/api/routine/sessions/${session.id}/cancel`).send({ reason: 'Holiday.' });

    const cr = await agentFor('cr');
    const overview = scheduleChangesOverviewSchema.parse(
      (await cr.get('/api/routine/changes')).body,
    );
    expect(overview.changeable.length).toBeGreaterThan(0);
    expect(overview.changeable.every((s) => s.canChange)).toBe(true);
    expect(overview.recent.map((c) => [c.kind, c.reason])).toEqual([['CANCELLED', 'Holiday.']]);

    const other = await agentFor('teacherB');
    const theirs = scheduleChangesOverviewSchema.parse(
      (await other.get('/api/routine/changes')).body,
    );
    expect(theirs.recent).toEqual([]);
    expect(theirs.changeable.every((s) => s.offeringId === scenario.offeringY.id)).toBe(true);
  });
});
