// Room reservations (PRD sections 10 and 11).
//
// Every scheduled class with a room and every active reservation holds a row
// in room_bookings, which an exclusion constraint keeps free of overlaps. The
// checks here exist to give a clear answer ("Room 303 is already occupied from
// 12:00 PM–1:00 PM by ..."); the database is what makes double booking
// impossible, even for two requests arriving at the same moment.
//
// Who may reserve:
//   administrators   official reservations (exam, event, meeting, seminar,
//                    workshop, other) and extra classes for any batch, at any
//                    time from 7 AM to 10 PM up to a year ahead; they can
//                    push aside class reservations (never classes, never other
//                    official reservations)
//   Class Reps       extra classes for their own batch: a free room, on a
//                    working day within class hours, up to two weeks ahead,
//                    at most three hours, a few at a time
import type { reservationListQuerySchema } from '@damp/shared';
import {
  RESERVATION_PURPOSE_LABELS,
  RESERVATION_RULES,
  WEEK_DAYS,
  addDays,
  createReservationRequestSchema,
  departmentNow,
  formatClock,
  roomName,
  fromMinutes,
  semesterCode,
  toMinutes,
  type CreateReservationRequest,
  type ReleaseReservationRequest,
  type Reservation,
  type ReservationClash,
  type ReservationList,
  type ReservationOptions,
  releaseReservationRequestSchema,
} from '@damp/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import type { Actor } from '../../lib/permissions/actor';
import { can } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';
import { localToday, minuteOfDay, weekdayOf, zonedInstant } from '../../lib/time';
import { isRoomOverlap } from '../../middleware/error-handler';
import { fromDate, homeDepartmentCode } from '../academics/structure.service';
import { batchStudents, except, offeringTeachers } from '../notifications/audiences';
import { friendlyPlace } from '../notifications/format';
import {
  createNotifications,
  deliver,
  type PendingDelivery,
} from '../notifications/notifications.service';
import { getRoutineSettings } from './routine.service';

const CURRENT = ['UPCOMING', 'ACTIVE'] as const;

// ───────────────────────────── Reading ─────────────────────────────

const person = { select: { id: true, fullName: true } } as const;

export const reservationInclude = {
  room: { select: { id: true, code: true } },
  batch: {
    select: {
      id: true,
      name: true,
      semesters: {
        where: { status: { in: [...CURRENT] } },
        select: { yearLevel: true, term: true },
        take: 1,
      },
    },
  },
  offering: { select: { id: true, course: { select: { code: true, title: true } } } },
  reservedBy: person,
  releasedBy: person,
} satisfies Prisma.RoomReservationInclude;

type ReservationRow = Prisma.RoomReservationGetPayload<{ include: typeof reservationInclude }>;

/** Whether the actor may release a reservation (ignoring whether it is still ahead). */
async function mayRelease(
  actor: Actor,
  row: { reservedById: string; isOfficial: boolean; batchId: string | null },
) {
  if (actor.isAdmin || row.reservedById === actor.userId) return true;
  // A CR can release their batch's class reservations, never official ones.
  return !row.isOfficial && row.batchId !== null && actor.isCrOfBatch(row.batchId);
}

export async function toReservation(actor: Actor, row: ReservationRow): Promise<Reservation> {
  const date = fromDate(row.date)!;
  const semester = row.batch?.semesters[0];
  return {
    id: row.id,
    room: row.room,
    date,
    start: fromMinutes(minuteOfDay(date, row.startsAt)),
    end: fromMinutes(minuteOfDay(date, row.endsAt)),
    purpose: row.purpose,
    isOfficial: row.isOfficial,
    title: row.title,
    details: row.details,
    batch: row.batch
      ? {
          id: row.batch.id,
          name: row.batch.name,
          semesterCode: semester ? semesterCode(semester.yearLevel, semester.term) : null,
        }
      : null,
    section: row.section,
    course: row.offering
      ? {
          offeringId: row.offering.id,
          code: row.offering.course.code,
          title: row.offering.course.title,
        }
      : null,
    reservedBy: row.reservedBy,
    createdAt: row.createdAt.toISOString(),
    status: row.status,
    releasedAt: row.releasedAt?.toISOString() ?? null,
    releasedBy: row.releasedBy,
    releaseReason: row.releaseReason,
    canRelease:
      row.status === 'ACTIVE' && row.endsAt > new Date() && (await mayRelease(actor, row)),
  };
}

