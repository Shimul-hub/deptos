// Reading the routine as people use it (PRD sections 9 and 10): my classes
// today, tomorrow and this week; the whole department on a day; and which
// rooms are free when.
import {
  SCHEDULE_MAX_DAYS,
  WEEK_DAYS,
  addDays,
  fromMinutes,
  semesterCode,
  toMinutes,
  type ClassSession,
  type DepartmentRoutine,
  type MyRoutine,
  type RoomAvailability,
  type RoomBrief,
  type RoomTimetable,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { AppError } from '../../lib/errors';
import type { Actor } from '../../lib/permissions/actor';
import { prisma } from '../../lib/prisma';
import { localToday, minuteOfDay, weekdayOf } from '../../lib/time';
import { fromDate, homeDepartmentCode } from '../academics/structure.service';
import { findReservations } from './reservations.service';
import { naturalCompare } from './rooms.service';
import { entryInclude, getRoutineSettings, toEntry } from './routine.service';

const CURRENT: Prisma.EnumSemesterStatusFilter = { in: ['UPCOMING', 'ACTIVE'] };

// ───────────────────────────── Shared pieces ─────────────────────────────

/** Fills in and checks a date range: by default today and the six days after it. */
export function resolveRange(input: { from?: string; to?: string }, today = localToday()) {
  const from = input.from ?? today;
  const to = input.to ?? addDays(from, 6);
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1) throw AppError.badRequest('The end of the range must not be before its start.');
  if (days > SCHEDULE_MAX_DAYS) {
    throw AppError.badRequest(`Ask for at most ${SCHEDULE_MAX_DAYS} days at a time.`);
  }
  return { from, to };
}

const dateRange = (from: string, to: string) => ({
  gte: new Date(`${from}T00:00:00Z`),
  lte: new Date(`${to}T00:00:00Z`),
});

const teacherBrief = {
  select: { id: true, initials: true, user: { select: { fullName: true } } },
} as const;

export const sessionInclude = {
  room: { select: { id: true, code: true } },
  originalRoom: { select: { id: true, code: true } },
  changes: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      kind: true,
      reason: true,
      createdAt: true,
      changedBy: { select: { fullName: true } },
    },
  },
  routineEntry: { select: { teachers: { select: { teacher: teacherBrief } } } },
  offering: {
    select: {
      course: { select: { code: true, title: true, type: true } },
      teachers: {
        orderBy: [{ isPrimary: 'desc' }, { assignedAt: 'asc' }],
        select: { teacher: teacherBrief },
      },
      semester: {
        select: {
          id: true,
          yearLevel: true,
          term: true,
          batchId: true,
          batch: { select: { name: true, department: { select: { code: true } } } },
        },
      },
    },
  },
} satisfies Prisma.ClassSessionInclude;

export type SessionRow = Prisma.ClassSessionGetPayload<{ include: typeof sessionInclude }>;

/**
 * Which classes a person may move or cancel (permission "schedule.change"):
 * every class for an administrator, the classes of their courses for a
 * teacher, and their batch's classes for a Class Representative.
 */
export interface ChangeScope {
  all: boolean;
  offeringIds: ReadonlySet<string>;
  batchIds: ReadonlySet<string>;
}

export const NO_CHANGES: ChangeScope = { all: false, offeringIds: new Set(), batchIds: new Set() };

export async function changeScopeOf(
  actor: Actor,
  /** Only the person's own classes (as a teacher or CR), even for an administrator. */
  options: { ownOnly?: boolean } = {},
): Promise<ChangeScope> {
  if (actor.isAdmin && !options.ownOnly) {
    return { all: true, offeringIds: new Set(), batchIds: new Set() };
  }
  const [taught, represented] = await Promise.all([
    actor.teacherProfileId
      ? prisma.offeringTeacher.findMany({
          where: { teacherId: actor.teacherProfileId, offering: { semester: { status: CURRENT } } },
          select: { offeringId: true },
        })
      : [],
    actor.studentProfileId
      ? prisma.classRepresentative.findMany({
          where: { studentId: actor.studentProfileId, revokedAt: null },
          select: { batchId: true },
        })
      : [],
  ]);
  return {
    all: false,
    offeringIds: new Set(taught.map((t) => t.offeringId)),
    batchIds: new Set(represented.map((r) => r.batchId)),
  };
}

