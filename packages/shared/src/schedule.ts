import { z } from 'zod';
import { courseTypeSchema, isoDateSchema, semesterStatusSchema } from './academics';
import { APP_TIME_ZONE } from './constants';
import { reservationSchema } from './reservations';
import {
  ROOM_TYPES,
  WEEK_DAYS,
  routineEntrySchema,
  routinePeriodSchema,
  routineTeacherSchema,
  timeSchema,
} from './routine';

// ───────────────────────────── Calendar days ─────────────────────────────

/** "2026-11-12" + 3 → "2026-11-15". */
export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Day of week of a calendar date, 0 = Sunday. */
export const dayOfWeek = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The Sunday that starts the week containing the date. */
export const weekStart = (date: string) => addDays(date, -dayOfWeek(date));

/** Today's date and the minute of the day in the department's time zone. */
export function departmentNow(now = new Date()): { date: string; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** The longest range the dated views return at once. */
export const SCHEDULE_MAX_DAYS = 14;

export const scheduleRangeQuerySchema = z
  .object({ from: isoDateSchema.optional(), to: isoDateSchema.optional() })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    path: ['to'],
    message: 'The end of the range must not be before its start.',
  });

// ───────────────────────────── Dated classes ─────────────────────────────

export const CLASS_SESSION_STATUSES = ['SCHEDULED', 'CANCELLED'] as const;

/** One dated class, as shown in every routine view. */
export const classSessionSchema = z.object({
  id: z.string(),
  date: z.string(),
  start: timeSchema,
  end: timeSchema,
  status: z.enum(CLASS_SESSION_STATUSES),
  /** Changed by hand rather than generated from the weekly routine. */
  isModified: z.boolean(),
  /** "" for the whole batch, or a section letter. */
  section: z.string(),
  offeringId: z.string(),
  course: z.object({ code: z.string(), title: z.string(), type: courseTypeSchema }),
  room: z.object({ id: z.string(), code: z.string() }).nullable(),
  location: z.string().nullable(),
  teachers: z.array(routineTeacherSchema),
  semester: z.object({
    id: z.string(),
    code: z.string(),
    batchId: z.string(),
    batchName: z.string(),
    departmentCode: z.string(),
  }),
  /** Where and when the class was before it was changed; null if never changed. */
  original: z
    .object({
      date: z.string(),
      start: timeSchema,
      end: timeSchema,
      room: z.object({ id: z.string(), code: z.string() }).nullable(),
      location: z.string().nullable(),
    })
    .nullable(),
  /** The latest change (move, cancellation, restoration), with its reason. */
  lastChange: z
    .object({
      kind: z.enum(['MOVED', 'CANCELLED', 'RESTORED']),
      reason: z.string().nullable(),
      at: z.string(),
      by: z.string(),
    })
    .nullable(),
  /** Whether the person asking may move, cancel or restore it now. */
  canChange: z.boolean(),
});
export type ClassSession = z.infer<typeof classSessionSchema>;

const daySettings = {
  today: z.string(),
  periods: z.array(routinePeriodSchema),
  workingDays: z.array(z.enum(WEEK_DAYS)),
};

const semesterBriefSchema = z.object({
  id: z.string(),
  code: z.string(),
  batchName: z.string(),
  status: semesterStatusSchema,
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
});

// ───────────────────────────── My routine ─────────────────────────────

export const myRoutineSchema = z.object({
  ...daySettings,
  /** Whose classes these are: a student's (enrolments) or a teacher's (classes they take). */
  viewer: z.enum(['STUDENT', 'TEACHER', 'NONE']),
  from: z.string(),
  to: z.string(),
  /** The student's section; null when it is not on record (both sections' classes are shown). */
  section: z.string().nullable(),
  semesters: z.array(semesterBriefSchema),
  sessions: z.array(classSessionSchema),
  /** The standing weekly routine, for semesters whose dates are not set yet. */
  weekly: z.array(routineEntrySchema),
});
export type MyRoutine = z.infer<typeof myRoutineSchema>;

// ───────────────────────────── Department ─────────────────────────────

export const departmentRoutineSchema = z.object({
  ...daySettings,
  from: z.string(),
  to: z.string(),
  homeDepartmentCode: z.string(),
  semesters: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      batchId: z.string(),
      batchName: z.string(),
      departmentCode: z.string(),
    }),
  ),
  sessions: z.array(classSessionSchema),
});
export type DepartmentRoutine = z.infer<typeof departmentRoutineSchema>;

export const departmentRoutineQuerySchema = z
  .object({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    batchId: z.uuid().optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    path: ['to'],
    message: 'The end of the range must not be before its start.',
  });

// ───────────────────────────── Rooms ─────────────────────────────

export const roomBriefSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string().nullable(),
  type: z.enum(ROOM_TYPES),
  capacity: z.number().nullable(),
  building: z.string().nullable(),
});
export type RoomBrief = z.infer<typeof roomBriefSchema>;

export const roomAvailabilityQuerySchema = z.object({
  date: isoDateSchema.optional(),
  /** "Is it free at 12:00?" */
  at: timeSchema.optional(),
});

export const roomAvailabilitySchema = z.object({
  ...daySettings,
  date: z.string(),
  isWorkingDay: z.boolean(),
  at: timeSchema.nullable(),
  rooms: z.array(
    z.object({
      room: roomBriefSchema,
      /** Classes held in the room that day, in time order. */
      busy: z.array(classSessionSchema),
      /** Reservations of the room that day, in time order. */
      reserved: z.array(reservationSchema),
      /**
       * Only when a time was asked about: whether the room is free then, and
       * the stretch of time that answer holds for.
       */
      atTime: z
        .object({
          free: z.boolean(),
          from: timeSchema,
          until: timeSchema,
          /** What holds the room then: a class or a reservation. */
          sessionId: z.string().nullable(),
          reservationId: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
});
export type RoomAvailability = z.infer<typeof roomAvailabilitySchema>;

export const roomTimetableSchema = z.object({
  ...daySettings,
  room: roomBriefSchema,
  from: z.string(),
  to: z.string(),
  sessions: z.array(classSessionSchema),
  reservations: z.array(reservationSchema),
});
export type RoomTimetable = z.infer<typeof roomTimetableSchema>;