/** Active reservations matching a filter, in time order, as the actor sees them. */
export async function findReservations(actor: Actor, where: Prisma.RoomReservationWhereInput) {
  const rows = await prisma.roomReservation.findMany({
    where: { status: 'ACTIVE', ...where },
    include: reservationInclude,
    orderBy: [{ startsAt: 'asc' }, { room: { code: 'asc' } }],
  });
  return Promise.all(rows.map((row) => toReservation(actor, row)));
}

export async function listReservations(
  actor: Actor,
  query: z.output<typeof reservationListQuerySchema>,
): Promise<ReservationList> {
  const now = new Date();
  const where: Prisma.RoomReservationWhereInput[] = [];
  if (query.roomId) where.push({ roomId: query.roomId });
  if (query.view === 'upcoming') where.push({ status: 'ACTIVE', endsAt: { gt: now } });
  else where.push({ OR: [{ status: 'RELEASED' }, { endsAt: { lte: now } }] });
  if (query.mine) {
    const batchIds: string[] = [];
    if (actor.studentProfileId) {
      const profile = await prisma.studentProfile.findUnique({
        where: { id: actor.studentProfileId },
        select: { batchId: true },
      });
      if (profile) batchIds.push(profile.batchId);
    }
    where.push({ OR: [{ reservedById: actor.userId }, { batchId: { in: batchIds } }] });
  }
  const rows = await prisma.roomReservation.findMany({
    where: { AND: where },
    include: reservationInclude,
    orderBy: query.view === 'upcoming' ? [{ startsAt: 'asc' }] : [{ startsAt: 'desc' }],
    take: query.view === 'upcoming' ? 500 : 100,
  });
  return { items: await Promise.all(rows.map((row) => toReservation(actor, row))) };
}

// ───────────────────────────── What can be reserved ─────────────────────────────

/** Batches the actor may reserve extra classes for, with their current courses. */
async function reservableBatches(actor: Actor) {
  let batchWhere: Prisma.BatchWhereInput;
  if (actor.isAdmin) {
    batchWhere = { semesters: { some: { status: { in: [...CURRENT] } } } };
  } else if (actor.studentProfileId) {
    batchWhere = {
      classRepresentatives: { some: { studentId: actor.studentProfileId, revokedAt: null } },
    };
  } else {
    return [];
  }
  const [home, batches] = await Promise.all([
    homeDepartmentCode(),
    prisma.batch.findMany({
      where: batchWhere,
      select: {
        id: true,
        name: true,
        department: { select: { code: true } },
        students: {
          where: { section: { not: null } },
          distinct: ['section'],
          select: { section: true },
        },
        semesters: {
          where: { status: { in: [...CURRENT] } },
          select: {
            yearLevel: true,
            term: true,
            offerings: {
              select: {
                id: true,
                section: true,
                course: { select: { code: true, title: true } },
                routineEntries: { select: { section: true } },
              },
            },
          },
        },
      },
    }),
  ]);
  return batches
    .map((batch) => {
      const semester = batch.semesters[0];
      const offerings = semester?.offerings ?? [];
      const sections = new Set<string>();
      for (const s of batch.students) if (s.section) sections.add(s.section);
      for (const o of offerings) {
        if (o.section) sections.add(o.section);
        for (const e of o.routineEntries) if (e.section) sections.add(e.section);
      }
      return {
        id: batch.id,
        name: batch.name,
        isHome: batch.department.code === home,
        semesterCode: semester ? semesterCode(semester.yearLevel, semester.term) : null,
        sections: [...sections].sort(),
        offerings: offerings
          .map((o) => ({
            id: o.id,
            code: o.course.code,
            title: o.course.title,
            section: o.section,
          }))
          .sort((a, b) => a.code.localeCompare(b.code)),
      };
    })
    .sort((a, b) => Number(b.isHome) - Number(a.isHome) || a.name.localeCompare(b.name))
    .map(({ isHome: _isHome, ...rest }) => rest);
}

