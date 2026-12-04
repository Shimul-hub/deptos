import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  reservationListSchema,
  reservationOptionsSchema,
  reservationSchema,
  roomAvailabilitySchema,
  roomTimetableSchema,
  weekStart,
} from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { localToday, zonedInstant } from '../../lib/time';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';

const app = createApp();
let scenario: Scenario;
let room603: string;
let room504: string;
/** The Sunday of next week: within two weeks, always ahead. */
let sunday: string;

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

/** A weekly Sunday class in the routine (dated sessions follow). */
async function addClass(overrides: Record<string, unknown> = {}) {
  const admin = await agentFor('admin');
  const response = await admin.post('/api/admin/routine/entries').send({
    offeringId: scenario.offeringY.id,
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
}

const extraClass = (overrides: Record<string, unknown> = {}) => ({
  roomId: room603,
  date: sunday,
  start: '11:15',
  end: '12:00',
  purpose: 'CLASS',
  title: 'Extra class, CSE 101',
  batchId: scenario.batchOne.id,
  offeringId: scenario.offeringX.id,
  ...overrides,
});

const official = (overrides: Record<string, unknown> = {}) => ({
  roomId: room603,
  date: sunday,
  start: '11:15',
  end: '12:00',
  purpose: 'EXAM',
  title: 'Midterm examination',
  details: 'Seats by registration number.',
  ...overrides,
});

describe('a Class Representative', () => {
  it('reserves a free room for their batch, and everyone sees it in the room views', async () => {
    const cr = await agentFor('cr');
    const response = await cr.post('/api/rooms/reservations').send(extraClass());
    expect(response.status).toBe(201);
    const reservation = reservationSchema.parse(response.body);
    expect(reservation).toMatchObject({
      date: sunday,
      start: '11:15',
      end: '12:00',
      purpose: 'CLASS',
      isOfficial: false,
      status: 'ACTIVE',
      room: { code: '603' },
      batch: { id: scenario.batchOne.id },
      course: { offeringId: scenario.offeringX.id },
      canRelease: true,
    });

    const student = await agentFor('otherStudent');
    const availability = roomAvailabilitySchema.parse(
      (await student.get(`/api/rooms/availability?date=${sunday}&at=11:30`)).body,
    );
    const row = availability.rooms.find((r) => r.room.id === room603)!;
    expect(row.reserved.map((r) => r.title)).toEqual(['Extra class, CSE 101']);
    expect(row.reserved[0]!.canRelease).toBe(false);
    expect(row.atTime).toMatchObject({
      free: false,
      from: '11:15',
      until: '12:00',
      reservationId: reservation.id,
      sessionId: null,
    });
    const timetable = roomTimetableSchema.parse(
      (await student.get(`/api/rooms/${room603}/timetable?from=${sunday}&to=${sunday}`)).body,
    );
    expect(timetable.reservations.map((r) => r.id)).toEqual([reservation.id]);

    const audit = await prisma.auditLog.findMany({ where: { action: 'room.reserved' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ batchId: scenario.batchOne.id, entityId: reservation.id });
  });

  it('is refused an occupied room, with when and by what (PRD section 10)', async () => {
    await addClass();
    const cr = await agentFor('cr');
    const response = await cr
      .post('/api/rooms/reservations')
      .send(extraClass({ start: '10:00', end: '11:00' }));
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('ROOM_UNAVAILABLE');
    expect(response.body.error.message).toMatch(
      /^Room 603 is already occupied from 9:00 AM–10:30 AM by /,
    );
    expect(response.body.error.details[0]).toMatchObject({ kind: 'CLASS', overridable: false });
  });

  it('is refused a time the students already have a class', async () => {
    await addClass({ offeringId: scenario.offeringX.id, roomId: room504 });
    const cr = await agentFor('cr');
    const response = await cr
      .post('/api/rooms/reservations')
      .send(extraClass({ start: '10:00', end: '11:00' }));
    expect(response.status).toBe(409);
    expect(response.body.error.details[0]).toMatchObject({ kind: 'BATCH' });
    expect(response.body.error.message).toMatch(/students have .* in Room 504/);
  });

  it('keeps to the rules: own batch, ahead, working days, class hours, three hours', async () => {
    const cr = await agentFor('cr');
    const post = (body: Record<string, unknown>) => cr.post('/api/rooms/reservations').send(body);

    expect(
      (await post(extraClass({ batchId: scenario.batchTwo.id, offeringId: null }))).status,
    ).toBe(403);
    expect((await post(official())).status).toBe(403);

    const past = await post(extraClass({ date: addDays(localToday(), -1) }));
    expect(past.status).toBe(400);
    expect(past.body.error.message).toBe('That time has already passed.');
    expect((await post(extraClass({ date: addDays(sunday, 14) }))).body.error.message).toMatch(
      /up to 14 days ahead/,
    );
    expect((await post(extraClass({ date: addDays(sunday, 5) }))).body.error.message).toBe(
      'Extra classes are on working days.',
    );
    expect((await post(extraClass({ start: '16:00', end: '17:00' }))).body.error.message).toMatch(
      /within class hours/,
    );
    expect((await post(extraClass({ start: '09:00', end: '12:05' }))).body.error.message).toMatch(
      /at most 3 hours/,
    );
    expect((await post(extraClass({ offeringId: scenario.offeringY.id }))).status).toBe(400);
    expect((await post(extraClass({ end: '11:00' }))).status).toBe(400);
  });

  it('can hold only a few upcoming reservations for the batch at once', async () => {
    const cr = await agentFor('cr');
    for (const day of [0, 1, 2]) {
      for (const [start, end] of [
        ['11:15', '12:00'],
        ['13:45', '14:30'],
      ] as const) {
        const response = await cr
          .post('/api/rooms/reservations')
          .send(extraClass({ date: addDays(sunday, day), start, end }));
        expect(response.status).toBe(201);
      }
    }
    const seventh = await cr
      .post('/api/rooms/reservations')
      .send(extraClass({ date: addDays(sunday, 3) }));
    expect(seventh.status).toBe(409);
    expect(seventh.body.error.code).toBe('RESERVATION_LIMIT');
  });

  it('is the only kind of student who can reserve; teachers ask their CR or an administrator', async () => {
    for (const who of ['student', 'teacherA'] as const) {
      const agent = await agentFor(who);
      expect((await agent.post('/api/rooms/reservations').send(extraClass())).status).toBe(403);
    }
  });
});

describe('an administrator', () => {
  it('reserves a room for an official activity, at any time of day and on any day', async () => {
    const admin = await agentFor('admin');
    const friday = addDays(sunday, 5);
    const response = await admin.post('/api/rooms/reservations').send(
      official({
        date: friday,
        start: '17:00',
        end: '20:30',
        purpose: 'EVENT',
        title: 'Freshers reception',
      }),
    );
    expect(response.status).toBe(201);
    expect(reservationSchema.parse(response.body)).toMatchObject({
      isOfficial: true,
      purpose: 'EVENT',
      details: 'Seats by registration number.',
      batch: null,
    });
    const late = await admin
      .post('/api/rooms/reservations')
      .send(official({ start: '21:30', end: '22:30' }));
    expect(late.status).toBe(400);
  });

  it('cannot take a room from a class in the routine', async () => {
    await addClass();
    const admin = await agentFor('admin');
    const response = await admin
      .post('/api/rooms/reservations')
      .send(official({ start: '09:00', end: '10:00', override: true }));
    expect(response.status).toBe(409);
    expect(response.body.error.details[0]).toMatchObject({ kind: 'CLASS', overridable: false });
  });

  it('outranks a class reservation, releasing it only when asked to', async () => {
    const cr = await agentFor('cr');
    const held = reservationSchema.parse(
      (await cr.post('/api/rooms/reservations').send(extraClass())).body,
    );
    const admin = await agentFor('admin');

    const first = await admin.post('/api/rooms/reservations').send(official());
    expect(first.status).toBe(409);
    expect(first.body.error.details).toEqual([
      expect.objectContaining({ kind: 'RESERVATION', overridable: true }),
    ]);

    const second = await admin.post('/api/rooms/reservations').send(official({ override: true }));
    expect(second.status).toBe(201);
    const pushed = await prisma.roomReservation.findUniqueOrThrow({ where: { id: held.id } });
    expect(pushed).toMatchObject({ status: 'RELEASED' });
    expect(pushed.releaseReason).toMatch(
      /Replaced by an official reservation: Midterm examination/,
    );
    expect(await prisma.auditLog.count({ where: { action: 'room.released' } })).toBe(1);

    // ...and a CR can never push an official reservation aside.
    const back = await cr.post('/api/rooms/reservations').send(extraClass({ override: true }));
    expect(back.status).toBe(409);
    expect(back.body.error.details[0]).toMatchObject({ kind: 'RESERVATION', overridable: false });
  });

  it('sees every batch in the options; a CR sees only theirs', async () => {
    const admin = await agentFor('admin');
    const adminOptions = reservationOptionsSchema.parse(
      (await admin.get('/api/rooms/reservations/options')).body,
    );
    expect(adminOptions.official).toBe(true);
    expect(adminOptions.batches.map((b) => b.id).sort()).toEqual(
      [scenario.batchOne.id, scenario.batchTwo.id].sort(),
    );
    const cr = await agentFor('cr');
    const crOptions = reservationOptionsSchema.parse(
      (await cr.get('/api/rooms/reservations/options')).body,
    );
    expect(crOptions.official).toBe(false);
    expect(crOptions.batches.map((b) => [b.id, b.offerings.map((o) => o.id)])).toEqual([
      [scenario.batchOne.id, [scenario.offeringX.id]],
    ]);
    const student = await agentFor('student');
    const none = reservationOptionsSchema.parse(
      (await student.get('/api/rooms/reservations/options')).body,
    );
    expect(none.batches).toEqual([]);
  });
});

describe('releasing', () => {
  it('frees the room, is recorded, and happens once', async () => {
    const cr = await agentFor('cr');
    const held = reservationSchema.parse(
      (await cr.post('/api/rooms/reservations').send(extraClass())).body,
    );
    const release = await cr
      .post(`/api/rooms/reservations/${held.id}/release`)
      .send({ reason: 'The teacher is away.' });
    expect(release.status).toBe(200);
    expect(reservationSchema.parse(release.body)).toMatchObject({
      status: 'RELEASED',
      releaseReason: 'The teacher is away.',
      canRelease: false,
    });
    expect((await cr.post(`/api/rooms/reservations/${held.id}/release`).send({})).status).toBe(409);
    expect(await prisma.roomBooking.count({ where: { reservationId: held.id } })).toBe(0);

    // The room is free again.
    expect((await cr.post('/api/rooms/reservations').send(extraClass())).status).toBe(201);
    const audit = await prisma.auditLog.findMany({ where: { action: 'room.released' } });
    expect(audit[0]?.summary).toMatch(/^Released Room 603 on /);

    const list = reservationListSchema.parse(
      (await cr.get('/api/rooms/reservations?view=past&mine=true')).body,
    );
    expect(list.items.map((r) => r.id)).toEqual([held.id]);
  });

  it('of an official reservation is for administrators only', async () => {
    const admin = await agentFor('admin');
    const exam = reservationSchema.parse(
      (await admin.post('/api/rooms/reservations').send(official())).body,
    );
    for (const who of ['cr', 'teacherA'] as const) {
      const agent = await agentFor(who);
      const response = await agent.post(`/api/rooms/reservations/${exam.id}/release`).send({});
      expect(response.status).toBe(403);
    }
    expect((await admin.post(`/api/rooms/reservations/${exam.id}/release`).send({})).status).toBe(
      200,
    );
  });
});

describe('double booking', () => {
  it('cannot happen: of many simultaneous requests for one room, exactly one succeeds', async () => {
    const admin = await agentFor('admin');
    const cr = await agentFor('cr');
    const responses = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) =>
        admin.post('/api/rooms/reservations').send(official({ title: `Exam ${i}` })),
      ),
      cr.post('/api/rooms/reservations').send(extraClass()),
    ]);
    const statuses = responses.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(6);
    expect(await prisma.roomReservation.count({ where: { status: 'ACTIVE' } })).toBe(1);
  });

  it('is refused by the database itself, even for writes that skip every check', async () => {
    await addClass();
    const write = (start: string, end: string, title: string) =>
      prisma.roomReservation.create({
        data: {
          roomId: room603,
          date: new Date(`${sunday}T00:00:00Z`),
          startsAt: zonedInstant(sunday, Number(start.slice(0, 2)) * 60 + Number(start.slice(3))),
          endsAt: zonedInstant(sunday, Number(end.slice(0, 2)) * 60 + Number(end.slice(3))),
          purpose: 'MEETING',
          isOfficial: true,
          title,
          reservedById: scenario.people.admin.userId,
        },
      });
    // Over the 9:00–10:30 class.
    await expect(write('10:00', '11:00', 'Over a class')).rejects.toThrow(
      /room_bookings_no_overlap/,
    );
    // Two at once for the same free time: one stands.
    const results = await Promise.allSettled([
      write('12:00', '13:00', 'First'),
      write('12:30', '13:30', 'Second'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    // And a class cannot be moved onto a reservation behind the API's back.
    await expect(
      prisma.classSession.updateMany({
        where: { roomId: room603, date: new Date(`${sunday}T00:00:00Z`) },
        data: {
          startsAt: zonedInstant(sunday, 12 * 60),
          endsAt: zonedInstant(sunday, 13 * 60),
        },
      }),
    ).rejects.toThrow(/room_bookings_no_overlap/);
  });

  it('a weekly class is refused a room reserved on one of its days', async () => {
    const admin = await agentFor('admin');
    await admin.post('/api/rooms/reservations').send(official({ start: '09:00', end: '10:00' }));
    const response = await admin.post('/api/admin/routine/entries').send({
      offeringId: scenario.offeringY.id,
      dayOfWeek: 0,
      start: '09:00',
      end: '09:45',
      section: '',
      roomId: room603,
      location: null,
      allowsBatchOverlap: false,
    });
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(
      /Room 603 is reserved on .* for Midterm examination/,
    );
  });
});
