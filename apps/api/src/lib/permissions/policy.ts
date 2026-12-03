/**
 * The single source of truth for "who may do what" (PRD sections 4 and 34).
 *
 * Every protected action has one entry. An entry names the kind of thing the
 * action applies to (its scope) and the relationships that allow it (its
 * grants). The backend checks these on every request; the web app only hides
 * buttons and is never trusted.
 *
 * Grants:
 *   ADMIN             department administrator
 *   TEACHER           any teacher
 *   STUDENT           any student
 *   AUTHENTICATED     anyone signed in
 *   OFFERING_TEACHER  teaches this course offering
 *   OFFERING_STUDENT  currently enrolled in this course offering
 *   OFFERING_CR       Class Representative of the batch this offering belongs to
 *   BATCH_CR          Class Representative of this batch
 *   BATCH_STUDENT     student of this batch
 */

export type GlobalGrant = 'ADMIN' | 'TEACHER' | 'STUDENT' | 'AUTHENTICATED';
export type OfferingGrant = GlobalGrant | 'OFFERING_TEACHER' | 'OFFERING_STUDENT' | 'OFFERING_CR';
export type BatchGrant = GlobalGrant | 'BATCH_CR' | 'BATCH_STUDENT';

type PermissionDefinition =
  | { scope: 'global'; grants: readonly GlobalGrant[] }
  | { scope: 'offering'; grants: readonly OfferingGrant[] }
  | { scope: 'batch'; grants: readonly BatchGrant[] };

const global = (...grants: GlobalGrant[]) => ({ scope: 'global', grants }) as const;
const offering = (...grants: OfferingGrant[]) => ({ scope: 'offering', grants }) as const;
const batch = (...grants: BatchGrant[]) => ({ scope: 'batch', grants }) as const;

export const POLICY = {
  // ── Administration (PRD 4.4) ────────────────────────────────────
  'user.manage': global('ADMIN'),
  'role.assign': global('ADMIN'),
  'batch.manage': global('ADMIN'),
  'semester.manage': global('ADMIN'),
  'course.manage': global('ADMIN'),
  'enrollment.manage': global('ADMIN'),
  'room.manage': global('ADMIN'),
  'routine.manage': global('ADMIN'),
  'settings.manage': global('ADMIN'),
  'audit.view.all': global('ADMIN'),
  /** Official reservations (events, exams, seminars) that outrank class changes. */
  'room.reserve.official': global('ADMIN'),
  'notice.create.department': global('ADMIN'),
  'routine.view.department': global('ADMIN', 'TEACHER'),

  // ── Open to everyone signed in ──────────────────────────────────
  'room.availability.view': global('AUTHENTICATED'),
  'search.use': global('AUTHENTICATED'),
  'questionbank.view': global('AUTHENTICATED'),
  'questionbank.upload': global('AUTHENTICATED'),

  // ── One course offering ─────────────────────────────────────────
  'offering.view': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_STUDENT', 'OFFERING_CR'),
  'offering.roster.view': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_CR'),
  'material.view': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_STUDENT', 'OFFERING_CR'),
  'material.upload': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_CR'),
  'material.delete': offering('ADMIN', 'OFFERING_TEACHER'),
  'assignment.view': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_STUDENT', 'OFFERING_CR'),
  'assignment.manage': offering('ADMIN', 'OFFERING_TEACHER'),
  'assignment.submit': offering('OFFERING_STUDENT'),
  'notice.create.course': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_CR'),
  'poll.create.course': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_CR'),
  'poll.vote.course': offering('OFFERING_STUDENT'),
  /** Move or cancel a class of this offering. */
  'schedule.change': offering('ADMIN', 'OFFERING_TEACHER', 'OFFERING_CR'),
  // Academic records: teachers of the course only (plus administrators for
  // corrections). A Class Representative is never an academic authority.
  'attendance.manage': offering('ADMIN', 'OFFERING_TEACHER'),
  'attendance.view.own': offering('OFFERING_STUDENT'),
  'marks.manage': offering('ADMIN', 'OFFERING_TEACHER'),
  'result.view.own': offering('OFFERING_STUDENT'),
  'review.request': offering('OFFERING_STUDENT'),
  'review.respond': offering('ADMIN', 'OFFERING_TEACHER'),
  'audit.view.offering': offering('ADMIN', 'OFFERING_TEACHER'),

  // ── One batch ───────────────────────────────────────────────────
  'batch.routine.view': batch('ADMIN', 'TEACHER', 'BATCH_STUDENT', 'BATCH_CR'),
  /** Reserve a free room for a class of this batch. */
  'room.reserve.class': batch('ADMIN', 'BATCH_CR'),
  'notice.create.batch': batch('ADMIN', 'BATCH_CR'),
  /** Send this batch's "Tomorrow's classes" message now. */
  'routine.digest.send': batch('ADMIN', 'BATCH_CR'),
  'poll.create.batch': batch('ADMIN', 'BATCH_CR'),
  'poll.vote.batch': batch('BATCH_STUDENT'),
  'questionbank.moderate': batch('ADMIN', 'BATCH_CR'),
} as const satisfies Record<string, PermissionDefinition>;

export type Permission = keyof typeof POLICY;

type ScopeKindOf<P extends Permission> = (typeof POLICY)[P]['scope'];

/** What must be supplied to check a permission: nothing, an offering, or a batch. */
export type ScopeFor<P extends Permission> =
  ScopeKindOf<P> extends 'offering'
    ? { offeringId: string }
    : ScopeKindOf<P> extends 'batch'
      ? { batchId: string }
      : undefined;

export type GlobalPermission = {
  [P in Permission]: ScopeKindOf<P> extends 'global' ? P : never;
}[Permission];
