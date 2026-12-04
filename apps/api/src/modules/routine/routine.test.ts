import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  roomSchema,
  routineEntrySchema,
  routineSemesterSchema,
  routineSettingsSchema,
} from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { zonedInstant } from '../../lib/time';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';
import { fillPastSessions, syncEntrySessions } from './routine.service';

const app = createApp();
let scenario: Scenario;
let room603: string;
let room504: string;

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
  room603 = (await prisma.room.create({ data: { code: '603', capacity: 70 } })).id;
  room504 = (await prisma.room.create({ data: { code: '504', capacity: 80 } })).id;
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

async function adminAgent() {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ email: scenario.people.admin.email, password: TEST_PASSWORD });
  return agent;
}

const code = (response: request.Response) => response.body?.error?.code as string;
const kinds = (response: request.Response) =>
  (response.body?.error?.details ?? []).map((d: { kind: string }) => d.kind).sort();

function entry(overrides: Record<string, unknown> = {}) {
  return {
    offeringId: scenario.offeringX.id,
    dayOfWeek: 0,
    start: '12:00',
    end: '12:45',
    section: '',
    roomId: room603,
    location: null,
    allowsBatchOverlap: false,
    ...overrides,
  };
}

/** A second course for batch one, taught by teacher B. */
async function secondOfferingInBatchOne() {
  const course = await prisma.course.create({
    data: {
      departmentId: scenario.department.id,
      code: 'CSE 0613 3150',
      title: 'Second',
      credits: 3,
    },
  });
  const offering = await prisma.courseOffering.create({
    data: { courseId: course.id, semesterId: scenario.offeringX.semesterId, credits: 3 },
  });
  await prisma.offeringTeacher.create({
    data: { offeringId: offering.id, teacherId: scenario.people.teacherB.teacherProfileId! },
  });
  return offering;
}

// ───────────────────────────── Access ─────────────────────────────

describe('access', () => {
  it('is for administrators only', async () => {
    for (const who of ['student', 'cr', 'teacherA'] as const) {
      const agent = request.agent(app);
      await agent
        .post('/api/auth/login')
        .send({ email: scenario.people[who].email, password: TEST_PASSWORD });
      expect((await agent.get('/api/admin/rooms')).status).toBe(403);
      expect((await agent.post('/api/admin/routine/entries').send(entry())).status).toBe(403);
      expect((await agent.get('/api/admin/routine/semesters')).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/routine/settings')).status).toBe(401);
  });
});

// ───────────────────────────── Rooms ─────────────────────────────

describe('rooms', () => {
  it('are added with the number people use, and capacity may be unknown', async () => {
    const admin = await adminAgent();
    const added = await admin
      .post('/api/admin/rooms')
      .send({ code: 'room 729', type: 'CLASSROOM' });
    expect(added.status).toBe(201);
    expect(roomSchema.parse(added.body)).toMatchObject({ code: '729', capacity: null });

    const gallery = await admin
      .post('/api/admin/rooms')
      .send({ code: 'gallery 2', type: 'GALLERY', capacity: '120' });
    expect(roomSchema.parse(gallery.body)).toMatchObject({ code: 'Gallery 2', capacity: 120 });

    const duplicate = await admin
      .post('/api/admin/rooms')
      .send({ code: 'Room 603', type: 'CLASSROOM' });
    expect(code(duplicate)).toBe('ROOM_EXISTS');
    expect((await admin.post('/api/admin/rooms').send({ code: '', type: 'LAB' })).status).toBe(400);
  });

  it('cannot be retired while the current routine uses them', async () => {
    const admin = await adminAgent();
    expect((await admin.post('/api/admin/routine/entries').send(entry())).status).toBe(201);
    const retire = await admin.patch(`/api/admin/rooms/${room603}`).send({ isActive: false });
    expect(code(retire)).toBe('ROOM_IN_USE');
    expect(
      (await admin.patch(`/api/admin/rooms/${room504}`).send({ isActive: false })).status,
    ).toBe(200);
  });
});

// ───────────────────────────── Settings ─────────────────────────────

describe('class periods', () => {
  it('are read and changed by administrators, and checked', async () => {
    const admin = await adminAgent();
    const current = routineSettingsSchema.parse(
      (await admin.get('/api/admin/routine/settings')).body,
    );
    expect(current.periods).toHaveLength(9);
    expect(current.periods[5]?.isBreak).toBe(true);

    const overlapping = await admin.put('/api/admin/routine/settings').send({
      workingDays: ['SUN'],
      periods: [
        { start: '09:00', end: '10:00' },
        { start: '09:30', end: '10:30' },
      ],
    });
    expect(overlapping.status).toBe(400);

    const saved = await admin
      .put('/api/admin/routine/settings')
      .send({ workingDays: ['SUN', 'MON'], periods: PERIODS });
    expect(saved.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'routine.settings_updated' } })).toBe(1);
  });
});

