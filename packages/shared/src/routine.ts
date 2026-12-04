import { z } from 'zod';
import { courseTypeSchema, semesterStatusSchema } from './academics';

// ───────────────────────────── Days and times ─────────────────────────────

/** Index = day of week (0 = Sunday), as stored in the routine. */
export const WEEK_DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
export const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** "09:45" → 585. */
export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours! * 60 + minutes!;
}

/** 585 → "09:45". */
export function fromMinutes(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** 585 → "9:45 AM", the way the department writes times. */
export function formatClock(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = String(total % 60).padStart(2, '0');
  const suffix = hours >= 12 ? 'PM' : 'AM';
  return `${((hours + 11) % 12) + 1}:${minutes} ${suffix}`;
}

export const timeSchema = z
  .string()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Write the time like 09:45.');

// ───────────────────────────── Class periods ─────────────────────────────

export const routinePeriodSchema = z.object({
  start: timeSchema,
  end: timeSchema,
  /** A break (lunch, prayer) holds no classes. */
  isBreak: z.boolean().default(false),
});
export type RoutinePeriod = z.infer<typeof routinePeriodSchema>;

export const routineSettingsSchema = z
  .object({
    workingDays: z.array(z.enum(WEEK_DAYS)).min(1, 'Choose at least one working day.'),
    periods: z.array(routinePeriodSchema).min(1, 'Add at least one period.').max(20),
  })
  .superRefine((value, context) => {
    let previousEnd = -1;
    value.periods.forEach((period, index) => {
      const start = toMinutes(period.start);
      const end = toMinutes(period.end);
      if (end <= start) {
        context.addIssue({
          code: 'custom',
          path: ['periods', index],
          message: `Period ${index + 1} must end after it starts.`,
        });
      }
      if (start < previousEnd) {
        context.addIssue({
          code: 'custom',
          path: ['periods', index],
          message: `Period ${index + 1} starts before the previous one ends.`,
        });
      }
      previousEnd = end;
    });
    if (value.periods.every((period) => period.isBreak)) {
      context.addIssue({ code: 'custom', path: ['periods'], message: 'Every period is a break.' });
    }
  });
export type RoutineSettings = z.infer<typeof routineSettingsSchema>;

// ───────────────────────────── Rooms ─────────────────────────────

export const ROOM_TYPES = ['CLASSROOM', 'GALLERY', 'LAB', 'SEMINAR_ROOM', 'OTHER'] as const;
export const roomTypeSchema = z.enum(ROOM_TYPES);

/** How people say a room: "Room 303" for a number, a named room as it is ("Gallery 2"). */
export const roomName = (code: string) => (/^\d/.test(code) ? `Room ${code}` : code);
export type RoomType = z.infer<typeof roomTypeSchema>;

export const roomSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string().nullable(),
  building: z.string().nullable(),
  floor: z.number().nullable(),
  capacity: z.number().nullable(),
  type: roomTypeSchema,
  isActive: z.boolean(),
  notes: z.string().nullable(),
  /** Weekly classes in current semesters held in this room. */
  routineEntryCount: z.number(),
});
export type Room = z.infer<typeof roomSchema>;
export const roomListSchema = z.object({ items: z.array(roomSchema) });

const emptyToNull = (value: unknown) =>
  value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value;

/** "Room 603" and "room 603" are stored as "603"; other names keep their words. */
export function normalizeRoomCode(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim();
  const match = /^room\s+(.+)$/i.exec(text);
  return (match ? match[1]! : text).toUpperCase().replace(/^(GALLERY|LAB|ROOM)\b/, (word) => {
    return word.charAt(0) + word.slice(1).toLowerCase();
  });
}

const roomFields = {
  code: z
    .string()
    .transform(normalizeRoomCode)
    .pipe(
      z
        .string()
        .min(1, 'Enter the room number or name.')
        .max(30)
        .regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]*$/, 'Use letters, digits and spaces only.'),
    ),
  name: z.preprocess(emptyToNull, z.string().trim().max(80).nullable()),
  building: z.preprocess(emptyToNull, z.string().trim().max(80).nullable()),
  floor: z.preprocess(emptyToNull, z.coerce.number().int().min(-2).max(50).nullable()),
  capacity: z.preprocess(
    emptyToNull,
    z.coerce.number().int().min(1, 'Capacity must be at least 1.').max(2000).nullable(),
  ),
  type: roomTypeSchema,
  notes: z.preprocess(emptyToNull, z.string().trim().max(500).nullable()),
};

