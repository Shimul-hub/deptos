// Turns routine grids into weekly classes for the routine, matching what the
// sheet says (semester, course code, room, teacher initials) against the
// database. Nothing is written here; see applyRoutinePlan.
//
//   Batch grid (Student.xlsx): one block per batch section, e.g. "3/2 (2022-23) A".
//     A class that appears identically for every section of a batch becomes
//     one whole-batch class; the rest stay per section.
//   Teacher grid (Teacher.xlsx): one block per teacher. Only used for courses
//     taught to other departments, which the batch grid does not contain.
//
// The routine is the current word on who teaches what: the course list may
// still carry last year's teachers. So a course's teachers are set to the
// ones the routine names for it (see TeacherChange).
import {
  DAY_NAMES,
  formatClock,
  fromMinutes,
  normalizeCourseCode,
  normalizeRoomCode,
  semesterCode,
  type SaveRoutineEntryRequest,
} from '@damp/shared';
import type { AuditActor, Db } from '../../../lib/audit';
import { AppError } from '../../../lib/errors';
import { parseSemesterLabel } from '../../academics/course-import/parse-distribution';
import { setOfferingTeachers } from '../../academics/offerings.service';
import { homeDepartmentCode } from '../../academics/structure.service';
import { createEntry } from '../routine.service';
import type { GridClass, RoutineGrid } from './parse-routine-grid';

export interface PlannedClass {
  input: SaveRoutineEntryRequest;
  semesterId: string;
  /** "CSE 2022 3/2 · CSE 0619 3293 · Sunday 10:30 AM–11:15 AM · Gallery 2" */
  label: string;
}

/** A course whose teachers differ from the ones the routine names for it. */
export interface TeacherChange {
  offeringId: string;
  /** "CSE 2024 2/1 · CSE 0613 2138" */
  label: string;
  before: string[];
  after: string[];
  teachers: { teacherId: string; isPrimary: boolean }[];
}

export interface RoutinePlan {
  classes: PlannedClass[];
  /** Applied before the classes, so each class can name its teacher. */
  teacherChanges: TeacherChange[];
  /** Things read with some interpretation (a typo matched, a room kept as a location). */
  notes: string[];
  /** Cells that cannot be placed. */
  problems: string[];
}

// ───────────────────────────── What is in the database ─────────────────────────────

async function loadContext(db: Db) {
  const [semesters, rooms, teachers, home] = await Promise.all([
    db.semester.findMany({
      where: { status: { in: ['UPCOMING', 'ACTIVE'] } },
      select: {
        id: true,
        yearLevel: true,
        term: true,
        batch: {
          select: { name: true, admissionSession: true, department: { select: { code: true } } },
        },
        offerings: {
          select: {
            id: true,
            section: true,
            course: { select: { code: true } },
            teachers: { select: { teacherId: true, isPrimary: true } },
          },
        },
      },
    }),
    db.room.findMany({ where: { isActive: true }, select: { id: true, code: true } }),
    db.teacherProfile.findMany({
      where: { initials: { not: null } },
      select: { id: true, initials: true },
    }),
    homeDepartmentCode(db),
  ]);
  return {
    semesters: semesters.map((s) => ({
      ...s,
      isHome: s.batch.department.code === home,
      name: `${s.batch.name} ${semesterCode(s.yearLevel, s.term).replace('-', '/')}`,
    })),
    roomsByCode: new Map(rooms.map((room) => [room.code.toUpperCase(), room.id])),
    roomCodes: new Map(rooms.map((room) => [room.id, room.code])),
    teachersByInitials: new Map(teachers.map((t) => [t.initials!.toUpperCase(), t.id])),
    initialsOf: new Map(teachers.map((t) => [t.id, t.initials!.toUpperCase()])),
  };
}

type Context = Awaited<ReturnType<typeof loadContext>>;
type SemesterRow = Context['semesters'][number];
type OfferingRow = SemesterRow['offerings'][number];

/** Edit distance where swapping two neighbouring characters counts as one edit. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
      }
    }
  }
  return d[a.length]![b.length]!;
}

const when = (cls: Pick<GridClass, 'day' | 'startMinute' | 'endMinute'>) =>
  `${DAY_NAMES[cls.day]} ${formatClock(cls.startMinute)}–${formatClock(cls.endMinute)}`;

const subjectOf = (code: string) => /^[A-Z]+/.exec(code)?.[0] ?? '';

/**
 * A course of one semester. Allows one slip of the keyboard ("1011D" for
 * "1101D") and, failing that, a code copied from another semester when the
 * semester has only one course of that subject ("MAT 0541 1011D" in 2/2 is
 * 2/2's MAT course).
 */