// ───────────────────────────── Placing classes ─────────────────────────────

describe('placing a class', () => {
  it('puts it in the weekly routine, spanning several periods', async () => {
    const admin = await adminAgent();
    const response = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ start: '13:45', end: '16:00', section: 'a' }));
    expect(response.status).toBe(201);
    expect(routineEntrySchema.parse(response.body)).toMatchObject({
      dayOfWeek: 0,
      start: '13:45',
      end: '16:00',
      section: 'A',
      room: { code: '603' },
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'routine.entry_created' },
    });
    expect(audit.summary).toMatch(/on Sunday 1:45 PM–4:00 PM in room 603/);
  });

  it('keeps to working days and period boundaries, and not through a break', async () => {
    const admin = await adminAgent();
    const cases = [
      entry({ dayOfWeek: 5 }),
      entry({ start: '09:10', end: '09:45' }),
      entry({ start: '09:00', end: '09:30' }),
      entry({ start: '12:00', end: '14:30' }),
      entry({ start: '10:30', end: '09:45' }),
      entry({ roomId: room603, location: 'EEE' }),
    ];
    for (const body of cases) {
      const response = await admin.post('/api/admin/routine/entries').send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("accepts a class held in another department's room", async () => {
    const admin = await adminAgent();
    const response = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ roomId: null, location: 'EEE' }));
    expect(routineEntrySchema.parse(response.body)).toMatchObject({ room: null, location: 'EEE' });
  });
});

