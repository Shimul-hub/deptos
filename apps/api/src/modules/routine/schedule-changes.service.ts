// Changes to single dated classes (PRD section 8).
//
//   1. The CR agrees the change with the teacher (outside this system).
//   2. They pick the class and the new time and room.
//   3. The system checks the room, the teachers and the students; it checks
//      again at confirmation, under the same lock as every other room write,
//      and the database refuses a double-booked room whatever happens.
//   4. The class moves; its original time and room are kept on the class and
//      every change is recorded in schedule_changes and the audit log.
//
// Who: the course's teachers, the batch's Class Representatives and
// administrators (permission "schedule.change"). Administrators may also
// move classes outside class hours and onto non-working days. Nobody can
// take a room someone has reserved: official reservations outrank class
// changes (PRD section 11).
import {
  RESERVATION_PURPOSE_LABELS,
  SCHEDULE_CHANGE_RULES,
  WEEK_DAYS,
  cancelSessionRequestSchema,
  formatClock,
  moveSessionRequestSchema,
  restoreSessionRequestSchema,
  roomName,
  semesterCode,
  toMinutes,
  type CancelSessionRequest,
  type ClassSession,
  type MoveSessionRequest,
  type RestoreSessionRequest,
  type ScheduleChange,
  type ScheduleChangesOverview,
  type ScheduleCheck,
  type ScheduleClash,
  type SessionDetail,
  addDays,
  departmentNow,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import type { Actor } from '../../lib/permissions/actor';
import { can } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';
import { localToday, minuteOfDay, weekdayOf, zonedInstant } from '../../lib/time';
import { isRoomOverlap } from '../../middleware/error-handler';
import { fromDate } from '../academics/structure.service';
import { classAudience, except } from '../notifications/audiences';
import { friendlyPlace } from '../notifications/format';
import { createNotifications, deliver } from '../notifications/notifications.service';
import { getRoutineSettings } from './routine.service';
import {
  changeScopeOf,
  findSessions,
  sessionInclude,
  sessionPlace,
  toSession,
  type SessionRow,
} from './schedule.service';

const CURRENT = ['UPCOMING', 'ACTIVE'] as const;

// ───────────────────────────── History ─────────────────────────────

const changeInclude = {
  fromRoom: { select: { id: true, code: true } },
  toRoom: { select: { id: true, code: true } },
  changedBy: { select: { id: true, fullName: true } },
  session: { select: { section: true } },
  offering: {
    select: {
      course: { select: { code: true, title: true } },
      semester: {
        select: { yearLevel: true, term: true, batch: { select: { id: true, name: true } } },
      },
    },
  },
} satisfies Prisma.ScheduleChangeInclude;

type ChangeRow = Prisma.ScheduleChangeGetPayload<{ include: typeof changeInclude }>;

function toChange(row: ChangeRow): ScheduleChange {
  const semester = row.offering.semester;
  return {
    id: row.id,
    kind: row.kind,
    sessionId: row.sessionId,
    course: row.offering.course,
    section: row.session.section,
    batch: {
      id: semester.batch.id,
      name: semester.batch.name,
      semesterCode: semesterCode(semester.yearLevel, semester.term),
    },
    from: sessionPlace(
      row.fromDate,
      row.fromStartsAt,
      row.fromEndsAt,
      row.fromRoom,
      row.fromLocation,
    ),
    to: sessionPlace(row.toDate, row.toStartsAt, row.toEndsAt, row.toRoom, row.toLocation),
    reason: row.reason,
    changedBy: row.changedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

// ───────────────────────────── Reading ─────────────────────────────

async function loadSession(db: Db, id: string): Promise<SessionRow> {
  const row = await db.classSession.findUnique({ where: { id }, include: sessionInclude });
  if (!row) throw AppError.notFound('That class does not exist.');
  return row;
}

async function assertMayChange(actor: Actor, row: SessionRow) {
  if (!(await can(actor, 'schedule.change', { offeringId: row.offeringId }))) {
    throw AppError.forbidden(
      "Only the course's teachers, the batch's Class Representatives and administrators can change a class.",
    );
  }
}

export async function getSessionDetail(actor: Actor, id: string): Promise<SessionDetail> {
  const row = await loadSession(prisma, id);
  // Anyone signed in can read the routine; the history comes with it.
  const [scope, settings, semester, history] = await Promise.all([
    changeScopeOf(actor),
    getRoutineSettings(),
    prisma.semester.findFirstOrThrow({
      where: { offerings: { some: { id: row.offeringId } } },
      select: { startDate: true, endDate: true },
    }),
    prisma.scheduleChange.findMany({
      where: { sessionId: id },
      include: changeInclude,
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  return {
    today: localToday(),
    session: toSession(row, scope),
    history: history.map(toChange),
    official: actor.isAdmin,
    semester: { startDate: fromDate(semester.startDate), endDate: fromDate(semester.endDate) },
    periods: settings.periods,
    workingDays: settings.workingDays,
  };
}

/** Upcoming classes the person can change (two weeks), and recent changes to their classes. */
export async function getChangesOverview(actor: Actor): Promise<ScheduleChangesOverview> {
  const today = localToday();
  const to = addDays(today, 13);
  // The list is of the person's own classes; administrators change any other
  // class from the department routine.
  const [scope, own] = await Promise.all([
    changeScopeOf(actor),
    changeScopeOf(actor, { ownOnly: true }),
  ]);
  const range = { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) };

  // Whose classes: theirs to change, or (for students) their own batch's.
  const mine: Prisma.ClassSessionWhereInput[] = [];
  if (own.offeringIds.size > 0) mine.push({ offeringId: { in: [...own.offeringIds] } });
  if (own.batchIds.size > 0) {
    mine.push({ offering: { semester: { batchId: { in: [...own.batchIds] } } } });
  }
  let studentBatch: string | null = null;
  if (actor.studentProfileId) {
    const profile = await prisma.studentProfile.findUnique({
      where: { id: actor.studentProfileId },
      select: { batchId: true },
    });
    studentBatch = profile?.batchId ?? null;
  }

  const changeable =
    mine.length > 0
      ? (await findSessions({ date: range, OR: mine, startsAt: { gt: new Date() } }, scope)).filter(
          (s) => s.canChange,
        )
      : [];

  const historyWhere: Prisma.ScheduleChangeWhereInput = scope.all
    ? {}
    : {
        OR: [
          ...(scope.offeringIds.size > 0 ? [{ offeringId: { in: [...scope.offeringIds] } }] : []),
          ...[...scope.batchIds, ...(studentBatch ? [studentBatch] : [])].map((batchId) => ({
            offering: { semester: { batchId } },
          })),
          { changedById: actor.userId },
        ],
      };
  const recent = await prisma.scheduleChange.findMany({
    where: historyWhere,
    include: changeInclude,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return { today, from: today, to, changeable, recent: recent.map(toChange) };
}

// ───────────────────────────── Checking ─────────────────────────────

const span = (date: string, startsAt: Date, endsAt: Date) =>
  `${formatClock(minuteOfDay(date, startsAt))}–${formatClock(minuteOfDay(date, endsAt))}`;
const sectionsMeet = (a: string, b: string) => a === '' || b === '' || a === b;

function invalid(path: string, message: string): never {
  throw AppError.badRequest(message, [{ path, message }]);
}

/** The teachers who take a class: those chosen for the weekly class, else all of the course's. */
async function teachersOf(db: Db, sessionId: string) {
  const row = await db.classSession.findUniqueOrThrow({
    where: { id: sessionId },
    select: {
      routineEntry: { select: { teachers: { select: { teacherId: true } } } },
      offering: { select: { teachers: { select: { teacherId: true } } } },
    },
  });
  const chosen = row.routineEntry?.teachers ?? [];
  return new Set((chosen.length > 0 ? chosen : row.offering.teachers).map((t) => t.teacherId));
}

interface Target {
  date: string;
  startsAt: Date;
  endsAt: Date;
  roomId: string | null;
}

/** Everything that stands in the way of the class being at the target. */
async function findClashes(db: Db, row: SessionRow, target: Target): Promise<ScheduleClash[]> {
  const clashes: ScheduleClash[] = [];
  const { date, startsAt, endsAt } = target;
  const batchId = row.offering.semester.batchId;

  // The room: classes and reservations alike hold room_bookings.
  if (target.roomId) {
    const bookings = await db.roomBooking.findMany({
      where: {
        roomId: target.roomId,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        OR: [{ classSessionId: null }, { classSessionId: { not: row.id } }],
      },
      include: {
        room: { select: { code: true } },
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
        reservation: { select: { title: true, purpose: true } },
      },
    });
    for (const b of bookings) {
      const when = span(date, b.startsAt, b.endsAt);
      if (b.classSession) {
        const { offering, section } = b.classSession;
        const s = offering.semester;
        clashes.push({
          kind: 'ROOM',
          message: `${roomName(b.room.code)} is already occupied from ${when} by ${offering.course.code}${section ? ` (section ${section})` : ''}, ${s.batch.name} ${semesterCode(s.yearLevel, s.term).replace('-', '/')}.`,
        });
      } else if (b.reservation) {
        clashes.push({
          kind: 'ROOM',
          message: `${roomName(b.room.code)} is reserved from ${when} for ${b.reservation.title} (${RESERVATION_PURPOSE_LABELS[b.reservation.purpose]}).`,
        });
      }
    }
  }

  // Other classes at that time: the same teachers, or the same students.
  const teachers = await teachersOf(db, row.id);
  // An elective may share its time with the batch's other classes.
  const elective = row.routineEntryId
    ? await db.routineEntry.findFirst({
        where: { id: row.routineEntryId, allowsBatchOverlap: true },
        select: { id: true },
      })
    : null;
  const others = await db.classSession.findMany({
    where: {
      id: { not: row.id },
      status: 'SCHEDULED',
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    select: {
      section: true,
      startsAt: true,
      endsAt: true,
      room: { select: { code: true } },
      location: true,
      routineEntry: {
        select: { allowsBatchOverlap: true, teachers: { select: { teacherId: true } } },
      },
      offering: {
        select: {
          course: { select: { code: true } },
          teachers: {
            select: {
              teacherId: true,
              teacher: { select: { initials: true, user: { select: { fullName: true } } } },
            },
          },
          semester: {
            select: {
              batchId: true,
              yearLevel: true,
              term: true,
              batch: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  for (const other of others) {
    const when = span(date, other.startsAt, other.endsAt);
    const s = other.offering.semester;
    const what = `${other.offering.course.code}${other.section ? ` (section ${other.section})` : ''}, ${s.batch.name} ${semesterCode(s.yearLevel, s.term).replace('-', '/')}`;
    const chosen = other.routineEntry?.teachers ?? [];
    const otherTeachers =
      chosen.length > 0
        ? chosen.map((t) => t.teacherId)
        : other.offering.teachers.map((t) => t.teacherId);
    const shared = otherTeachers.find((id) => teachers.has(id));
    if (shared) {
      const teacher = other.offering.teachers.find((t) => t.teacherId === shared)?.teacher;
      clashes.push({
        kind: 'TEACHER',
        message: `${teacher?.initials ?? teacher?.user.fullName ?? 'A teacher of the course'} teaches ${what} from ${when}.`,
      });
    }
    if (
      s.batchId === batchId &&
      sectionsMeet(other.section, row.section) &&
      !elective &&
      !other.routineEntry?.allowsBatchOverlap
    ) {
      clashes.push({
        kind: 'BATCH',
        message: `The students have ${what} from ${when}${other.room ? ` in ${roomName(other.room.code)}` : other.location ? ` at ${other.location}` : ''}.`,
      });
    }
  }

  // Extra classes the batch has reserved rooms for.
  const reserved = await db.roomReservation.findMany({
    where: {
      batchId,
      status: 'ACTIVE',
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
      ...(target.roomId ? { roomId: { not: target.roomId } } : {}),
    },
    include: { room: { select: { code: true } } },
  });
  for (const r of reserved.filter((r) => sectionsMeet(r.section, row.section))) {
    clashes.push({
      kind: 'BATCH',
      message: `The students have ${roomName(r.room.code)} reserved from ${span(date, r.startsAt, r.endsAt)} for ${r.title}.`,
    });
  }

  // The same weekly class cannot meet twice on one day.
  if (row.routineEntryId && date !== fromDate(row.date)) {
    const twin = await db.classSession.findFirst({
      where: {
        routineEntryId: row.routineEntryId,
        date: new Date(`${date}T00:00:00Z`),
        id: { not: row.id },
      },
      select: { id: true },
    });
    if (twin) {
      clashes.push({
        kind: 'SAME_CLASS',
        message: `${row.offering.course.code} already meets on ${date}. Choose another day, or move that class instead.`,
      });
    }
  }
  return clashes;
}

/** Checks the request against the rules of time and place; returns the target. */
async function checkMove(
  db: Db,
  actor: Actor,
  row: SessionRow,
  input: ReturnType<typeof moveSessionRequestSchema.parse>,
): Promise<Target> {
  if (row.status !== 'SCHEDULED') {
    throw AppError.conflict(
      'A cancelled class cannot be moved. Restore it first.',
      'SESSION_CANCELLED',
    );
  }
  const now = departmentNow();
  if (row.startsAt <= new Date()) {
    throw AppError.conflict(
      'This class has already started, so it can no longer be changed.',
      'SESSION_STARTED',
    );
  }
  const startMinute = toMinutes(input.start);
  const endMinute = toMinutes(input.end);
  if (input.date < now.date || (input.date === now.date && startMinute <= now.minute)) {
    invalid('start', 'That time has already passed.');
  }
  const semester = await db.semester.findFirstOrThrow({
    where: { offerings: { some: { id: row.offeringId } } },
    select: { startDate: true, endDate: true, status: true },
  });
  if (!CURRENT.includes(semester.status as never)) {
    throw AppError.conflict(
      'The semester is over, so its classes can no longer be changed.',
      'SEMESTER_CLOSED',
    );
  }
  const first = fromDate(semester.startDate);
  const last = fromDate(semester.endDate);
  if ((first && input.date < first) || (last && input.date > last)) {
    invalid(
      'date',
      `Choose a day within the semester${first && last ? ` (${first} to ${last})` : ''}.`,
    );
  }
  if (endMinute - startMinute > SCHEDULE_CHANGE_RULES.maxMinutes) {
    invalid('end', `A class can be at most ${SCHEDULE_CHANGE_RULES.maxMinutes / 60} hours long.`);
  }
  if (actor.isAdmin) {
    if (
      startMinute < toMinutes(SCHEDULE_CHANGE_RULES.officialDayStart) ||
      endMinute > toMinutes(SCHEDULE_CHANGE_RULES.officialDayEnd)
    ) {
      invalid('start', 'Classes can be held between 7:00 AM and 10:00 PM.');
    }
  } else {
    const settings = await getRoutineSettings(db);
    if (!settings.workingDays.includes(WEEK_DAYS[weekdayOf(input.date)]!)) {
      invalid('date', 'Choose a working day.');
    }
    const dayStart = Math.min(...settings.periods.map((p) => toMinutes(p.start)));
    const dayEnd = Math.max(...settings.periods.map((p) => toMinutes(p.end)));
    if (startMinute < dayStart || endMinute > dayEnd) {
      invalid(
        'start',
        `Choose a time within class hours, ${formatClock(dayStart)}–${formatClock(dayEnd)}.`,
      );
    }
  }
  if (input.roomId) {
    const room = await db.room.findUnique({ where: { id: input.roomId } });
    if (!room || !room.isActive)
      invalid('roomId', 'That room does not exist or is no longer in use.');
  }
  return {
    date: input.date,
    startsAt: zonedInstant(input.date, startMinute),
    endsAt: zonedInstant(input.date, endMinute),
    roomId: input.roomId,
  };
}

/** Serialises every write that places classes or rooms (shared with the routine and reservations). */
async function lockRooms(db: Db) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('damp.routine'))`;
}

function conflict(clashes: ScheduleClash[]) {
  const first = clashes[0]!;
  return AppError.conflict(
    clashes.length === 1 ? first.message : `${first.message} (and ${clashes.length - 1} more)`,
    'SCHEDULE_CONFLICT',
    clashes,
  );
}

/** "Can the class go there?" — the same checks as the move, without moving it. */
export async function checkSessionMove(
  actor: Actor,
  id: string,
  body: MoveSessionRequest,
): Promise<ScheduleCheck> {
  const input = moveSessionRequestSchema.parse(body);
  const row = await loadSession(prisma, id);
  await assertMayChange(actor, row);
  const target = await checkMove(prisma, actor, row, input);
  const clashes = await findClashes(prisma, row, target);
  return { ok: clashes.length === 0, clashes };
}

// ───────────────────────────── Changing ─────────────────────────────

const describePlace = (
  date: string,
  startsAt: Date,
  endsAt: Date,
  room: { code: string } | null,
  location: string | null,
) =>
  `${date} ${span(date, startsAt, endsAt)}${room ? `, ${roomName(room.code)}` : location ? `, ${location}` : ''}`;

/**
 * Tells the class's students and teachers (PRD section 8, step 9: "students
 * and teacher receive an immediate notification"). Critical priority, as PRD
 * section 41 asks for a class moved, cancelled or its room changed.
 */
async function notifyChange(
  tx: Db,
  actor: Actor,
  row: SessionRow,
  change: { id: string; kind: 'MOVED' | 'CANCELLED' | 'RESTORED'; reason: string | null },
  after?: {
    date: Date;
    startsAt: Date;
    endsAt: Date;
    room: { code: string } | null;
    location: string | null;
  },
) {
  const course = `${row.offering.course.code}${row.section ? ` (section ${row.section})` : ''}`;
  const before = friendlyPlace(row.date, row.startsAt, row.endsAt, row.room, row.location);
  const reason = change.reason ? ` Reason: ${change.reason}` : '';
  let type: string;
  let title: string;
  let body: string;
  if (change.kind === 'MOVED' && after) {
    const sameTime =
      after.date.getTime() === row.date.getTime() &&
      after.startsAt.getTime() === row.startsAt.getTime() &&
      after.endsAt.getTime() === row.endsAt.getTime();
    const where = after.room ? roomName(after.room.code) : (after.location ?? 'no room');
    if (sameTime) {
      type = 'class.room_changed';
      title = `${course}: room changed to ${where}`;
      body = `${friendlyPlace(after.date, after.startsAt, after.endsAt, after.room, after.location)}. It was in ${row.room ? roomName(row.room.code) : (row.location ?? 'no room')}.${reason}`;
    } else {
      type = 'class.moved';
      title = `${course} moved to ${friendlyPlace(after.date, after.startsAt, after.endsAt, after.room, after.location)}`;
      body = `It was ${before}.${reason}`;
    }
  } else if (change.kind === 'CANCELLED') {
    type = 'class.cancelled';
    title = `${course} cancelled: ${before}`;
    body = change.reason ?? 'The class will not be held.';
  } else {
    type = 'class.restored';
    title = `${course} is on again: ${before}`;
    body = change.reason ?? 'The cancellation was undone; the class will be held.';
  }
  return createNotifications(tx, {
    type,
    priority: 'CRITICAL',
    title,
    body,
    link: `/routine/sessions/${row.id}`,
    eventKey: `schedule-change:${change.id}`,
    recipients: except(await classAudience(tx, row), actor.userId),
  });
}

async function afterChange(actor: Actor, id: string): Promise<ClassSession> {
  const [row, scope] = await Promise.all([loadSession(prisma, id), changeScopeOf(actor)]);
  return toSession(row, scope);
}

/** Runs a change, turning a refused room overlap (a race the lock did not cover) into a clear answer. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isRoomOverlap(error)) {
      throw AppError.conflict(
        'Room unavailable: it was taken a moment ago. Check again and choose another time or room.',
        'SCHEDULE_CONFLICT',
      );
    }
    throw error;
  }
}

export async function moveSession(
  actor: Actor,
  id: string,
  body: MoveSessionRequest,
  audit: AuditActor,
): Promise<ClassSession> {
  const input = moveSessionRequestSchema.parse(body);
  const pending = await guarded(() =>
    prisma.$transaction(async (tx) => {
      await lockRooms(tx);
      const row = await loadSession(tx, id);
      await assertMayChange(actor, row);
      const target = await checkMove(tx, actor, row, input);
      // Checked again now, at confirmation: someone may have taken the room since.
      const clashes = await findClashes(tx, row, target);
      if (clashes.length > 0) throw conflict(clashes);

      const location = input.roomId ? null : input.location;
      const unchanged =
        fromDate(row.date) === target.date &&
        row.startsAt.getTime() === target.startsAt.getTime() &&
        row.endsAt.getTime() === target.endsAt.getTime() &&
        row.roomId === target.roomId &&
        row.location === location;
      if (unchanged) invalid('date', 'That is where the class already is.');

      // The first change keeps the original; moving back to it forgets it.
      const backToOriginal =
        row.originalDate !== null &&
        fromDate(row.originalDate) === target.date &&
        row.originalStartsAt!.getTime() === target.startsAt.getTime() &&
        row.originalEndsAt!.getTime() === target.endsAt.getTime() &&
        row.originalRoomId === target.roomId &&
        row.originalLocation === location;
      const original = backToOriginal
        ? {
            originalDate: null,
            originalStartsAt: null,
            originalEndsAt: null,
            originalRoomId: null,
            originalLocation: null,
          }
        : row.originalDate
          ? {}
          : {
              originalDate: row.date,
              originalStartsAt: row.startsAt,
              originalEndsAt: row.endsAt,
              originalRoomId: row.roomId,
              originalLocation: row.location,
            };

      const updated = await tx.classSession.update({
        where: { id },
        data: {
          date: new Date(`${target.date}T00:00:00Z`),
          startsAt: target.startsAt,
          endsAt: target.endsAt,
          roomId: target.roomId,
          location,
          isModified: true,
          ...original,
        },
        include: { room: { select: { code: true } } },
      });
      const change = await tx.scheduleChange.create({
        data: {
          sessionId: id,
          offeringId: row.offeringId,
          kind: 'MOVED',
          fromDate: row.date,
          fromStartsAt: row.startsAt,
          fromEndsAt: row.endsAt,
          fromRoomId: row.roomId,
          fromLocation: row.location,
          toDate: updated.date,
          toStartsAt: updated.startsAt,
          toEndsAt: updated.endsAt,
          toRoomId: updated.roomId,
          toLocation: updated.location,
          reason: input.reason,
          changedById: actor.userId,
        },
      });
      const before = describePlace(
        fromDate(row.date)!,
        row.startsAt,
        row.endsAt,
        row.room,
        row.location,
      );
      const after = describePlace(
        target.date,
        updated.startsAt,
        updated.endsAt,
        updated.room,
        updated.location,
      );
      await recordAudit(tx, {
        ...audit,
        action: 'schedule.class_moved',
        entityType: 'ClassSession',
        entityId: id,
        offeringId: row.offeringId,
        semesterId: row.offering.semester.id,
        batchId: row.offering.semester.batchId,
        summary: `Moved ${row.offering.course.code}${row.section ? ` (section ${row.section})` : ''} from ${before} to ${after}.`,
        reason: input.reason,
        before: { place: before },
        after: { place: after },
      });
      return notifyChange(tx, actor, row, change, updated);
    }),
  );
  await deliver([pending]);
  return afterChange(actor, id);
}

export async function cancelSession(
  actor: Actor,
  id: string,
  body: CancelSessionRequest,
  audit: AuditActor,
): Promise<ClassSession> {
  const input = cancelSessionRequestSchema.parse(body);
  const pending = await prisma.$transaction(async (tx) => {
    await lockRooms(tx);
    const row = await loadSession(tx, id);
    await assertMayChange(actor, row);
    if (row.status === 'CANCELLED') {
      throw AppError.conflict('This class is already cancelled.', 'SESSION_CANCELLED');
    }
    if (row.startsAt <= new Date()) {
      throw AppError.conflict(
        'This class has already started, so it can no longer be changed.',
        'SESSION_STARTED',
      );
    }
    // Cancelling frees the room (the booking goes with the status).
    await tx.classSession.update({
      where: { id },
      data: { status: 'CANCELLED', isModified: true },
    });
    const change = await tx.scheduleChange.create({
      data: {
        sessionId: id,
        offeringId: row.offeringId,
        kind: 'CANCELLED',
        fromDate: row.date,
        fromStartsAt: row.startsAt,
        fromEndsAt: row.endsAt,
        fromRoomId: row.roomId,
        fromLocation: row.location,
        toDate: row.date,
        toStartsAt: row.startsAt,
        toEndsAt: row.endsAt,
        toRoomId: row.roomId,
        toLocation: row.location,
        reason: input.reason,
        changedById: actor.userId,
      },
    });
    const place = describePlace(
      fromDate(row.date)!,
      row.startsAt,
      row.endsAt,
      row.room,
      row.location,
    );
    await recordAudit(tx, {
      ...audit,
      action: 'schedule.class_cancelled',
      entityType: 'ClassSession',
      entityId: id,
      offeringId: row.offeringId,
      semesterId: row.offering.semester.id,
      batchId: row.offering.semester.batchId,
      summary: `Cancelled ${row.offering.course.code}${row.section ? ` (section ${row.section})` : ''} on ${place}.`,
      reason: input.reason,
      before: { status: 'SCHEDULED' },
      after: { status: 'CANCELLED' },
    });
    return notifyChange(tx, actor, row, change);
  });
  await deliver([pending]);
  return afterChange(actor, id);
}

export async function restoreSession(
  actor: Actor,
  id: string,
  body: RestoreSessionRequest,
  audit: AuditActor,
): Promise<ClassSession> {
  const input = restoreSessionRequestSchema.parse(body);
  const pending = await guarded(() =>
    prisma.$transaction(async (tx) => {
      await lockRooms(tx);
      const row = await loadSession(tx, id);
      await assertMayChange(actor, row);
      if (row.status !== 'CANCELLED') {
        throw AppError.conflict('This class is not cancelled.', 'SESSION_SCHEDULED');
      }
      if (row.startsAt <= new Date()) {
        throw AppError.conflict('This class would already have started.', 'SESSION_STARTED');
      }
      // Its room and time may have been taken while it was cancelled.
      const date = fromDate(row.date)!;
      const clashes = await findClashes(tx, row, {
        date,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        roomId: row.roomId,
      });
      if (clashes.length > 0) throw conflict(clashes);
      await tx.classSession.update({ where: { id }, data: { status: 'SCHEDULED' } });
      const change = await tx.scheduleChange.create({
        data: {
          sessionId: id,
          offeringId: row.offeringId,
          kind: 'RESTORED',
          fromDate: row.date,
          fromStartsAt: row.startsAt,
          fromEndsAt: row.endsAt,
          fromRoomId: row.roomId,
          fromLocation: row.location,
          toDate: row.date,
          toStartsAt: row.startsAt,
          toEndsAt: row.endsAt,
          toRoomId: row.roomId,
          toLocation: row.location,
          reason: input.reason,
          changedById: actor.userId,
        },
      });
      const place = describePlace(date, row.startsAt, row.endsAt, row.room, row.location);
      await recordAudit(tx, {
        ...audit,
        action: 'schedule.class_restored',
        entityType: 'ClassSession',
        entityId: id,
        offeringId: row.offeringId,
        semesterId: row.offering.semester.id,
        batchId: row.offering.semester.batchId,
        summary: `Restored ${row.offering.course.code}${row.section ? ` (section ${row.section})` : ''} on ${place}.`,
        reason: input.reason,
        before: { status: 'CANCELLED' },
        after: { status: 'SCHEDULED' },
      });
      return notifyChange(tx, actor, row, change);
    }),
  );
  await deliver([pending]);
  return afterChange(actor, id);
}