/** A class can be changed by someone allowed to, until it starts. */
export function canChangeSession(
  scope: ChangeScope,
  row: { offeringId: string; startsAt: Date; offering: { semester: { batchId: string } } },
  now = new Date(),
) {
  return (
    row.startsAt > now &&
    (scope.all ||
      scope.offeringIds.has(row.offeringId) ||
      scope.batchIds.has(row.offering.semester.batchId))
  );
}

const placeOf = (
  date: Date,
  startsAt: Date,
  endsAt: Date,
  room: { id: string; code: string } | null,
  location: string | null,
) => {
  const day = fromDate(date)!;
  return {
    date: day,
    start: fromMinutes(minuteOfDay(day, startsAt)),
    end: fromMinutes(minuteOfDay(day, endsAt)),
    room,
    location,
  };
};
export { placeOf as sessionPlace };

export function toSession(row: SessionRow, scope: ChangeScope = NO_CHANGES): ClassSession {
  const date = fromDate(row.date)!;
  const chosen = row.routineEntry?.teachers ?? [];
  const semester = row.offering.semester;
  return {
    id: row.id,
    date,
    start: fromMinutes(minuteOfDay(date, row.startsAt)),
    end: fromMinutes(minuteOfDay(date, row.endsAt)),
    status: row.status,
    isModified: row.isModified,
    section: row.section,
    offeringId: row.offeringId,
    course: row.offering.course,
    room: row.room,
    location: row.location,
    teachers: (chosen.length > 0 ? chosen : row.offering.teachers).map((t) => ({
      teacherId: t.teacher.id,
      initials: t.teacher.initials,
      fullName: t.teacher.user.fullName,
    })),
    semester: {
      id: semester.id,
      code: semesterCode(semester.yearLevel, semester.term),
      batchId: semester.batchId,
      batchName: semester.batch.name,
      departmentCode: semester.batch.department.code,
    },
    original:
      row.originalDate && row.originalStartsAt && row.originalEndsAt
        ? placeOf(
            row.originalDate,
            row.originalStartsAt,
            row.originalEndsAt,
            row.originalRoom,
            row.originalLocation,
          )
        : null,
    lastChange: row.changes[0]
      ? {
          kind: row.changes[0].kind,
          reason: row.changes[0].reason,
          at: row.changes[0].createdAt.toISOString(),
          by: row.changes[0].changedBy.fullName,
        }
      : null,
    canChange: canChangeSession(scope, row),
  };
}

export async function findSessions(
  where: Prisma.ClassSessionWhereInput,
  scope: ChangeScope = NO_CHANGES,
) {
  const rows = await prisma.classSession.findMany({
    where,
    include: sessionInclude,
    orderBy: [{ startsAt: 'asc' }, { section: 'asc' }],
  });
  return rows.map((row) => toSession(row, scope));
}

async function daySettings(today: string) {
  const settings = await getRoutineSettings();
  return { today, periods: settings.periods, workingDays: settings.workingDays };
}

// ───────────────────────────── My routine ─────────────────────────────

/** Classes a teacher takes: chosen for the weekly class, or all of the course's teachers. */
const taughtBy = (teacherId: string) =>
  ({
    OR: [
      { teachers: { some: { teacherId } } },
      { teachers: { none: {} }, offering: { teachers: { some: { teacherId } } } },
    ],
  }) satisfies Prisma.RoutineEntryWhereInput;