describe('conflicts', () => {
  it('refuses a room that is already taken (PRD section 10)', async () => {
    const admin = await adminAgent();
    await admin.post('/api/admin/routine/entries').send(entry());
    // Batch two's course, another teacher, same room, overlapping time.
    const clash = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: scenario.offeringY.id, start: '11:15', end: '12:45' }));
    expect(clash.status).toBe(409);
    expect(code(clash)).toBe('ROUTINE_CONFLICT');
    expect(clash.body.error.message).toMatch(
      /^Room 603 is already used by CSE \d+ of Batch One \d+ 3\/2 on Sunday 12:00 PM–12:45 PM\.$/,
    );

    // Back-to-back is fine.
    const after = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: scenario.offeringY.id, start: '13:45', end: '14:30' }));
    expect(after.status).toBe(201);
  });

  it('refuses a teacher who is already teaching', async () => {
    const admin = await adminAgent();
    await admin.post('/api/admin/routine/entries').send(entry());
    await prisma.offeringTeacher.create({
      data: {
        offeringId: scenario.offeringY.id,
        teacherId: scenario.people.teacherA.teacherProfileId!,
        isPrimary: false,
      },
    });
    const clash = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: scenario.offeringY.id, roomId: room504 }));
    expect(kinds(clash)).toEqual(['TEACHER']);
  });

  it('lets the two teachers of one course take different classes at the same time', async () => {
    const admin = await adminAgent();
    // Both teachers are listed for course X, as in the course distribution.
    await prisma.offeringTeacher.create({
      data: {
        offeringId: scenario.offeringX.id,
        teacherId: scenario.people.teacherB.teacherProfileId!,
        isPrimary: false,
      },
    });
    const second = await secondOfferingInBatchOne(); // taught by teacher B
    const a = scenario.people.teacherA.teacherProfileId!;

    // Teacher A takes section A of X; teacher B takes section B of the second course.
    const first = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ section: 'A', teacherIds: [a] }));
    expect(routineEntrySchema.parse(first.body)).toMatchObject({
      allTeachers: false,
      teachers: [{ teacherId: a }],
    });
    const parallel = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: second.id, section: 'B', roomId: room504 }));
    expect(parallel.status).toBe(201);

    // Without choosing, both teachers of X are assumed, and B is busy.
    const both = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ section: 'B', roomId: null, location: 'EEE' }));
    expect(kinds(both)).toContain('TEACHER');

    // Only teachers of the course may be chosen.
    const stranger = await admin.post('/api/admin/routine/entries').send(
      entry({
        dayOfWeek: 1,
        teacherIds: [
          scenario.people.teacherB.teacherProfileId,
          '00000000-0000-7000-8000-000000000000',
        ],
      }),
    );
    expect(stranger.status).toBe(400);
  });

  it('refuses a second class for the same students, but lets sections run in parallel', async () => {
    const admin = await adminAgent();
    const second = await secondOfferingInBatchOne();

    await admin.post('/api/admin/routine/entries').send(entry({ section: 'A' }));
    const sectionB = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: second.id, section: 'B', roomId: room504 }));
    expect(sectionB.status).toBe(201);

    const wholeBatch = await admin.post('/api/admin/routine/entries').send(
      entry({
        offeringId: second.id,
        section: '',
        roomId: null,
        start: '12:00',
        end: '12:45',
        dayOfWeek: 0,
      }),
    );
    expect(kinds(wholeBatch)).toEqual(['BATCH', 'BATCH', 'TEACHER']);
  });

  it('lets electives of the same batch share a time', async () => {
    const admin = await adminAgent();
    const second = await secondOfferingInBatchOne();
    await admin.post('/api/admin/routine/entries').send(entry());
    const elective = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: second.id, roomId: room504, allowsBatchOverlap: true }));
    expect(elective.status).toBe(201);
  });

  it('ignores semesters that are finished or do not overlap in dates', async () => {
    const admin = await adminAgent();
    await admin.post('/api/admin/routine/entries').send(entry());
    const done = await admin
      .patch(`/api/admin/semesters/${scenario.offeringX.semesterId}`)
      .send({ status: 'COMPLETED' });
    expect(done.status).toBe(200);
    const free = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: scenario.offeringY.id }));
    expect(free.status).toBe(201);
  });

  it('does not clash with itself when moved', async () => {
    const admin = await adminAgent();
    const created = routineEntrySchema.parse(
      (await admin.post('/api/admin/routine/entries').send(entry())).body,
    );
    const moved = await admin
      .put(`/api/admin/routine/entries/${created.id}`)
      .send(entry({ start: '11:15', end: '12:45' }));
    expect(moved.status).toBe(200);
    expect(routineEntrySchema.parse(moved.body)).toMatchObject({ start: '11:15', end: '12:45' });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'routine.entry_updated' },
    });
    expect(audit.before).toMatchObject({ start: '12:00' });
    expect(audit.after).toMatchObject({ start: '11:15' });
  });

  it('lets exactly one of two simultaneous requests take the same room', async () => {
    const one = await adminAgent();
    const two = await adminAgent();
    const results = await Promise.all([
      one.post('/api/admin/routine/entries').send(entry()),
      two.post('/api/admin/routine/entries').send(entry({ offeringId: scenario.offeringY.id })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.routineEntry.count()).toBe(1);
  });
});