export async function getReservationOptions(actor: Actor): Promise<ReservationOptions> {
  const [settings, batches] = await Promise.all([getRoutineSettings(), reservableBatches(actor)]);
  return {
    today: localToday(),
    official: actor.isAdmin,
    batches,
    periods: settings.periods,
    workingDays: settings.workingDays,
  };
}

// ───────────────────────────── Telling the batch ─────────────────────────────

/**
 * An extra class concerns the batch's students (in its section) and, when a
 * course is named, its teachers: they hear when it is booked and when it is
 * called off (important priority, PRD section 41).
 */
async function notifyExtraClass(
  tx: Db,
  actor: Actor,
  row: {
    id: string;
    purpose: string;
    batchId: string | null;
    section: string;
    offeringId: string | null;
    reservedById: string;
    title: string;
    date: Date;
    startsAt: Date;
    endsAt: Date;
    room: { code: string };
  },
  event: 'booked' | 'released',
  reason: string | null,
): Promise<PendingDelivery | null> {
  if (row.purpose !== 'CLASS' || !row.batchId) return null;
  const [students, teachers] = await Promise.all([
    batchStudents(tx, row.batchId, row.section),
    row.offeringId ? offeringTeachers(tx, row.offeringId) : Promise.resolve([]),
  ]);
  const place = friendlyPlace(row.date, row.startsAt, row.endsAt, row.room, null);
  const audience = [...students, ...teachers, ...(event === 'released' ? [row.reservedById] : [])];
  return createNotifications(tx, {
    type: event === 'booked' ? 'room.extra_class' : 'room.extra_class_released',
    priority: 'IMPORTANT',
    title:
      event === 'booked' ? `Extra class: ${row.title}` : `Extra class called off: ${row.title}`,
    body:
      event === 'booked'
        ? `${place}${row.section ? ` (section ${row.section})` : ''}.`
        : `${place} is no longer reserved.${reason ? ` Reason: ${reason}` : ''}`,
    link: '/reservations',
    eventKey: `reservation:${row.id}:${event}`,
    recipients: except(audience, actor.userId),
  });
}

// ───────────────────────────── Reserving ─────────────────────────────

const span = (date: string, startsAt: Date, endsAt: Date) =>
  `${formatClock(minuteOfDay(date, startsAt))}–${formatClock(minuteOfDay(date, endsAt))}`;

const sectionsMeet = (a: string, b: string) => a === '' || b === '' || a === b;

function invalid(path: string, message: string): never {
  throw AppError.badRequest(message, [{ path, message }]);
}