export async function getMyRoutine(
  actor: Actor,
  range: { from?: string; to?: string },
): Promise<MyRoutine> {
  const today = localToday();
  const { from, to } = resolveRange(range, today);
  const [settings, scope] = await Promise.all([daySettings(today), changeScopeOf(actor)]);
  const base = { ...settings, from, to };

  if (actor.isTeacher) {
    const teacherId = actor.teacherProfileId!;
    const [sessions, weekly, semesters] = await Promise.all([
      findSessions(
        {
          date: dateRange(from, to),
          OR: [
            { routineEntry: { is: taughtBy(teacherId) } },
            { routineEntryId: null, offering: { teachers: { some: { teacherId } } } },
          ],
        },
        scope,
      ),
      prisma.routineEntry.findMany({
        where: { ...taughtBy(teacherId), offering: { semester: { status: CURRENT } } },
        include: entryInclude,
        orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
      }),
      prisma.semester.findMany({
        where: { status: CURRENT, offerings: { some: { teachers: { some: { teacherId } } } } },
        include: { batch: { select: { name: true } } },
      }),
    ]);
    return {
      ...base,
      viewer: 'TEACHER',
      section: null,
      semesters: semesters.map(semesterBrief),
      sessions,
      weekly: weekly.map(toEntry),
    };
  }

  if (actor.isStudent) {
    const studentId = actor.studentProfileId!;
    const profile = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: studentId },
      select: { section: true },
    });
    // Without a section on record, both sections' classes are shown.
    const sections = profile.section ? { in: ['', profile.section] } : undefined;
    const enrolled = {
      enrollments: { some: { studentId, status: 'ENROLLED' } },
    } satisfies Prisma.CourseOfferingWhereInput;
    const [sessions, weekly, semesters] = await Promise.all([
      findSessions({ date: dateRange(from, to), section: sections, offering: enrolled }, scope),
      prisma.routineEntry.findMany({
        where: {
          section: sections,
          offering: { ...enrolled, semester: { status: CURRENT } },
        },
        include: entryInclude,
        orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }, { section: 'asc' }],
      }),
      prisma.semester.findMany({
        where: { status: CURRENT, offerings: { some: enrolled } },
        include: { batch: { select: { name: true } } },
      }),
    ]);
    return {
      ...base,
      viewer: 'STUDENT',
      section: profile.section,
      semesters: semesters.map(semesterBrief),
      sessions,
      weekly: weekly.map(toEntry),
    };
  }

  return { ...base, viewer: 'NONE', section: null, semesters: [], sessions: [], weekly: [] };
}

function semesterBrief(s: {
  id: string;
  yearLevel: number;
  term: number;
  status: MyRoutine['semesters'][number]['status'];
  startDate: Date | null;
  endDate: Date | null;
  batch: { name: string };
}) {
  return {
    id: s.id,
    code: semesterCode(s.yearLevel, s.term),
    batchName: s.batch.name,
    status: s.status,
    startDate: fromDate(s.startDate),
    endDate: fromDate(s.endDate),
  };
}

// ───────────────────────────── Department ─────────────────────────────

export async function getDepartmentRoutine(
  actor: Actor,
  input: { from?: string; to?: string; batchId?: string },
): Promise<DepartmentRoutine> {
  const today = localToday();
  const scope = await changeScopeOf(actor);
  const { from, to } = resolveRange({ from: input.from, to: input.to ?? input.from }, today);
  const [settings, home, semesters, sessions] = await Promise.all([
    daySettings(today),
    homeDepartmentCode(),
    prisma.semester.findMany({
      where: { status: CURRENT, batchId: input.batchId },
      select: {
        id: true,
        yearLevel: true,
        term: true,
        batchId: true,
        batch: { select: { name: true, department: { select: { code: true } } } },
      },
    }),
    findSessions(
      {
        date: dateRange(from, to),
        offering: input.batchId ? { semester: { batchId: input.batchId } } : undefined,
      },
      scope,
    ),
  ]);

  const list = semesters
    .map((s) => ({
      id: s.id,
      code: semesterCode(s.yearLevel, s.term),
      batchId: s.batchId,
      batchName: s.batch.name,
      departmentCode: s.batch.department.code,
    }))
    // Home department by year, then the other departments by name.
    .sort(
      (a, b) =>
        Number(a.departmentCode !== home) - Number(b.departmentCode !== home) ||
        a.code.localeCompare(b.code) ||
        a.batchName.localeCompare(b.batchName),
    );
  return { ...settings, from, to, homeDepartmentCode: home, semesters: list, sessions };
}