// ───────────────────────────── Dated sessions ─────────────────────────────

describe('dated class sessions', () => {
  /** A semester of batch two in January 2027 (3 Jan is a Sunday). */
  async function januarySemester() {
    await prisma.semester.updateMany({
      where: { batchId: scenario.batchTwo.id },
      data: { status: 'COMPLETED' },
    });
    const semester = await prisma.semester.create({
      data: {
        batchId: scenario.batchTwo.id,
        yearLevel: 4,
        term: 1,
        academicSession: '2026-27',
        startDate: new Date('2027-01-03T00:00:00Z'),
        endDate: new Date('2027-01-31T00:00:00Z'),
        status: 'UPCOMING',
      },
    });
    const offering = await prisma.courseOffering.create({
      data: { courseId: scenario.courseX.id, semesterId: semester.id, credits: 3 },
    });
    return { semester, offering };
  }

  it('are generated for every matching weekday of the semester, in Dhaka time', async () => {
    const admin = await adminAgent();
    const { semester, offering } = await januarySemester();
    const created = await admin
      .post('/api/admin/routine/entries')
      .send(entry({ offeringId: offering.id, start: '09:00', end: '10:30' }));
    expect(created.status).toBe(201);

    const sessions = await prisma.classSession.findMany({
      where: { offeringId: offering.id },
      orderBy: { startsAt: 'asc' },
    });
    expect(sessions.map((s) => s.date.toISOString().slice(0, 10))).toEqual([
      '2027-01-03',
      '2027-01-10',
      '2027-01-17',
      '2027-01-24',
      '2027-01-31',
    ]);
    expect(sessions[0]?.startsAt.toISOString()).toBe('2027-01-03T03:00:00.000Z');
    expect(sessions[0]?.endsAt.toISOString()).toBe('2027-01-03T04:30:00.000Z');
    expect(sessions[0]?.roomId).toBe(room603);

    const view = routineSemesterSchema.parse(
      (await admin.get(`/api/admin/routine/semesters/${semester.id}`)).body,
    );
    expect(view.sessions).toMatchObject({ total: 5, upcoming: 5, nextDate: '2027-01-03' });
    expect(view.offerings.find((o) => o.id === offering.id)?.placedPeriods).toEqual({ '': 2 });
  });

  it('follow the routine when a class moves, but keep sessions changed by hand', async () => {
    const admin = await adminAgent();
    const { offering } = await januarySemester();
    const created = routineEntrySchema.parse(
      (await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id })))
        .body,
    );
    // A schedule change (Step 10) marks a single session as changed by hand.
    await prisma.classSession.updateMany({
      where: { routineEntryId: created.id, date: new Date('2027-01-17T00:00:00Z') },
      data: { isModified: true },
    });

    await admin
      .put(`/api/admin/routine/entries/${created.id}`)
      .send(entry({ offeringId: offering.id, dayOfWeek: 1 }));
    const days = (
      await prisma.classSession.findMany({
        where: { routineEntryId: created.id },
        orderBy: { date: 'asc' },
      })
    ).map((s) => s.date.toISOString().slice(0, 10));
    expect(days).toEqual(['2027-01-04', '2027-01-11', '2027-01-17', '2027-01-18', '2027-01-25']);
  });

  it('follow the semester dates and stop when it is completed', async () => {
    const admin = await adminAgent();
    const { semester, offering } = await januarySemester();
    await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id }));

    await admin.patch(`/api/admin/semesters/${semester.id}`).send({ endDate: '2027-01-17' });
    expect(await prisma.classSession.count({ where: { offeringId: offering.id } })).toBe(3);

    await admin.patch(`/api/admin/semesters/${semester.id}`).send({ status: 'COMPLETED' });
    expect(await prisma.classSession.count({ where: { offeringId: offering.id } })).toBe(0);
  });

  it('are not created for a semester without dates', async () => {
    const admin = await adminAgent();
    const { semester, offering } = await januarySemester();
    await prisma.semester.update({
      where: { id: semester.id },
      data: { startDate: null, endDate: null },
    });
    await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id }));
    expect(await prisma.classSession.count({ where: { offeringId: offering.id } })).toBe(0);
  });

  it('only regenerate from today on, leaving past sessions as history', async () => {
    const admin = await adminAgent();
    const { offering } = await januarySemester();
    const created = routineEntrySchema.parse(
      (await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id })))
        .body,
    );
    await prisma.routineEntry.update({
      where: { id: created.id },
      data: { startMinute: 585, endMinute: 630 },
    });
    await syncEntrySessions(prisma, created.id, '2027-01-20');
    const sessions = await prisma.classSession.findMany({
      where: { routineEntryId: created.id },
      orderBy: { date: 'asc' },
    });
    expect(sessions.map((s) => s.startsAt.toISOString().slice(11, 16))).toEqual([
      '06:00',
      '06:00',
      '06:00',
      '03:45',
      '03:45',
    ]);
  });

  it('can be filled in for days already past, keeping what is recorded', async () => {
    const admin = await adminAgent();
    const { semester, offering } = await januarySemester();
    const created = routineEntrySchema.parse(
      (await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id })))
        .body,
    );
    // As if the routine was loaded on 20 January: nothing before it, except
    // the class of the 10th, which was recorded (and moved by hand).
    await prisma.classSession.deleteMany({
      where: {
        routineEntryId: created.id,
        date: { in: [new Date('2027-01-03T00:00:00Z'), new Date('2027-01-17T00:00:00Z')] },
      },
    });
    await prisma.classSession.updateMany({
      where: { routineEntryId: created.id, date: new Date('2027-01-10T00:00:00Z') },
      data: { isModified: true, roomId: null, location: 'Moved' },
    });

    expect(await fillPastSessions(prisma, semester.id, '2027-01-20')).toBe(2);
    const sessions = await prisma.classSession.findMany({
      where: { routineEntryId: created.id },
      orderBy: { date: 'asc' },
    });
    expect(sessions.map((s) => [s.date.toISOString().slice(0, 10), s.location])).toEqual([
      ['2027-01-03', null],
      ['2027-01-10', 'Moved'],
      ['2027-01-17', null],
      ['2027-01-24', null],
      ['2027-01-31', null],
    ]);
    // Running it again changes nothing.
    expect(await fillPastSessions(prisma, semester.id, '2027-01-20')).toBe(0);
  });

  it('can never hold one room twice at the same time, even written directly to the database', async () => {
    const { offering } = await januarySemester();
    const base = {
      offeringId: offering.id,
      date: new Date('2027-01-05T00:00:00Z'),
      startsAt: zonedInstant('2027-01-05', 600),
      endsAt: zonedInstant('2027-01-05', 645),
      roomId: room603,
    };
    await prisma.classSession.create({ data: base });
    await expect(
      prisma.classSession.create({ data: { ...base, startsAt: zonedInstant('2027-01-05', 630) } }),
    ).rejects.toThrow();
    // A cancelled class frees the room.
    await prisma.classSession.updateMany({
      where: { offeringId: offering.id },
      data: { status: 'CANCELLED' },
    });
    await expect(prisma.classSession.create({ data: base })).resolves.toBeTruthy();
  });

  it('are removed with the class, except those already held', async () => {
    const admin = await adminAgent();
    const { offering } = await januarySemester();
    const created = routineEntrySchema.parse(
      (await admin.post('/api/admin/routine/entries').send(entry({ offeringId: offering.id })))
        .body,
    );
    expect((await admin.delete(`/api/admin/routine/entries/${created.id}`)).status).toBe(204);
    expect(await prisma.classSession.count({ where: { offeringId: offering.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'routine.entry_deleted' } })).toBe(1);
  });
});