/** The rules of time and authority; returns what the reservation will be. */
async function checkRequest(
  db: Db,
  actor: Actor,
  input: z.output<typeof createReservationRequestSchema>,
) {
  const room = await db.room.findUnique({ where: { id: input.roomId } });
  if (!room || !room.isActive)
    invalid('roomId', 'That room does not exist or is no longer in use.');

  const isClass = input.purpose === 'CLASS';
  const batchId = input.batchId ?? null;
  if (isClass && !batchId) invalid('batchId', 'Choose the batch the extra class is for.');
  if (isClass) {
    if (!(await can(actor, 'room.reserve.class', { batchId: batchId! }))) {
      throw AppError.forbidden(
        'Only the Class Representatives of a batch can reserve rooms for it.',
      );
    }
  } else if (!(await can(actor, 'room.reserve.official'))) {
    throw AppError.forbidden('Only administrators can make official reservations.');
  }
  const official = actor.isAdmin;

  let batch: { id: string; name: string } | null = null;
  if (batchId) {
    batch = await db.batch.findUnique({ where: { id: batchId }, select: { id: true, name: true } });
    if (!batch) invalid('batchId', 'That batch does not exist.');
  }
  if (input.offeringId) {
    const offering = await db.courseOffering.findUnique({
      where: { id: input.offeringId },
      select: { semester: { select: { batchId: true, status: true } } },
    });
    if (
      !offering ||
      offering.semester.batchId !== batchId ||
      !CURRENT.includes(offering.semester.status as never)
    ) {
      invalid('offeringId', "Choose one of the batch's current courses.");
    }
  }
  if (input.section && !batchId) invalid('section', 'A section needs a batch.');

  // When.
  const now = departmentNow();
  const startMinute = toMinutes(input.start);
  const endMinute = toMinutes(input.end);
  if (input.date < now.date || (input.date === now.date && startMinute <= now.minute)) {
    invalid('start', 'That time has already passed.');
  }
  if (official) {
    if (input.date > addDays(now.date, RESERVATION_RULES.officialMaxDaysAhead)) {
      invalid('date', 'Reservations can be made up to a year ahead.');
    }
    if (
      startMinute < toMinutes(RESERVATION_RULES.officialDayStart) ||
      endMinute > toMinutes(RESERVATION_RULES.officialDayEnd)
    ) {
      invalid('start', 'Rooms can be reserved between 7:00 AM and 10:00 PM.');
    }
  } else {
    const settings = await getRoutineSettings(db);
    if (input.date > addDays(now.date, RESERVATION_RULES.classMaxDaysAhead)) {
      invalid(
        'date',
        `A room can be reserved up to ${RESERVATION_RULES.classMaxDaysAhead} days ahead.`,
      );
    }
    if (!settings.workingDays.includes(WEEK_DAYS[weekdayOf(input.date)]!)) {
      invalid('date', 'Extra classes are on working days.');
    }
    const dayStart = Math.min(...settings.periods.map((p) => toMinutes(p.start)));
    const dayEnd = Math.max(...settings.periods.map((p) => toMinutes(p.end)));
    if (startMinute < dayStart || endMinute > dayEnd) {
      invalid(
        'start',
        `Extra classes are within class hours, ${formatClock(dayStart)}–${formatClock(dayEnd)}.`,
      );
    }
    if (endMinute - startMinute > RESERVATION_RULES.classMaxMinutes) {
      invalid(
        'end',
        `A room can be reserved for at most ${RESERVATION_RULES.classMaxMinutes / 60} hours at a time.`,
      );
    }
    const held = await db.roomReservation.count({
      where: { batchId: batchId!, status: 'ACTIVE', isOfficial: false, endsAt: { gt: new Date() } },
    });
    if (held >= RESERVATION_RULES.classMaxActivePerBatch) {
      throw AppError.conflict(
        `${batch!.name} already holds ${held} upcoming room reservations. Release one you no longer need first.`,
        'RESERVATION_LIMIT',
      );
    }
  }

  return {
    room,
    batch,
    official,
    startsAt: zonedInstant(input.date, startMinute),
    endsAt: zonedInstant(input.date, endMinute),
  };
}

