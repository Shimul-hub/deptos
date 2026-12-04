// The weekly routine (PRD sections 6, 9 and 10) and the dated class
// sessions generated from it.
import {
  DAY_NAMES,
  WEEK_DAYS,
  addDays,
  formatClock,
  roomName,
  fromMinutes,
  routineSettingsSchema,
  semesterCode,
  toMinutes,
  type RoutineConflict,
  type RoutineEntry,
  type RoutineSemester,
  type RoutineSemesterList,
  type RoutineSettings,
  type SaveRoutineEntryRequest,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { eachDay, localToday, minuteOfDay, weekdayOf, zonedInstant } from '../../lib/time';
import { fromDate, homeDepartmentCode } from '../academics/structure.service';

const CURRENT_STATUSES = ['UPCOMING', 'ACTIVE'] as const;

// ───────────────────────────── Settings ─────────────────────────────

const DEFAULT_SETTINGS: RoutineSettings = {
  workingDays: ['SUN', 'MON', 'TUE', 'WED', 'THU'],
  periods: [{ start: '09:00', end: '16:00', isBreak: false }],
};

export async function getRoutineSettings(db: Db = prisma): Promise<RoutineSettings> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: ['routine.workingDays', 'routine.periods'] } },
  });
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  const parsed = routineSettingsSchema.safeParse({
    workingDays: value('routine.workingDays') ?? DEFAULT_SETTINGS.workingDays,
    periods: value('routine.periods') ?? DEFAULT_SETTINGS.periods,
  });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveRoutineSettings(input: RoutineSettings, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const before = await getRoutineSettings(tx);
    for (const [key, value, description] of [
      ['routine.workingDays', input.workingDays, 'Days on which classes can be scheduled.'],
      [
        'routine.periods',
        input.periods,
        'Class periods of a day, in order. Break periods cannot hold classes.',
      ],
    ] as const) {
      await tx.systemSetting.upsert({
        where: { key },
        update: { value: value as Prisma.InputJsonValue },
        create: { key, value: value as Prisma.InputJsonValue, description },
      });
    }
    await recordAudit(tx, {
      ...audit,
      action: 'routine.settings_updated',
      entityType: 'SystemSetting',
      entityId: 'routine',
      summary: 'Changed the class periods or working days.',
      before: before as unknown as Prisma.InputJsonValue,
      after: input as unknown as Prisma.InputJsonValue,
    });
  });
}

// ───────────────────────────── Reading ─────────────────────────────

const teacherBrief = {
  select: { id: true, initials: true, user: { select: { fullName: true } } },
} as const;