function findOffering(
  semester: SemesterRow,
  code: string,
): { offering: OfferingRow; corrected: null | 'typo' | 'subject' } | null {
  const exact = semester.offerings.filter((o) => o.course.code === code);
  if (exact.length === 1) return { offering: exact[0]!, corrected: null };
  const close = semester.offerings.filter((o) => editDistance(o.course.code, code) === 1);
  if (close.length === 1) return { offering: close[0]!, corrected: 'typo' };
  const subject = subjectOf(code);
  const sameSubject = semester.offerings.filter((o) => subjectOf(o.course.code) === subject);
  if (subject && sameSubject.length === 1)
    return { offering: sameSubject[0]!, corrected: 'subject' };
  return null;
}

/** A room of ours, or else a location such as "EEE" (another department's room). */
function findRoom(context: Context, raw: string) {
  const text = raw.trim();
  if (text === '') return { roomId: null, location: null, note: 'no room is given' };
  const code = normalizeRoomCode(text).toUpperCase();
  const roomId =
    context.roomsByCode.get(code) ?? context.roomsByCode.get(code.replace(/^LAB\s+/, ''));
  if (roomId) return { roomId, location: null, note: null };
  // A bare department code (EEE, IPE) means a room of that department.
  const isDepartment = /^[A-Z]{2,4}$/.test(text);
  return {
    roomId: null,
    location: text.slice(0, 60),
    note: isDepartment ? null : `"${text}" is not in the room list, so it is kept as a location`,
  };
}

/** The teacher whose initials the cell holds ("ENG" or an empty cell names nobody). */
function findTeacher(context: Context, raw: string): string | null {
  const initials = raw.trim().toUpperCase();
  return (initials && context.teachersByInitials.get(initials)) || null;
}

/**
 * The teachers each course should have, going by the routine.
 *
 * When every class of a course names one of our teachers, those teachers are
 * the course's teachers: anyone the course list still has who takes none of
 * its classes is taken off. When some classes name nobody (an "ENG" cell, an
 * empty one), the named teachers are only added.
 */
function planTeacherChanges(context: Context, candidates: Candidate[]) {
  const byOffering = new Map<
    string,
    { c: Candidate; minutes: Map<string, number>; complete: boolean }
  >();
  for (const c of candidates) {
    const entry = byOffering.get(c.offering.id) ?? { c, minutes: new Map(), complete: true };
    if (c.teacherIds.length === 0) entry.complete = false;
    for (const id of c.teacherIds) {
      entry.minutes.set(id, (entry.minutes.get(id) ?? 0) + c.endMinute - c.startMinute);
    }
    byOffering.set(c.offering.id, entry);
  }

  const changes: TeacherChange[] = [];
  /** Offering → its teachers once the changes are made. */
  const teachersOf = new Map<string, string[]>();
  const initials = (ids: string[]) => ids.map((id) => context.initialsOf.get(id) ?? '?');
  for (const [offeringId, { c, minutes, complete }] of byOffering) {
    const current = c.offering.teachers.map((t) => t.teacherId);
    const named = [...minutes.keys()];
    const target = complete ? named : [...new Set([...current, ...named])];
    teachersOf.set(offeringId, target);
    const same = target.length === current.length && target.every((id) => current.includes(id));
    if (same || target.length === 0) continue;

    const oldPrimary = c.offering.teachers.find((t) => t.isPrimary)?.teacherId;
    const primary =
      oldPrimary && target.includes(oldPrimary)
        ? oldPrimary
        : [...minutes].sort((a, b) => b[1] - a[1])[0]?.[0];
    changes.push({
      offeringId,
      label: `${c.semester.name} · ${c.offering.course.code}`,
      before: initials(current),
      after: initials(target),
      teachers: target.map((teacherId) => ({ teacherId, isPrimary: teacherId === primary })),
    });
  }
  return { changes, teachersOf };
}

function plannedLabel(context: Context, semester: SemesterRow, code: string, c: Candidate) {
  const where = c.roomId ? context.roomCodes.get(c.roomId) : c.location;
  return [
    semester.name,
    `${code}${c.section ? ` (section ${c.section})` : ''}`,
    when(c),
    where ?? 'no room',
  ].join(' · ');
}

interface Candidate {
  semester: SemesterRow;
  offering: OfferingRow;
  day: number;
  startMinute: number;
  endMinute: number;
  section: string;
  roomId: string | null;
  location: string | null;
  teacherIds: string[];
}

function toPlanned(context: Context, c: Candidate): PlannedClass {
  return {
    semesterId: c.semester.id,
    label: plannedLabel(context, c.semester, c.offering.course.code, c),
    input: {
      offeringId: c.offering.id,
      dayOfWeek: c.day,
      start: fromMinutes(c.startMinute),
      end: fromMinutes(c.endMinute),
      section: c.section,
      roomId: c.roomId,
      location: c.location,
      allowsBatchOverlap: false,
      teacherIds: c.teacherIds,
    },
  };
}