export const createRoomRequestSchema = z.object(roomFields);
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;
export const updateRoomRequestSchema = z.object({ ...roomFields, isActive: z.boolean() }).partial();
export type UpdateRoomRequest = z.infer<typeof updateRoomRequestSchema>;

// ───────────────────────────── Routine entries ─────────────────────────────

export const routineTeacherSchema = z.object({
  teacherId: z.string(),
  initials: z.string().nullable(),
  fullName: z.string(),
});

export const routineEntrySchema = z.object({
  id: z.string(),
  offeringId: z.string(),
  dayOfWeek: z.number(),
  start: timeSchema,
  end: timeSchema,
  section: z.string(),
  room: z.object({ id: z.string(), code: z.string(), name: z.string().nullable() }).nullable(),
  location: z.string().nullable(),
  allowsBatchOverlap: z.boolean(),
  course: z.object({ code: z.string(), title: z.string(), type: courseTypeSchema }),
  /** Teachers who take this class. */
  teachers: z.array(routineTeacherSchema),
  /** True when every teacher of the course takes it (no teachers were chosen). */
  allTeachers: z.boolean(),
  semester: z.object({ id: z.string(), code: z.string(), batchName: z.string() }),
});
export type RoutineEntry = z.infer<typeof routineEntrySchema>;

export const saveRoutineEntryRequestSchema = z
  .object({
    offeringId: z.uuid('Choose a course.'),
    dayOfWeek: z.coerce.number().int().min(0).max(6),
    start: timeSchema,
    end: timeSchema,
    section: z.preprocess(
      (value) => (typeof value === 'string' ? value.trim().toUpperCase() : (value ?? '')),
      z.union([z.literal(''), z.string().regex(/^[A-Z]$/, 'A section is a single letter.')]),
    ),
    roomId: z.preprocess(emptyToNull, z.uuid().nullable()),
    location: z.preprocess(emptyToNull, z.string().trim().max(60).nullable()),
    allowsBatchOverlap: z.boolean().default(false),
    /** Teachers of the course who take this class; empty or absent means all of them. */
    teacherIds: z.array(z.uuid()).max(5).default([]),
  })
  .refine((value) => toMinutes(value.end) > toMinutes(value.start), {
    path: ['end'],
    message: 'The class must end after it starts.',
  })
  .refine((value) => !(value.roomId && value.location), {
    path: ['location'],
    message: 'Choose a room or write a location, not both.',
  });
export type SaveRoutineEntryRequest = z.infer<typeof saveRoutineEntryRequestSchema>;

/** Why a class cannot go where it was put. Sent as `details` of a 409 ROUTINE_CONFLICT. */
export const routineConflictSchema = z.object({
  kind: z.enum(['ROOM', 'TEACHER', 'BATCH']),
  message: z.string(),
  /** The class in the way, or null when it is a room reservation. */
  entryId: z.string().nullable(),
  reservationId: z.string().nullable().default(null),
});
export type RoutineConflict = z.infer<typeof routineConflictSchema>;

// ───────────────────────────── Builder views ─────────────────────────────

export const routineSemesterSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  academicSession: z.string(),
  status: semesterStatusSchema,
  batch: z.object({ id: z.string(), name: z.string(), departmentCode: z.string() }),
  offeringCount: z.number(),
  entryCount: z.number(),
});
export const routineSemesterListSchema = z.object({
  items: z.array(routineSemesterSummarySchema),
  homeDepartmentCode: z.string(),
});
export type RoutineSemesterList = z.infer<typeof routineSemesterListSchema>;

export const routineSemesterSchema = z.object({
  semester: routineSemesterSummarySchema.extend({
    startDate: z.string().nullable(),
    endDate: z.string().nullable(),
    /** Sections that exist among the batch's students. */
    sections: z.array(z.string()),
  }),
  offerings: z.array(
    z.object({
      id: z.string(),
      section: z.string(),
      course: z.object({
        code: z.string(),
        title: z.string(),
        type: courseTypeSchema,
        /** Weekly periods expected from the course hours (theory + lab), if known. */
        weeklyPeriods: z.number().nullable(),
      }),
      teachers: z.array(routineTeacherSchema),
      /** Periods placed per week, per section ("" = whole batch). */
      placedPeriods: z.record(z.string(), z.number()),
    }),
  ),
  entries: z.array(routineEntrySchema),
  sessions: z.object({
    total: z.number(),
    upcoming: z.number(),
    nextDate: z.string().nullable(),
  }),
});
export type RoutineSemester = z.infer<typeof routineSemesterSchema>;
