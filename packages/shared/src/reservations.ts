import { z } from 'zod';
import { isoDateSchema } from './academics';
import { WEEK_DAYS, routinePeriodSchema, timeSchema, toMinutes } from './routine';

// Room reservations (PRD sections 10 and 11): rooms held for something other
// than the weekly routine. Administrators make official reservations (exams,
// events, seminars), which outrank class reservations and class changes; a
// Class Representative can take a free room for their batch.

export const RESERVATION_PURPOSES = [
  'EXAM',
  'EVENT',
  'MEETING',
  'SEMINAR',
  'WORKSHOP',
  'CLASS',
  'OTHER',
] as const;
export const reservationPurposeSchema = z.enum(RESERVATION_PURPOSES);
export type ReservationPurpose = z.infer<typeof reservationPurposeSchema>;

export const RESERVATION_PURPOSE_LABELS: Record<ReservationPurpose, string> = {
  EXAM: 'Examination',
  EVENT: 'Department event',
  MEETING: 'Meeting',
  SEMINAR: 'Seminar',
  WORKSHOP: 'Workshop',
  CLASS: 'Extra class',
  OTHER: 'Other official activity',
};

export const RESERVATION_STATUSES = ['ACTIVE', 'RELEASED'] as const;

/** The rules a class reservation (made for a batch) must follow. */
export const RESERVATION_RULES = {
  /** How far ahead a class reservation can be made. */
  classMaxDaysAhead: 14,
  /** Longest class reservation. */
  classMaxMinutes: 180,
  /** Upcoming class reservations a batch can hold at once. */
  classMaxActivePerBatch: 6,
  /** How far ahead an official reservation can be made. */
  officialMaxDaysAhead: 366,
  /** Official reservations fall between these times. */
  officialDayStart: '07:00',
  officialDayEnd: '22:00',
  /** Times are on a 5-minute grid. */
  stepMinutes: 5,
} as const;

const personSchema = z.object({ id: z.string(), fullName: z.string() });

export const reservationSchema = z.object({
  id: z.string(),
  room: z.object({ id: z.string(), code: z.string() }),
  date: z.string(),
  start: timeSchema,
  end: timeSchema,
  purpose: reservationPurposeSchema,
  isOfficial: z.boolean(),
  title: z.string(),
  details: z.string().nullable(),
  /** The batch a class reservation is for ("CSE 2021 4/1"). */
  batch: z
    .object({ id: z.string(), name: z.string(), semesterCode: z.string().nullable() })
    .nullable(),
  section: z.string(),
  course: z.object({ offeringId: z.string(), code: z.string(), title: z.string() }).nullable(),
  reservedBy: personSchema,
  createdAt: z.string(),
  status: z.enum(RESERVATION_STATUSES),
  releasedAt: z.string().nullable(),
  releasedBy: personSchema.nullable(),
  releaseReason: z.string().nullable(),
  /** Whether the person asking may release it now. */
  canRelease: z.boolean(),
});
export type Reservation = z.infer<typeof reservationSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

export const createReservationRequestSchema = z
  .object({
    roomId: z.uuid('Choose a room.'),
    date: isoDateSchema,
    start: timeSchema,
    end: timeSchema,
    purpose: reservationPurposeSchema,
    title: z
      .string()
      .trim()
      .min(3, 'Say what the room is for (at least 3 characters).')
      .max(120, 'Use at most 120 characters.'),
    details: optionalText(1000),
    /** Required for an extra class: the batch it is for. */
    batchId: z.uuid().optional().nullable(),
    section: z
      .string()
      .regex(/^[A-Z]?$/, 'A section is one capital letter.')
      .default(''),
    offeringId: z.uuid().optional().nullable(),
    /**
     * Administrators only: release class reservations in the way. Classes in
     * the routine and other official reservations are never pushed aside.
     */
    override: z.boolean().default(false),
  })
  .refine((value) => toMinutes(value.start) < toMinutes(value.end), {
    path: ['end'],
    message: 'The end must be after the start.',
  })
  .refine(
    (value) =>
      toMinutes(value.start) % RESERVATION_RULES.stepMinutes === 0 &&
      toMinutes(value.end) % RESERVATION_RULES.stepMinutes === 0,
    { path: ['start'], message: 'Use times on a 5-minute mark.' },
  );
export type CreateReservationRequest = z.input<typeof createReservationRequestSchema>;

export const releaseReservationRequestSchema = z.object({ reason: optionalText(300) });
export type ReleaseReservationRequest = z.input<typeof releaseReservationRequestSchema>;

export const reservationListQuerySchema = z.object({
  /** Upcoming (default), or past and released ones. */
  view: z.enum(['upcoming', 'past']).default('upcoming'),
  roomId: z.uuid().optional(),
  /** Only reservations I made or that are for my batches. */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const reservationListSchema = z.object({ items: z.array(reservationSchema) });
export type ReservationList = z.infer<typeof reservationListSchema>;

/** What the person asking may reserve, for the reservation form. */
export const reservationOptionsSchema = z.object({
  today: z.string(),
  /** May make official reservations (administrators). */
  official: z.boolean(),
  /** Batches they may reserve extra classes for. */
  batches: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      semesterCode: z.string().nullable(),
      sections: z.array(z.string()),
      offerings: z.array(
        z.object({ id: z.string(), code: z.string(), title: z.string(), section: z.string() }),
      ),
    }),
  ),
  periods: z.array(routinePeriodSchema),
  workingDays: z.array(z.enum(WEEK_DAYS)),
});
export type ReservationOptions = z.infer<typeof reservationOptionsSchema>;

/** What stands in the way of a reservation, one line per clash. */
export const reservationClashSchema = z.object({
  kind: z.enum(['CLASS', 'RESERVATION', 'BATCH']),
  message: z.string(),
  /** A class reservation an administrator can override. */
  overridable: z.boolean(),
});
export type ReservationClash = z.infer<typeof reservationClashSchema>;