// ───────────────────────────── Rooms ─────────────────────────────

const roomBriefSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  capacity: true,
  building: true,
} satisfies Prisma.RoomSelect;

/**
 * Whether a room is free at a minute of the day, and for how long that holds:
 * from the end of the class before (or the start of the day) to the start of
 * the next one (or the end of the day).
 */
export function freeWindow(
  /** Classes, and reservations (marked with a purpose). */
  busy: { id: string; start: string; end: string; purpose?: string }[],
  at: number,
  day: { start: number; end: number },
) {
  const intervals = busy
    .map((b) => ({
      id: b.id,
      isReservation: b.purpose !== undefined,
      start: toMinutes(b.start),
      end: toMinutes(b.end),
    }))
    .sort((a, b) => a.start - b.start);
  const current = intervals.find((b) => b.start <= at && at < b.end);
  if (current) {
    // Back-to-back classes keep the room busy; report the whole stretch.
    let until = current.end;
    for (const next of intervals) if (next.start <= until && next.end > until) until = next.end;
    return {
      free: false,
      from: fromMinutes(current.start),
      until: fromMinutes(until),
      sessionId: current.isReservation ? null : current.id,
      reservationId: current.isReservation ? current.id : null,
    };
  }
  const before = intervals.filter((b) => b.end <= at).map((b) => b.end);
  const after = intervals.filter((b) => b.start > at).map((b) => b.start);
  return {
    free: true,
    from: fromMinutes(before.length > 0 ? Math.max(...before) : Math.min(day.start, at)),
    until: fromMinutes(after.length > 0 ? Math.min(...after) : Math.max(day.end, at)),
    sessionId: null,
    reservationId: null,
  };
}

export async function getRoomAvailability(
  actor: Actor,
  input: { date?: string; at?: string },
): Promise<RoomAvailability> {
  const today = localToday();
  const date = input.date ?? today;
  const [settings, rooms, sessions, reservations] = await Promise.all([
    daySettings(today),
    prisma.room.findMany({ where: { isActive: true }, select: roomBriefSelect }),
    findSessions({ date: dateRange(date, date), status: 'SCHEDULED', roomId: { not: null } }),
    findReservations(actor, { date: dateRange(date, date) }),
  ]);
  const day = {
    start: Math.min(...settings.periods.map((p) => toMinutes(p.start))),
    end: Math.max(...settings.periods.map((p) => toMinutes(p.end))),
  };
  const at = input.at ?? null;

  return {
    ...settings,
    date,
    isWorkingDay: settings.workingDays.includes(WEEK_DAYS[weekdayOf(date)]!),
    at,
    rooms: rooms
      .sort((a, b) => naturalCompare(a.code, b.code))
      .map((room) => {
        const busy = sessions.filter((s) => s.room?.id === room.id);
        const reserved = reservations.filter((r) => r.room.id === room.id);
        return {
          room: room satisfies RoomBrief,
          busy,
          reserved,
          atTime: at === null ? null : freeWindow([...busy, ...reserved], toMinutes(at), day),
        };
      }),
  };
}

export async function getRoomTimetable(
  actor: Actor,
  roomId: string,
  range: { from?: string; to?: string },
): Promise<RoomTimetable> {
  const today = localToday();
  const { from, to } = resolveRange(range, today);
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: roomBriefSelect });
  if (!room) throw AppError.notFound('Room not found.');
  const [settings, sessions, reservations] = await Promise.all([
    daySettings(today),
    findSessions({ date: dateRange(from, to), roomId, status: 'SCHEDULED' }),
    findReservations(actor, { date: dateRange(from, to), roomId }),
  ]);
  return { ...settings, room, from, to, sessions, reservations };
}