/** Everything in the way: what holds the room, and (for an extra class) what the students already have. */
async function findClashes(
  db: Db,
  actor: Actor,
  input: { roomId: string; date: string; batchId: string | null; section: string },
  startsAt: Date,
  endsAt: Date,
  roomCode: string,
) {
  const clashes: (ReservationClash & { reservationId: string | null })[] = [];
  const bookings = await db.roomBooking.findMany({
    where: { roomId: input.roomId, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
    include: {
      classSession: {
        select: {
          section: true,
          offering: {
            select: {
              course: { select: { code: true } },
              semester: {
                select: { yearLevel: true, term: true, batch: { select: { name: true } } },
              },
            },
          },
        },
      },
      reservation: { select: { id: true, title: true, purpose: true, isOfficial: true } },
    },
    orderBy: { startsAt: 'asc' },
  });
  for (const booking of bookings) {
    const when = span(input.date, booking.startsAt, booking.endsAt);
    if (booking.classSession) {
      const { offering, section } = booking.classSession;
      const s = offering.semester;
      clashes.push({
        kind: 'CLASS',
        reservationId: null,
        overridable: false,
        message: `${roomName(roomCode)} is already occupied from ${when} by ${offering.course.code}${section ? ` (section ${section})` : ''}, ${s.batch.name} ${semesterCode(s.yearLevel, s.term).replace('-', '/')}.`,
      });
    } else if (booking.reservation) {
      const r = booking.reservation;
      clashes.push({
        kind: 'RESERVATION',
        reservationId: r.id,
        overridable: actor.isAdmin && !r.isOfficial,
        message: `${roomName(roomCode)} is reserved from ${when} for ${r.title} (${RESERVATION_PURPOSE_LABELS[r.purpose]}).`,
      });
    }
  }

  if (input.batchId) {
    // The students cannot be in two places at once.
    const sessions = await db.classSession.findMany({
      where: {
        status: 'SCHEDULED',
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        offering: { semester: { batchId: input.batchId } },
      },
      select: {
        section: true,
        startsAt: true,
        endsAt: true,
        room: { select: { code: true } },
        location: true,
        offering: { select: { course: { select: { code: true } } } },
      },
    });
    for (const s of sessions.filter((s) => sectionsMeet(s.section, input.section))) {
      clashes.push({
        kind: 'BATCH',
        reservationId: null,
        overridable: false,
        message: `The students have ${s.offering.course.code}${s.section ? ` (section ${s.section})` : ''} from ${span(input.date, s.startsAt, s.endsAt)}${s.room ? ` in ${roomName(s.room.code)}` : s.location ? ` at ${s.location}` : ''}.`,
      });
    }
    const others = await db.roomReservation.findMany({
      where: {
        batchId: input.batchId,
        status: 'ACTIVE',
        roomId: { not: input.roomId },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      include: { room: { select: { code: true } } },
    });
    for (const r of others.filter((r) => sectionsMeet(r.section, input.section))) {
      clashes.push({
        kind: 'BATCH',
        reservationId: r.id,
        overridable: false,
        message: `The students already have ${roomName(r.room.code)} reserved from ${span(input.date, r.startsAt, r.endsAt)} for ${r.title}.`,
      });
    }
  }
  return clashes;
}

function unavailable(clashes: ReservationClash[]) {
  const first = clashes[0]!;
  return AppError.conflict(
    clashes.length === 1 ? first.message : `${first.message} (and ${clashes.length - 1} more)`,
    'ROOM_UNAVAILABLE',
    clashes.map(({ kind, message, overridable }) => ({ kind, message, overridable })),
  );
}

/** Serialises room writes (shared with the routine), so a check and its insert cannot interleave. */
async function lockRooms(db: Db) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('damp.routine'))`;
}

export async function createReservation(
  actor: Actor,
  body: CreateReservationRequest,
  audit: AuditActor,
): Promise<Reservation> {
  const input = createReservationRequestSchema.parse(body);
  try {
    const { id, pending } = await prisma.$transaction(async (tx) => {
      const pending: PendingDelivery[] = [];
      await lockRooms(tx);
      const checked = await checkRequest(tx, actor, input);
      const clashes = await findClashes(
        tx,
        actor,
        {
          roomId: input.roomId,
          date: input.date,
          batchId: checked.batch?.id ?? null,
          section: input.section,
        },
        checked.startsAt,
        checked.endsAt,
        checked.room.code,
      );
      const blocking = clashes.filter((c) => !(c.overridable && input.override));
      if (blocking.length > 0) throw unavailable(blocking);

      // An administrator's reservation pushes class reservations aside.
      const when = `${input.date}, ${input.start}–${input.end}`;
      for (const clash of clashes.filter((c) => c.overridable)) {
        const released = await tx.roomReservation.update({
          where: { id: clash.reservationId! },
          data: {
            status: 'RELEASED',
            releasedAt: new Date(),
            releasedById: actor.userId,
            releaseReason: `Replaced by an official reservation: ${input.title}.`,
          },
        });
        await recordAudit(tx, {
          ...audit,
          action: 'room.released',
          entityType: 'RoomReservation',
          entityId: released.id,
          batchId: released.batchId,
          offeringId: released.offeringId,
          summary: `Released ${checked.room.code} (${released.title}) for an official reservation: ${input.title}.`,
          before: { status: 'ACTIVE' },
          after: { status: 'RELEASED', reason: released.releaseReason },
        });
        const told = await notifyExtraClass(
          tx,
          actor,
          { ...released, room: checked.room },
          'released',
          released.releaseReason,
        );
        if (told) pending.push(told);
      }

      const created = await tx.roomReservation.create({
        data: {
          roomId: input.roomId,
          date: new Date(`${input.date}T00:00:00Z`),
          startsAt: checked.startsAt,
          endsAt: checked.endsAt,
          purpose: input.purpose,
          isOfficial: checked.official,
          title: input.title,
          details: input.details,
          batchId: checked.batch?.id ?? null,
          section: input.section,
          offeringId: input.offeringId ?? null,
          reservedById: actor.userId,
        },
      });
      await recordAudit(tx, {
        ...audit,
        action: 'room.reserved',
        entityType: 'RoomReservation',
        entityId: created.id,
        batchId: created.batchId,
        offeringId: created.offeringId,
        summary: `Reserved ${roomName(checked.room.code)} on ${when} for ${input.title}${checked.official ? ' (official)' : ''}.`,
        after: {
          room: checked.room.code,
          date: input.date,
          start: input.start,
          end: input.end,
          purpose: input.purpose,
          title: input.title,
          batch: checked.batch?.name ?? null,
          section: input.section,
        },
      });
      const told = await notifyExtraClass(
        tx,
        actor,
        { ...created, room: checked.room },
        'booked',
        null,
      );
      if (told) pending.push(told);
      return { id: created.id, pending };
    });
    await deliver(pending);
    const row = await prisma.roomReservation.findUniqueOrThrow({
      where: { id },
      include: reservationInclude,
    });
    return toReservation(actor, row);
  } catch (error) {
    // Something took the room between the check and the insert (only possible
    // for a writer that skips the lock); the database refused the overlap.
    if (isRoomOverlap(error)) {
      throw AppError.conflict(
        'Room unavailable: it was taken a moment ago. Check the room again and pick another time or room.',
        'ROOM_UNAVAILABLE',
      );
    }
    throw error;
  }
}

// ───────────────────────────── Releasing ─────────────────────────────

export async function releaseReservation(
  actor: Actor,
  id: string,
  body: ReleaseReservationRequest,
  audit: AuditActor,
): Promise<Reservation> {
  const input = releaseReservationRequestSchema.parse(body);
  const pending = await prisma.$transaction(async (tx) => {
    await lockRooms(tx);
    const row = await tx.roomReservation.findUnique({
      where: { id },
      include: { room: { select: { code: true } } },
    });
    if (!row) throw AppError.notFound('That reservation does not exist.');
    if (!(await mayRelease(actor, row))) {
      throw AppError.forbidden(
        row.isOfficial
          ? 'Only administrators can release an official reservation.'
          : 'Only the person who reserved the room, a CR of the batch or an administrator can release it.',
      );
    }
    if (row.status === 'RELEASED') {
      throw AppError.conflict('This reservation has already been released.', 'ALREADY_RELEASED');
    }
    if (row.endsAt <= new Date()) {
      throw AppError.conflict('This reservation is already over.', 'RESERVATION_OVER');
    }
    await tx.roomReservation.update({
      where: { id },
      data: {
        status: 'RELEASED',
        releasedAt: new Date(),
        releasedById: actor.userId,
        releaseReason: input.reason,
      },
    });
    const date = fromDate(row.date)!;
    await recordAudit(tx, {
      ...audit,
      action: 'room.released',
      entityType: 'RoomReservation',
      entityId: id,
      batchId: row.batchId,
      offeringId: row.offeringId,
      summary: `Released ${roomName(row.room.code)} on ${date}, ${span(date, row.startsAt, row.endsAt)} (${row.title}).`,
      before: { status: 'ACTIVE' },
      after: { status: 'RELEASED', reason: input.reason },
    });
    return notifyExtraClass(tx, actor, row, 'released', input.reason);
  });
  if (pending) await deliver([pending]);
  const row = await prisma.roomReservation.findUniqueOrThrow({
    where: { id },
    include: reservationInclude,
  });
  return toReservation(actor, row);
}
