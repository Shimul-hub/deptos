import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  departmentRoutineSchema,
  myRoutineSchema,
  roomAvailabilitySchema,
  roomTimetableSchema,
  weekStart,
} from '@damp/shared';
import { createApp } from '../../app';
import { createActor } from '../../lib/permissions/actor';
import { prisma } from '../../lib/prisma';
import { localToday } from '../../lib/time';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD, createUser } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';
import { freeWindow, getMyRoutine } from './schedule.service';

const app = createApp();
let scenario: Scenario;
let room603: string;
let room504: string;
/** The first Sunday after today: every test class falls on it. */
let sunday: string;

const PERIODS = [
  { start: '09:00', end: '09:45' },
  { start: '09:45', end: '10:30' },
  { start: '10:30', end: '11:15' },
  { start: '11:15', end: '12:00' },
  { start: '12:00', end: '12:45' },
  { start: '12:45', end: '13:45', isBreak: true },
  { start: '13:45', end: '14:30' },
  { start: '14:30', end: '15:15' },
  { start: '15:15', end: '16:00' },
];

beforeEach(async () => {
  await resetDatabase();
  scenario = await createScenario();
  await prisma.systemSetting.createMany({
    data: [
      { key: 'department.home', value: 'CSE' },
      { key: 'routine.workingDays', value: ['SUN', 'MON', 'TUE', 'WED', 'THU'] },
      { key: 'routine.periods', value: PERIODS },
    ],
  });
  // Semesters that run around today, whenever the tests are run.
  const today = localToday();
  await prisma.semester.updateMany({
    data: {
      startDate: new Date(`${addDays(today, -30)}T00:00:00Z`),
      endDate: new Date(`${addDays(today, 60)}T00:00:00Z`),
    },
  });
  sunday = addDays(weekStart(today), 7);
  room603 = (await prisma.room.create({ data: { code: '603', capacity: 70 } })).id;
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

const week = () => `from=${sunday}&to=${addDays(sunday, 6)}`;

// ───────────────────────────── My routine ─────────────────────────────

describe('my routine', () => {
  it('shows a student the dated classes of the courses they are enrolled in', async () => {
    await addClass();
    await addClass({ start: '13:45', end: '16:00', section: 'B', roomId: room504 });

    const student = await agentFor('student');
    const mine = myRoutineSchema.parse((await student.get(`/api/routine/me?${week()}`)).body);
    expect(mine.viewer).toBe('STUDENT');
    expect(mine.section).toBeNull();
    // No section on record: both the whole-batch class and section B's class.
    expect(mine.sessions.map((s) => [s.date, s.start, s.end, s.section, s.room?.code])).toEqual([
      [sunday, '09:00', '10:30', '', '603'],
      [sunday, '13:45', '16:00', 'B', '504'],
    ]);
    expect(mine.sessions[0]).toMatchObject({
      status: 'SCHEDULED',
      course: { code: scenario.courseX.code },
      teachers: [{ teacherId: scenario.people.teacherA.teacherProfileId }],
      semester: { code: '3-2', batchId: scenario.batchOne.id },
    });
    expect(mine.weekly).toHaveLength(2);
    expect(mine.periods).toHaveLength(9);

    // With a section on record, only that section's classes are shown.
    await prisma.studentProfile.update({
      where: { id: scenario.people.student.studentProfileId! },
      data: { section: 'A' },
    });
    const sectionA = myRoutineSchema.parse((await student.get(`/api/routine/me?${week()}`)).body);
    expect(sectionA.sessions.map((s) => s.section)).toEqual(['']);
    expect(sectionA.weekly.map((e) => e.section)).toEqual(['']);
  });

  it('leaves out courses a student is not taking', async () => {
    await addClass();
    for (const who of ['withdrawn', 'otherStudent'] as const) {
      const agent = await agentFor(who);
      const mine = myRoutineSchema.parse((await agent.get(`/api/routine/me?${week()}`)).body);
      expect(mine.sessions).toEqual([]);
      expect(mine.weekly).toEqual([]);
    }
  });

  it('shows a teacher the classes they take, including ones split with a co-teacher', async () => {
    // A second teacher shares the course and takes the Tuesday class alone.
    const user = await createUser({ roles: ['TEACHER'] });
    const second = await prisma.teacherProfile.create({
      data: { userId: user.id, departmentId: scenario.department.id, designation: 'Lecturer' },
    });
    await prisma.offeringTeacher.create({
      data: { offeringId: scenario.offeringX.id, teacherId: second.id, isPrimary: false },
    });
    await addClass();
    await addClass({ dayOfWeek: 2, start: '11:15', end: '12:00', teacherIds: [second.id] });

    const teacherA = await agentFor('teacherA');
    const a = myRoutineSchema.parse((await teacherA.get(`/api/routine/me?${week()}`)).body);
    expect(a.viewer).toBe('TEACHER');
    expect(a.sessions.map((s) => s.date)).toEqual([sunday]);

    const actor = createActor({
      userId: user.id,
      sessionId: 'test',
      roles: ['TEACHER'],
      studentProfileId: null,
      teacherProfileId: second.id,
    });
    const b = await getMyRoutine(actor, { from: sunday, to: addDays(sunday, 6) });
    // Both: the Sunday class is taken by all teachers of the course.
    expect(b.sessions.map((s) => [s.date, s.start])).toEqual([
      [sunday, '09:00'],
      [addDays(sunday, 2), '11:15'],
    ]);
    expect(b.sessions[1]!.teachers.map((t) => t.teacherId)).toEqual([second.id]);
  });

  it('shows cancelled classes as cancelled', async () => {
    await addClass();
    await prisma.classSession.updateMany({ data: { status: 'CANCELLED', isModified: true } });
    const student = await agentFor('student');
    const mine = myRoutineSchema.parse((await student.get(`/api/routine/me?${week()}`)).body);
    expect(mine.sessions.map((s) => [s.status, s.isModified])).toEqual([['CANCELLED', true]]);
  });

  it('is empty for an administrator who neither studies nor teaches', async () => {
    await addClass();
    const admin = await agentFor('admin');
    const mine = myRoutineSchema.parse((await admin.get('/api/routine/me')).body);
    expect(mine).toMatchObject({ viewer: 'NONE', sessions: [], weekly: [] });
    expect(mine.from).toBe(localToday());
    expect(mine.to).toBe(addDays(localToday(), 6));
  });

  it('checks the date range', async () => {
    const student = await agentFor('student');
    expect(
      (await student.get(`/api/routine/me?from=${sunday}&to=${addDays(sunday, -1)}`)).status,
    ).toBe(400);
    expect(
      (await student.get(`/api/routine/me?from=${sunday}&to=${addDays(sunday, 14)}`)).status,
    ).toBe(400);
    expect((await student.get('/api/routine/me?from=2026-02-30')).status).toBe(400);
    expect((await request(app).get('/api/routine/me')).status).toBe(401);
  });
});

// ───────────────────────────── Department ─────────────────────────────

describe('department routine', () => {
  it('shows every batch on a day to administrators and teachers, not to students', async () => {
    await addClass();
    await addClass({ offeringId: scenario.offeringY.id, start: '10:30', end: '11:15' });

    for (const who of ['admin', 'teacherB'] as const) {
      const agent = await agentFor(who);
      const day = departmentRoutineSchema.parse(
        (await agent.get(`/api/routine/department?from=${sunday}`)).body,
      );
      expect(day).toMatchObject({ from: sunday, to: sunday, homeDepartmentCode: 'CSE' });
      expect(day.semesters).toHaveLength(2);
      expect(day.sessions.map((s) => s.semester.batchId)).toEqual([
        scenario.batchOne.id,
        scenario.batchTwo.id,
      ]);
    }

    const admin = await agentFor('admin');
    const one = departmentRoutineSchema.parse(
      (await admin.get(`/api/routine/department?${week()}&batchId=${scenario.batchTwo.id}`)).body,
    );
    expect(one.semesters.map((s) => s.batchId)).toEqual([scenario.batchTwo.id]);
    expect(one.sessions.map((s) => s.start)).toEqual(['10:30']);

    for (const who of ['student', 'cr'] as const) {
      const agent = await agentFor(who);
      expect((await agent.get('/api/routine/department')).status).toBe(403);
    }
  });
});

// ───────────────────────────── Rooms ─────────────────────────────

describe('room availability', () => {
  it('answers "is the room free at this time?" for everyone signed in', async () => {
    await addClass();
    // Back to back in the same room: busy until the second one ends.
    await addClass({ offeringId: scenario.offeringY.id, start: '10:30', end: '11:15' });

    const student = await agentFor('student');
    const busy = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${sunday}&at=09:30`)).body,
    );
    expect(busy).toMatchObject({ date: sunday, isWorkingDay: true, at: '09:30' });
    const r603 = busy.rooms.find((r) => r.room.id === room603)!;
    const r504 = busy.rooms.find((r) => r.room.id === room504)!;
    expect(r603.atTime).toMatchObject({ free: false, from: '09:00', until: '11:15' });
    expect(r603.atTime!.sessionId).toBe(r603.busy[0]!.id);
    expect(r504.atTime).toEqual({
      free: true,
      from: '09:00',
      until: '16:00',
      sessionId: null,
      reservationId: null,
    });

    const later = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${sunday}&at=12:00`)).body,
    );
    expect(later.rooms.find((r) => r.room.id === room603)!.atTime).toMatchObject({
      free: true,
      from: '11:15',
      until: '16:00',
    });

    // Without a time: the day's classes per room, rooms in natural order.
    const day = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${sunday}`)).body,
    );
    expect(day.rooms.map((r) => r.room.code)).toEqual(['504', '603']);
    expect(day.rooms[1]!.busy.map((s) => s.start)).toEqual(['09:00', '10:30']);
    expect(day.rooms[1]!.atTime).toBeNull();

    const friday = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${addDays(sunday, 5)}`)).body,
    );
    expect(friday.isWorkingDay).toBe(false);
    expect((await request(app).get('/api/rooms/availability')).status).toBe(401);
    expect((await student.get('/api/rooms/availability?at=25:00')).status).toBe(400);
  });

  it('treats a cancelled class as leaving the room free', async () => {
    await addClass();
    await prisma.classSession.updateMany({ data: { status: 'CANCELLED', isModified: true } });
    const agent = await agentFor('teacherA');
    const result = roomAvailabilitySchema.parse(
      (await agent.get(`/api/rooms/availability?date=${sunday}&at=09:30`)).body,
    );
    expect(result.rooms.find((r) => r.room.id === room603)!.atTime!.free).toBe(true);
  });

  it("lists a room's classes for a week", async () => {
    await addClass();
    await addClass({ dayOfWeek: 3, start: '14:30', end: '15:15' });
    await addClass({ dayOfWeek: 1, start: '14:30', end: '15:15', roomId: room504 });
    const agent = await agentFor('cr');
    const timetable = roomTimetableSchema.parse(
      (await agent.get(`/api/rooms/${room603}/timetable?${week()}`)).body,
    );
    expect(timetable.room.code).toBe('603');
    expect(timetable.sessions.map((s) => [s.date, s.start])).toEqual([
      [sunday, '09:00'],
      [addDays(sunday, 3), '14:30'],
    ]);
    expect((await agent.get(`/api/rooms/${scenario.batchOne.id}/timetable`)).status).toBe(404);
    expect((await agent.get('/api/rooms/not-an-id/timetable')).status).toBe(400);
  });
});

describe('free window', () => {
  const day = { start: 540, end: 960 };
  const busy = [
    { id: 'a', start: '09:00', end: '09:45' },
    { id: 'b', start: '11:15', end: '12:00' },
    { id: 'c', start: '12:00', end: '12:45' },
  ];

  it('runs from the class before to the class after', () => {
    expect(freeWindow(busy, 600, day)).toEqual({
      free: true,
      from: '09:45',
      until: '11:15',
      sessionId: null,
      reservationId: null,
    });
  });

  it('reports back-to-back classes as one busy stretch', () => {
    expect(freeWindow(busy, 680, day)).toEqual({
      free: false,
      from: '11:15',
      until: '12:45',
      sessionId: 'b',
      reservationId: null,
    });
  });

  it('runs to the end of the day after the last class, and handles times outside the day', () => {
    expect(freeWindow(busy, 800, day)).toMatchObject({ free: true, from: '12:45', until: '16:00' });
    expect(freeWindow([], 1020, day)).toMatchObject({ free: true, from: '09:00', until: '17:00' });
  });
});
