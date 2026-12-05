import { z } from 'zod';
import { isoDateSchema } from './academics';
import { WEEK_DAYS, routinePeriodSchema, timeSchema, toMinutes } from './routine';
import { classSessionSchema } from './schedule';

// Changes to single dated classes (PRD section 8): the CR, after agreeing it
// with the teacher, or the teacher, or an administrator moves a class to
// another time or room, or cancels it. The previous schedule is kept.

export const SCHEDULE_CHANGE_KINDS = ['MOVED', 'CANCELLED', 'RESTORED'] as const;

export const SCHEDULE_CHANGE_RULES = {
  /** Longest a moved class can be. */
  maxMinutes: 240,
  /** Administrators can move classes outside class hours, within these. */
  officialDayStart: '07:00',
  officialDayEnd: '22:00',
  stepMinutes: 5,
} as const;

const reasonSchema = z
  .string()
  .trim()
  .max(300, 'Use at most 300 characters.')
  .optional()
  .nullable()
  .transform((value) => (value ? value : null));

/** Where a class should go: a new date and time, and a room (or a place outside our rooms). */
export const moveSessionRequestSchema = z
  .object({
    date: isoDateSchema,
    start: timeSchema,
    end: timeSchema,
    roomId: z.uuid().nullable(),
    location: z
      .string()
      .trim()
      .max(60, 'Use at most 60 characters.')
      .optional()
      .nullable()
      .transform((value) => (value ? value : null)),
    reason: reasonSchema,
  })
  .refine((value) => toMinutes(value.start) < toMinutes(value.end), {
    path: ['end'],
    message: 'The end must be after the start.',
  })
  .refine(
    (value) =>
      toMinutes(value.start) % SCHEDULE_CHANGE_RULES.stepMinutes === 0 &&
      toMinutes(value.end) % SCHEDULE_CHANGE_RULES.stepMinutes === 0,
    { path: ['start'], message: 'Use times on a 5-minute mark.' },
  )
  .refine((value) => value.roomId !== null || value.location !== null, {
    path: ['roomId'],
    message: 'Choose a room, or say where the class is held.',
  });
export type MoveSessionRequest = z.input<typeof moveSessionRequestSchema>;

export const cancelSessionRequestSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Say why the class is cancelled; students see it.')
    .max(300, 'Use at most 300 characters.'),
});
export type CancelSessionRequest = z.input<typeof cancelSessionRequestSchema>;

export const restoreSessionRequestSchema = z.object({ reason: reasonSchema });
export type RestoreSessionRequest = z.input<typeof restoreSessionRequestSchema>;

/** Why a class cannot go where it was asked to. */
export const scheduleClashSchema = z.object({
  kind: z.enum(['ROOM', 'TEACHER', 'BATCH', 'SAME_CLASS']),
  message: z.string(),
});
export type ScheduleClash = z.infer<typeof scheduleClashSchema>;

/** The answer to "can this class go there?", before confirming. */
export const scheduleCheckSchema = z.object({
  ok: z.boolean(),
  clashes: z.array(scheduleClashSchema),
});
export type ScheduleCheck = z.infer<typeof scheduleCheckSchema>;

const placeSchema = z.object({
  date: z.string(),
  start: timeSchema,
  end: timeSchema,
  room: z.object({ id: z.string(), code: z.string() }).nullable(),
  location: z.string().nullable(),
});
export type SessionPlace = z.infer<typeof placeSchema>;

/** One entry of a class's history. */
export const scheduleChangeSchema = z.object({
  id: z.string(),
  kind: z.enum(SCHEDULE_CHANGE_KINDS),
  sessionId: z.string(),
  course: z.object({ code: z.string(), title: z.string() }),
  section: z.string(),
  batch: z.object({ id: z.string(), name: z.string(), semesterCode: z.string() }),
  from: placeSchema,
  to: placeSchema,
  reason: z.string().nullable(),
  changedBy: z.object({ id: z.string(), fullName: z.string() }),
  createdAt: z.string(),
});
export type ScheduleChange = z.infer<typeof scheduleChangeSchema>;

/** One class with its history, for the change page. */
export const sessionDetailSchema = z.object({
  today: z.string(),
  session: classSessionSchema,
  history: z.array(scheduleChangeSchema),
  /** Administrators may move classes outside class hours and working days. */
  official: z.boolean(),
  semester: z.object({ startDate: z.string().nullable(), endDate: z.string().nullable() }),
  periods: z.array(routinePeriodSchema),
  workingDays: z.array(z.enum(WEEK_DAYS)),
});
export type SessionDetail = z.infer<typeof sessionDetailSchema>;

/** Classes the person can change soon, and recent changes to classes they are part of. */
export const scheduleChangesOverviewSchema = z.object({
  today: z.string(),
  from: z.string(),
  to: z.string(),
  changeable: z.array(classSessionSchema),
  recent: z.array(scheduleChangeSchema),
});
export type ScheduleChangesOverview = z.infer<typeof scheduleChangesOverviewSchema>;