export const entryInclude = {
  room: { select: { id: true, code: true, name: true } },
  teachers: { select: { teacher: teacherBrief } },
  offering: {
    select: {
      id: true,
      section: true,
      course: { select: { code: true, title: true, type: true } },
      teachers: {
        orderBy: [{ isPrimary: 'desc' }, { assignedAt: 'asc' }],
        select: {
          teacher: {
            select: { id: true, initials: true, user: { select: { fullName: true } } },
          },
        },
      },
      semester: {
        select: {
          id: true,
          yearLevel: true,
          term: true,
          status: true,
          startDate: true,
          endDate: true,
          batchId: true,
          batch: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.RoutineEntryInclude;

export type EntryRow = Prisma.RoutineEntryGetPayload<{ include: typeof entryInclude }>;

export function toEntry(row: EntryRow): RoutineEntry {
  return {
    id: row.id,
    offeringId: row.offeringId,
    dayOfWeek: row.dayOfWeek,
    start: fromMinutes(row.startMinute),
    end: fromMinutes(row.endMinute),
    section: row.section,
    room: row.room,
    location: row.location,
    allowsBatchOverlap: row.allowsBatchOverlap,
    course: row.offering.course,
    teachers: (row.teachers.length > 0 ? row.teachers : row.offering.teachers).map((t) => ({
      teacherId: t.teacher.id,
      initials: t.teacher.initials,
      fullName: t.teacher.user.fullName,
    })),
    allTeachers: row.teachers.length === 0,
    semester: {
      id: row.offering.semester.id,
      code: semesterCode(row.offering.semester.yearLevel, row.offering.semester.term),
      batchName: row.offering.semester.batch.name,
    },
  };
}

export async function listRoutineSemesters(): Promise<RoutineSemesterList> {
  const semesters = await prisma.semester.findMany({
    where: { status: { in: [...CURRENT_STATUSES] } },
    include: {
      batch: { select: { id: true, name: true, department: { select: { code: true } } } },
      offerings: { select: { _count: { select: { routineEntries: true } } } },
    },
  });
  const home = await homeDepartmentCode();
  const items = semesters
    .map((s) => ({
      id: s.id,
      code: semesterCode(s.yearLevel, s.term),
      academicSession: s.academicSession,
      status: s.status,
      batch: { id: s.batch.id, name: s.batch.name, departmentCode: s.batch.department.code },
      offeringCount: s.offerings.length,
      entryCount: s.offerings.reduce((sum, o) => sum + o._count.routineEntries, 0),
    }))
    // Home department first, by year; other departments after, by name.
    .sort((a, b) => {
      const homeA = a.batch.departmentCode === home ? 0 : 1;
      const homeB = b.batch.departmentCode === home ? 0 : 1;
      return (
        homeA - homeB || a.code.localeCompare(b.code) || a.batch.name.localeCompare(b.batch.name)
      );
    });
  return { items, homeDepartmentCode: home };
}

export async function getRoutineSemester(semesterId: string): Promise<RoutineSemester> {
  const semester = await prisma.semester.findUnique({
    where: { id: semesterId },
    include: {
      batch: { select: { id: true, name: true, department: { select: { code: true } } } },
      offerings: {
        orderBy: [{ course: { code: 'asc' } }, { section: 'asc' }],
        select: {
          id: true,
          section: true,
          course: {
            select: { code: true, title: true, type: true, theoryHours: true, labHours: true },
          },
          teachers: {
            orderBy: [{ isPrimary: 'desc' }, { assignedAt: 'asc' }],
            select: {
              teacher: {
                select: { id: true, initials: true, user: { select: { fullName: true } } },
              },
            },
          },
        },
      },
    },
  });
  if (!semester) throw AppError.notFound('Semester not found.');

  const today = localToday();
  const [entries, sectionRows, settings, total, upcoming, next] = await Promise.all([
    prisma.routineEntry.findMany({
      where: { offering: { semesterId } },
      include: entryInclude,
      orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
    }),
    prisma.studentProfile.findMany({
      where: { batchId: semester.batchId, section: { not: null } },
      distinct: ['section'],
      select: { section: true },
      orderBy: { section: 'asc' },
    }),
    getRoutineSettings(),
    prisma.classSession.count({ where: { offering: { semesterId } } }),
    prisma.classSession.count({
      where: {
        offering: { semesterId },
        date: { gte: new Date(`${today}T00:00:00Z`) },
        status: 'SCHEDULED',
      },
    }),
    prisma.classSession.findFirst({
      where: {
        offering: { semesterId },
        date: { gte: new Date(`${today}T00:00:00Z`) },
        status: 'SCHEDULED',
      },
      orderBy: { startsAt: 'asc' },
      select: { date: true },
    }),
  ]);

  // How many class periods each placed class covers, to compare with the course hours.
  const teaching = settings.periods.filter((p) => !p.isBreak);
  const periodsIn = (start: number, end: number) =>
    teaching.filter((p) => toMinutes(p.start) >= start && toMinutes(p.end) <= end).length;

  const offerings = semester.offerings.map((o) => {
    const placed: Record<string, number> = {};
    for (const entry of entries.filter((e) => e.offeringId === o.id)) {
      placed[entry.section] =
        (placed[entry.section] ?? 0) + periodsIn(entry.startMinute, entry.endMinute);
    }
    const hours =
      o.course.theoryHours === null && o.course.labHours === null
        ? null
        : Number(o.course.theoryHours ?? 0) + Number(o.course.labHours ?? 0);
    return {
      id: o.id,
      section: o.section,
      course: {
        code: o.course.code,
        title: o.course.title,
        type: o.course.type,
        weeklyPeriods: hours,
      },
      teachers: o.teachers.map((t) => ({
        teacherId: t.teacher.id,
        initials: t.teacher.initials,
        fullName: t.teacher.user.fullName,
      })),
      placedPeriods: placed,
    };
  });

  return {
    semester: {
      id: semester.id,
      code: semesterCode(semester.yearLevel, semester.term),
      academicSession: semester.academicSession,
      status: semester.status,
      startDate: fromDate(semester.startDate),
      endDate: fromDate(semester.endDate),
      batch: {
        id: semester.batch.id,
        name: semester.batch.name,
        departmentCode: semester.batch.department.code,
      },
      offeringCount: semester.offerings.length,
      entryCount: entries.length,
      sections: sectionRows.map((row) => row.section!),
    },
    offerings,
    entries: entries.map(toEntry),
    sessions: { total, upcoming, nextDate: next ? fromDate(next.date) : null },
  };
}

// ───────────────────────────── Conflicts ─────────────────────────────

/** Semesters run at the same time unless both have dates that do not overlap. */
function semestersOverlap(
  a: { startDate: Date | null; endDate: Date | null },
  b: { startDate: Date | null; endDate: Date | null },
) {
  if (!a.startDate || !a.endDate || !b.startDate || !b.endDate) return true;
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

const sectionsMeet = (a: string, b: string) => a === '' || b === '' || a === b;

const describeEntry = (entry: EntryRow) => {
  const s = entry.offering.semester;
  return `${entry.offering.course.code}${entry.section ? ` (section ${entry.section})` : ''} of ${s.batch.name} ${semesterCode(s.yearLevel, s.term).replace('-', '/')}`;
};

const window = (day: number, start: number, end: number) =>
  `on ${DAY_NAMES[day]} ${formatClock(start)}–${formatClock(end)}`;

interface Candidate {
  id?: string;
  offeringId: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  section: string;
  roomId: string | null;
  allowsBatchOverlap: boolean;
  /** Chosen teachers; empty means all teachers of the course. */
  teacherIds: string[];
}

/** Every reason the candidate class cannot be placed. */
async function findConflicts(db: Db, candidate: Candidate): Promise<RoutineConflict[]> {
  const offering = await db.courseOffering.findUniqueOrThrow({
    where: { id: candidate.offeringId },
    select: {
      semester: { select: { batchId: true, startDate: true, endDate: true } },
      teachers: { select: { teacherId: true } },
    },
  });
  const teacherIds = new Set(
    candidate.teacherIds.length > 0
      ? candidate.teacherIds
      : offering.teachers.map((t) => t.teacherId),
  );

  const others = await db.routineEntry.findMany({
    where: {
      id: candidate.id ? { not: candidate.id } : undefined,
      dayOfWeek: candidate.dayOfWeek,
      startMinute: { lt: candidate.endMinute },
      endMinute: { gt: candidate.startMinute },
      offering: { semester: { status: { in: [...CURRENT_STATUSES] } } },
    },
    include: {
      ...entryInclude,
      offering: {
        select: {
          ...entryInclude.offering.select,
          teachers: { select: { teacher: teacherBrief } },
        },
      },
    },
  });

  const conflicts: RoutineConflict[] = [];
  for (const other of others) {
    if (!semestersOverlap(offering.semester, other.offering.semester)) continue;
    const when = window(other.dayOfWeek, other.startMinute, other.endMinute);
    const asEntry = other as unknown as EntryRow;

    if (candidate.roomId && other.roomId === candidate.roomId) {
      conflicts.push({
        kind: 'ROOM',
        entryId: other.id,
        reservationId: null,
        message: `${roomName(other.room!.code)} is already used by ${describeEntry(asEntry)} ${when}.`,
      });
    }
    const otherTeachers = other.teachers.length > 0 ? other.teachers : other.offering.teachers;
    const shared = otherTeachers.find((t) => teacherIds.has(t.teacher.id));
    if (shared) {
      const name = shared.teacher.initials ?? shared.teacher.user.fullName;
      conflicts.push({
        kind: 'TEACHER',
        entryId: other.id,
        reservationId: null,
        message: `${name} already teaches ${describeEntry(asEntry)} ${when}.`,
      });
    }
    if (
      other.offering.semester.batchId === offering.semester.batchId &&
      sectionsMeet(other.section, candidate.section) &&
      !candidate.allowsBatchOverlap &&
      !other.allowsBatchOverlap
    ) {
      conflicts.push({
        kind: 'BATCH',
        entryId: other.id,
        reservationId: null,
        message: `The students already have ${describeEntry(asEntry)} ${when}. If these are electives, tick "Elective".`,
      });
    }
  }
  if (candidate.roomId) {
    conflicts.push(...(await reservationConflicts(db, candidate, offering.semester)));
  }
  return conflicts;
}

/** Reservations of the room on the days the weekly class would fall on, from today on. */
async function reservationConflicts(
  db: Db,
  candidate: Candidate,
  semester: { startDate: Date | null; endDate: Date | null },
): Promise<RoutineConflict[]> {
  if (!semester.startDate || !semester.endDate) return [];
  const today = localToday();
  const start = fromDate(semester.startDate)!;
  const from = start > today ? start : today;
  const reservations = await db.roomReservation.findMany({
    where: {
      roomId: candidate.roomId!,
      status: 'ACTIVE',
      date: { gte: new Date(`${from}T00:00:00Z`), lte: semester.endDate },
    },
    include: { room: { select: { code: true } } },
    orderBy: { startsAt: 'asc' },
  });
  return reservations
    .filter((r) => {
      const day = fromDate(r.date)!;
      return (
        weekdayOf(day) === candidate.dayOfWeek &&
        minuteOfDay(day, r.startsAt) < candidate.endMinute &&
        minuteOfDay(day, r.endsAt) > candidate.startMinute
      );
    })
    .map((r) => {
      const day = fromDate(r.date)!;
      return {
        kind: 'ROOM' as const,
        entryId: null,
        reservationId: r.id,
        message: `${roomName(r.room.code)} is reserved on ${day}, ${formatClock(minuteOfDay(day, r.startsAt))}–${formatClock(minuteOfDay(day, r.endsAt))}, for ${r.title}. Release the reservation or choose another room.`,
      };
    });
}

// ───────────────────────────── Dated sessions ─────────────────────────────

/**
 * Brings the dated sessions of one routine entry in line with it. Only
 * sessions from today on are touched, and never ones changed by hand.
 * Sessions exist only while the semester is upcoming or running and has dates.
 */
export async function syncEntrySessions(db: Db, entryId: string, today = localToday()) {
  const entry = await db.routineEntry.findUnique({
    where: { id: entryId },
    include: { offering: { select: { semester: true } } },
  });
  if (!entry) return;
  const todayDate = new Date(`${today}T00:00:00Z`);

  await db.classSession.deleteMany({
    where: { routineEntryId: entryId, date: { gte: todayDate }, isModified: false },
  });

  const { semester } = entry.offering;
  if (
    !CURRENT_STATUSES.includes(semester.status as never) ||
    !semester.startDate ||
    !semester.endDate
  ) {
    return;
  }
  const from = fromDate(semester.startDate)! > today ? fromDate(semester.startDate)! : today;
  const to = fromDate(semester.endDate)!;
  if (from > to) return;

  // A class moved to another day still stands for the day it was moved from.
  const kept = await db.classSession.findMany({
    where: {
      routineEntryId: entryId,
      OR: [{ date: { gte: todayDate } }, { originalDate: { gte: todayDate } }],
    },
    select: { date: true, originalDate: true },
  });
  const keptDays = new Set(
    kept.flatMap((s) => [fromDate(s.date), fromDate(s.originalDate)]).filter(Boolean),
  );

  const data = eachDay(from, to)
    .filter((day) => weekdayOf(day) === entry.dayOfWeek && !keptDays.has(day))
    .map((day) => ({
      offeringId: entry.offeringId,
      routineEntryId: entry.id,
      section: entry.section,
      date: new Date(`${day}T00:00:00Z`),
      startsAt: zonedInstant(day, entry.startMinute),
      endsAt: zonedInstant(day, entry.endMinute),
      roomId: entry.roomId,
      location: entry.location,
    }));
  if (data.length > 0) await db.classSession.createMany({ data });
}

/**
 * Fills in the classes of days already past, from the semester's start to
 * yesterday, as the weekly routine has them. For a routine loaded part-way
 * through a running semester. Only days without a record for the weekly class
 * are filled, so nothing recorded (or changed by hand) is replaced.
 */
export async function fillPastSessions(db: Db, semesterId: string, today = localToday()) {
  const semester = await db.semester.findUnique({ where: { id: semesterId } });
  if (
    !semester ||
    !CURRENT_STATUSES.includes(semester.status as never) ||
    !semester.startDate ||
    !semester.endDate
  ) {
    return 0;
  }
  const from = fromDate(semester.startDate)!;
  const yesterday = addDays(today, -1);
  const to = fromDate(semester.endDate)! < yesterday ? fromDate(semester.endDate)! : yesterday;
  if (from > to) return 0;

  const entries = await db.routineEntry.findMany({
    where: { offering: { semesterId } },
    include: {
      sessions: { select: { date: true, originalDate: true } },
    },
  });
  let created = 0;
  for (const entry of entries) {
    const recorded = new Set(
      entry.sessions.flatMap((s) => [fromDate(s.date), fromDate(s.originalDate)]),
    );
    const data = eachDay(from, to)
      .filter((day) => weekdayOf(day) === entry.dayOfWeek && !recorded.has(day))
      .map((day) => ({
        offeringId: entry.offeringId,
        routineEntryId: entry.id,
        section: entry.section,
        date: new Date(`${day}T00:00:00Z`),
        startsAt: zonedInstant(day, entry.startMinute),
        endsAt: zonedInstant(day, entry.endMinute),
        roomId: entry.roomId,
        location: entry.location,
      }));
    if (data.length > 0) created += (await db.classSession.createMany({ data })).count;
  }
  return created;
}

/** Re-syncs every routine entry of a semester (after its dates or status change). */
export async function syncSemesterSessions(db: Db, semesterId: string, today = localToday()) {
  const entries = await db.routineEntry.findMany({
    where: { offering: { semesterId } },
    select: { id: true },
  });
  for (const entry of entries) await syncEntrySessions(db, entry.id, today);
}

// ───────────────────────────── Writing ─────────────────────────────

/** All routine writes are serialised, so a check and its insert cannot interleave. */
async function lockRoutine(db: Db) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('damp.routine'))`;
}

async function validate(db: Db, input: SaveRoutineEntryRequest) {
  const settings = await getRoutineSettings(db);
  const startMinute = toMinutes(input.start);
  const endMinute = toMinutes(input.end);

  if (!settings.workingDays.includes(WEEK_DAYS[input.dayOfWeek]!)) {
    throw AppError.badRequest(`${DAY_NAMES[input.dayOfWeek]} is not a working day.`, [
      { path: 'dayOfWeek', message: 'Not a working day.' },
    ]);
  }
  const teaching = settings.periods.filter((p) => !p.isBreak);
  if (!teaching.some((p) => toMinutes(p.start) === startMinute)) {
    throw AppError.badRequest('A class must start when a period starts.', [
      { path: 'start', message: 'Choose the start of a period.' },
    ]);
  }
  if (!teaching.some((p) => toMinutes(p.end) === endMinute)) {
    throw AppError.badRequest('A class must end when a period ends.', [
      { path: 'end', message: 'Choose the end of a period.' },
    ]);
  }
  const crossesBreak = settings.periods.some(
    (p) => p.isBreak && toMinutes(p.start) < endMinute && toMinutes(p.end) > startMinute,
  );
  if (crossesBreak) {
    throw AppError.badRequest('A class cannot run through a break.', [
      { path: 'end', message: 'Runs through a break.' },
    ]);
  }

  const offering = await db.courseOffering.findUnique({
    where: { id: input.offeringId },
    select: {
      section: true,
      course: { select: { code: true } },
      semester: { select: { id: true, status: true, batchId: true } },
      teachers: { select: { teacherId: true } },
    },
  });
  if (!offering) {
    throw AppError.badRequest('That course is not offered in any semester.', [
      { path: 'offeringId', message: 'Choose a course of the semester.' },
    ]);
  }
  if (!CURRENT_STATUSES.includes(offering.semester.status as never)) {
    throw AppError.conflict(
      'The routine of a completed or archived semester cannot be changed.',
      'SEMESTER_CLOSED',
    );
  }
  if (offering.section && input.section && input.section !== offering.section) {
    throw AppError.badRequest(`${offering.course.code} is only for section ${offering.section}.`, [
      { path: 'section', message: `Only section ${offering.section}.` },
    ]);
  }
  if (input.roomId) {
    const room = await db.room.findUnique({ where: { id: input.roomId } });
    if (!room || !room.isActive) {
      throw AppError.badRequest('That room does not exist or is no longer in use.', [
        { path: 'roomId', message: 'Choose a room from the list.' },
      ]);
    }
  }

  const courseTeachers = new Set(offering.teachers.map((t) => t.teacherId));
  const chosen = [...new Set(input.teacherIds)];
  if (chosen.some((teacherId) => !courseTeachers.has(teacherId))) {
    throw AppError.badRequest('Only teachers of the course can take its classes.', [
      { path: 'teacherIds', message: 'Choose from the course teachers.' },
    ]);
  }

  return {
    startMinute,
    endMinute,
    // Choosing every teacher is the same as choosing none: "all of them".
    teacherIds: chosen.length === courseTeachers.size ? [] : chosen,
    section: offering.section || input.section,
    semesterId: offering.semester.id,
    batchId: offering.semester.batchId,
    courseCode: offering.course.code,
  };
}

function conflictError(conflicts: RoutineConflict[]) {
  return AppError.conflict(
    conflicts.length === 1
      ? conflicts[0]!.message
      : `This class clashes with ${conflicts.length} other classes.`,
    'ROUTINE_CONFLICT',
    conflicts,
  );
}

export async function createEntry(
  input: SaveRoutineEntryRequest,
  audit: AuditActor,
): Promise<RoutineEntry> {
  return prisma.$transaction(async (tx) => {
    await lockRoutine(tx);
    const checked = await validate(tx, input);
    const candidate: Candidate = {
      offeringId: input.offeringId,
      dayOfWeek: input.dayOfWeek,
      startMinute: checked.startMinute,
      endMinute: checked.endMinute,
      section: checked.section,
      roomId: input.roomId,
      allowsBatchOverlap: input.allowsBatchOverlap,
      teacherIds: checked.teacherIds,
    };
    const conflicts = await findConflicts(tx, candidate);
    if (conflicts.length > 0) throw conflictError(conflicts);

    const entry = await tx.routineEntry.create({
      data: {
        offeringId: input.offeringId,
        dayOfWeek: input.dayOfWeek,
        startMinute: checked.startMinute,
        endMinute: checked.endMinute,
        section: checked.section,
        roomId: input.roomId,
        location: input.location,
        allowsBatchOverlap: input.allowsBatchOverlap,
        teachers: { create: checked.teacherIds.map((teacherId) => ({ teacherId })) },
      },
      include: entryInclude,
    });
    await syncEntrySessions(tx, entry.id);
    const view = toEntry(entry);
    await recordAudit(tx, {
      ...audit,
      action: 'routine.entry_created',
      entityType: 'RoutineEntry',
      entityId: entry.id,
      offeringId: input.offeringId,
      semesterId: checked.semesterId,
      batchId: checked.batchId,
      summary: `Put ${checked.courseCode}${view.section ? ` (section ${view.section})` : ''} in the routine ${window(entry.dayOfWeek, entry.startMinute, entry.endMinute)}${view.room ? ` in room ${view.room.code}` : view.location ? ` at ${view.location}` : ''}.`,
      after: {
        day: entry.dayOfWeek,
        start: view.start,
        end: view.end,
        room: view.room?.code ?? null,
        location: view.location,
        section: view.section,
      },
    });
    return view;
  });
}

export async function updateEntry(
  id: string,
  input: SaveRoutineEntryRequest,
  audit: AuditActor,
): Promise<RoutineEntry> {
  return prisma.$transaction(async (tx) => {
    await lockRoutine(tx);
    const current = await tx.routineEntry.findUnique({ where: { id }, include: entryInclude });
    if (!current) throw AppError.notFound('That class is not in the routine.');
    if (!CURRENT_STATUSES.includes(current.offering.semester.status as never)) {
      throw AppError.conflict(
        'The routine of a completed or archived semester cannot be changed.',
        'SEMESTER_CLOSED',
      );
    }
    const checked = await validate(tx, input);
    const conflicts = await findConflicts(tx, {
      id,
      offeringId: input.offeringId,
      dayOfWeek: input.dayOfWeek,
      startMinute: checked.startMinute,
      endMinute: checked.endMinute,
      section: checked.section,
      roomId: input.roomId,
      allowsBatchOverlap: input.allowsBatchOverlap,
      teacherIds: checked.teacherIds,
    });
    if (conflicts.length > 0) throw conflictError(conflicts);

    const before = toEntry(current);
    const entry = await tx.routineEntry.update({
      where: { id },
      data: {
        offeringId: input.offeringId,
        dayOfWeek: input.dayOfWeek,
        startMinute: checked.startMinute,
        endMinute: checked.endMinute,
        section: checked.section,
        roomId: input.roomId,
        location: input.location,
        allowsBatchOverlap: input.allowsBatchOverlap,
        teachers: {
          deleteMany: {},
          create: checked.teacherIds.map((teacherId) => ({ teacherId })),
        },
      },
      include: entryInclude,
    });
    await syncEntrySessions(tx, id);
    const after = toEntry(entry);
    const snapshot = (e: RoutineEntry) => ({
      course: e.course.code,
      day: DAY_NAMES[e.dayOfWeek],
      start: e.start,
      end: e.end,
      section: e.section,
      room: e.room?.code ?? null,
      location: e.location,
    });
    await recordAudit(tx, {
      ...audit,
      action: 'routine.entry_updated',
      entityType: 'RoutineEntry',
      entityId: id,
      offeringId: input.offeringId,
      semesterId: checked.semesterId,
      batchId: checked.batchId,
      summary: `Moved ${before.course.code} from ${window(current.dayOfWeek, current.startMinute, current.endMinute).slice(3)} to ${window(entry.dayOfWeek, entry.startMinute, entry.endMinute).slice(3)} in the weekly routine.`,
      before: snapshot(before),
      after: snapshot(after),
    });
    return after;
  });
}

export async function deleteEntry(id: string, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    await lockRoutine(tx);
    const entry = await tx.routineEntry.findUnique({ where: { id }, include: entryInclude });
    if (!entry) throw AppError.notFound('That class is not in the routine.');
    if (!CURRENT_STATUSES.includes(entry.offering.semester.status as never)) {
      throw AppError.conflict(
        'The routine of a completed or archived semester cannot be changed.',
        'SEMESTER_CLOSED',
      );
    }
    // Future generated sessions go; past ones stay as history.
    await tx.classSession.deleteMany({
      where: {
        routineEntryId: id,
        date: { gte: new Date(`${localToday()}T00:00:00Z`) },
        isModified: false,
      },
    });
    await tx.routineEntry.delete({ where: { id } });
    const view = toEntry(entry);
    await recordAudit(tx, {
      ...audit,
      action: 'routine.entry_deleted',
      entityType: 'RoutineEntry',
      entityId: id,
      offeringId: entry.offeringId,
      semesterId: view.semester.id,
      batchId: entry.offering.semester.batchId,
      summary: `Removed ${view.course.code}${view.section ? ` (section ${view.section})` : ''} ${window(entry.dayOfWeek, entry.startMinute, entry.endMinute)} from the weekly routine.`,
      before: { start: view.start, end: view.end, room: view.room?.code ?? null },
    });
  });
}