const sameClassKey = (c: Candidate) =>
  [
    c.offering.id,
    c.day,
    c.startMinute,
    c.endMinute,
    c.roomId ?? '',
    c.location ?? '',
    [...c.teacherIds].sort().join(','),
  ].join('|');

// ───────────────────────────── Batch grid ─────────────────────────────

export async function planBatchRoutine(db: Db, grid: RoutineGrid): Promise<RoutinePlan> {
  const context = await loadContext(db);
  const notes: string[] = [];
  const problems: string[] = [];
  const candidates: Candidate[] = [];
  /** Sections each semester has blocks for. */
  const sectionsOf = new Map<string, Set<string>>();

  for (const block of grid.blocks) {
    const ref = parseSemesterLabel(block.title);
    if (!ref) {
      problems.push(
        `Row ${block.rowNumber}: "${block.title}" is not a semester like "3/2 (2022-23) A".`,
      );
      continue;
    }
    const semester = context.semesters.find(
      (s) =>
        s.isHome &&
        s.batch.admissionSession === ref.session &&
        s.yearLevel === ref.yearLevel &&
        s.term === ref.term,
    );
    if (!semester) {
      problems.push(
        `Row ${block.rowNumber}: there is no current ${ref.yearLevel}/${ref.term} semester of the ${ref.session} batch.`,
      );
      continue;
    }
    const sections = sectionsOf.get(semester.id) ?? new Set<string>();
    sections.add(ref.section);
    sectionsOf.set(semester.id, sections);
    const where = `${block.title}`;

    for (const cls of block.classes) {
      const code = normalizeCourseCode(cls.course);
      const found = code ? findOffering(semester, code) : null;
      if (!code || !found) {
        problems.push(
          `Row ${cls.rowNumber}, ${where}, ${when(cls)}: ${cls.course} is not a course of ${semester.name}.`,
        );
        continue;
      }
      if (found.corrected) {
        const why =
          found.corrected === 'subject'
            ? `, the only ${subjectOf(code)} course of ${semester.name}`
            : '';
        notes.push(
          `${where}, ${when(cls)}: "${cls.course}" read as ${found.offering.course.code}${why}.`,
        );
      }
      const room = findRoom(context, cls.room);
      if (room.note) notes.push(`${where}, ${when(cls)}: ${room.note}.`);
      const teacherId = findTeacher(context, cls.teacher);
      candidates.push({
        semester,
        offering: found.offering,
        day: cls.day,
        startMinute: cls.startMinute,
        endMinute: cls.endMinute,
        section: found.offering.section || ref.section,
        roomId: room.roomId,
        location: room.location,
        teacherIds: teacherId ? [teacherId] : [],
      });
    }
  }
  const { changes } = planTeacherChanges(context, candidates);

  // A class every section has at the same time and place is one class for the whole batch.
  const classes: PlannedClass[] = [];
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = `${c.semester.id}|${sameClassKey(c)}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const group of groups.values()) {
    const first = group[0]!;
    const sections = sectionsOf.get(first.semester.id)!;
    const covered = new Set(group.map((c) => c.section));
    const wholeBatch =
      !first.offering.section &&
      sections.size > 1 &&
      [...sections].every((section) => covered.has(section));
    if (wholeBatch) classes.push(toPlanned(context, { ...first, section: '' }));
    else for (const c of group) classes.push(toPlanned(context, c));
  }
  return { classes, teacherChanges: changes, notes, problems };
}

// ───────────────────────────── Teacher grid ─────────────────────────────

/** "CSE 202B" → "CSE 202"; "CSE 0011 2116I" → "CSE 0011 2116". */
const withoutSuffix = (code: string) => code.replace(/(\d)[A-Z]$/, '$1');
/** "EEE 0011 1104E" → "0011 1104E". */
const withoutSubject = (code: string) => code.replace(/^[A-Z]+ /, '');

/**
 * "CSE 0613 2206N" → year 2, term 2, a lab (even number), for department "N".
 * Used when the course list still has a course under its old code ("CSE 204N").
 */
function newCodeParts(code: string) {
  const match = /\b(\d)(\d)\d(\d)([A-Z])$/.exec(code);
  if (!match) return null;
  return {
    yearLevel: Number(match[1]),
    term: Number(match[2]),
    isLab: Number(match[3]) % 2 === 0,
    letter: match[4]!,
  };
}

const isLabCode = (code: string) => Number(/(\d)[A-Z]?$/.exec(code)?.[1] ?? 1) % 2 === 0;

export async function planOtherDepartmentRoutine(db: Db, grid: RoutineGrid): Promise<RoutinePlan> {
  const context = await loadContext(db);
  const notes: string[] = [];
  const problems: string[] = [];
  const homeCodes = context.semesters
    .filter((s) => s.isHome)
    .flatMap((s) => s.offerings.map((o) => o.course.code));
  const others = context.semesters
    .filter((s) => !s.isHome)
    .flatMap((semester) => semester.offerings.map((offering) => ({ semester, offering })));

  const merged = new Map<string, Candidate>();
  for (const block of grid.blocks) {
    const initials = block.title.trim().toUpperCase();
    const teacherId = context.teachersByInitials.get(initials);

    for (const cls of block.classes) {
      const code = normalizeCourseCode(cls.course);
      const where = `${initials}, ${when(cls)}`;
      if (!code) {
        problems.push(`Row ${cls.rowNumber}, ${where}: "${cls.course}" is not a course code.`);
        continue;
      }
      // Our own batches' classes come from the batch routine.
      if (homeCodes.some((home) => home === code || editDistance(home, code) === 1)) continue;

      let matches = others.filter(
        ({ offering }) =>
          offering.course.code === code ||
          withoutSuffix(offering.course.code) === code ||
          withoutSubject(offering.course.code) === withoutSubject(code),
      );
      if (matches.length > 1 && teacherId) {
        matches = matches.filter(({ offering }) =>
          offering.teachers.some((t) => t.teacherId === teacherId),
        );
      }
      const parts = matches.length === 0 && teacherId ? newCodeParts(code) : null;
      if (parts) {
        // The same year, term, kind (theory or lab) and department, taught by this teacher.
        matches = others.filter(
          ({ semester, offering }) =>
            semester.yearLevel === parts.yearLevel &&
            semester.term === parts.term &&
            offering.course.code.endsWith(parts.letter) &&
            isLabCode(offering.course.code) === parts.isLab &&
            offering.teachers.some((t) => t.teacherId === teacherId),
        );
      }
      if (matches.length !== 1) {
        problems.push(
          matches.length === 0
            ? `Row ${cls.rowNumber}, ${where}: ${code} is not offered to any other department.`
            : `Row ${cls.rowNumber}, ${where}: ${code} could be ${matches.map((m) => m.offering.course.code).join(' or ')}.`,
        );
        continue;
      }
      const { semester, offering } = matches[0]!;
      if (offering.course.code !== code) {
        const why = parts ? `, the course list's code for it` : '';
        notes.push(
          `${where}: "${cls.course}" read as ${offering.course.code} (${semester.name}${why}).`,
        );
      }
      const room = findRoom(context, cls.room);
      if (room.note) notes.push(`${where}: ${room.note}.`);

      const candidate: Candidate = {
        semester,
        offering,
        day: cls.day,
        startMinute: cls.startMinute,
        endMinute: cls.endMinute,
        section: offering.section,
        roomId: room.roomId,
        location: room.location,
        teacherIds: [],
      };
      const key = sameClassKey(candidate);
      const existing = merged.get(key) ?? candidate;
      // The block is this teacher's own routine, whatever the cell says.
      if (teacherId) existing.teacherIds = [...new Set([...existing.teacherIds, teacherId])];
      merged.set(key, existing);
    }
  }

  const { changes, teachersOf } = planTeacherChanges(context, [...merged.values()]);
  const classes = [...merged.values()].map((c) => {
    // Every teacher of the course taking it is the same as "all of them".
    const all = teachersOf.get(c.offering.id)!.every((id) => c.teacherIds.includes(id));
    return toPlanned(context, { ...c, teacherIds: all ? [] : c.teacherIds });
  });
  return { classes, teacherChanges: changes, notes, problems };
}

// ───────────────────────────── Writing ─────────────────────────────

/**
 * Puts each planned class in the routine through the normal checks, so a
 * clash in the sheet is refused exactly as it would be in the builder.
 */
export async function applyRoutinePlan(plan: RoutinePlan, audit: AuditActor) {
  for (const change of plan.teacherChanges) {
    await setOfferingTeachers(change.offeringId, { teachers: change.teachers }, audit);
  }
  let created = 0;
  const refused: { label: string; message: string }[] = [];
  for (const planned of plan.classes) {
    try {
      await createEntry(planned.input, audit);
      created++;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const details = Array.isArray(error.details)
        ? (error.details as { message?: string }[])
            .map((d) => d.message)
            .filter(Boolean)
            .join(' ')
        : '';
      refused.push({ label: planned.label, message: details || error.message });
    }
  }
  return { created, refused };
}
