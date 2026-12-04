import { z } from 'zod';

// ───────────────────────── Codes and labels ─────────────────────────

/**
 * Puts a course code into the one form the system stores:
 *   "cse310"          → "CSE 310"
 *   "CSE 06131133"    → "CSE 0613 1133"
 *   "EEE 0713 1109d"  → "EEE 0713 1109D"
 * Returns null when the text is not a course code.
 */
export function normalizeCourseCode(raw: string): string | null {
  const compact = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  const match = /^([A-Z]{2,6})\s*([0-9][0-9 ]*[0-9])\s*([A-Z]?)$/.exec(compact);
  if (!match) return null;
  const [, prefix, digitPart, suffix] = match;
  const digits = digitPart!.replace(/ /g, '');
  if (digits.length === 8) return `${prefix} ${digits.slice(0, 4)} ${digits.slice(4)}${suffix}`;
  if (digits.length === 3 || digits.length === 4) return `${prefix} ${digits}${suffix}`;
  return null;
}

export const courseCodeSchema = z.string().transform((value, context) => {
  const code = normalizeCourseCode(value);
  if (!code) {
    context.addIssue({
      code: 'custom',
      message: 'Write the course code like CSE 310 or CSE 0613 1133.',
    });
    return z.NEVER;
  }
  return code;
});

/** "2021-2022", "2021 - 22" → "2021-22". Returns null when it is not a session. */
export function normalizeSession(raw: string): string | null {
  const match = /^\s*(\d{4})\s*[-–/]\s*(\d{2}|\d{4})\s*$/.exec(raw);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2]!.slice(-2));
  if ((first + 1) % 100 !== second) return null;
  return `${first}-${String(second).padStart(2, '0')}`;
}

export const sessionSchema = z.string().transform((value, context) => {
  const session = normalizeSession(value);
  if (!session) {
    context.addIssue({ code: 'custom', message: 'Write the session like 2021-22.' });
    return z.NEVER;
  }
  return session;
});

/** "3-2" for year 3, term 2. */
export const semesterCode = (yearLevel: number, term: number) => `${yearLevel}-${term}`;

/** Section of a split batch or course: one capital letter, or empty for none. */
export const sectionSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim().toUpperCase() : value),
  z.union([z.literal(''), z.string().regex(/^[A-Z]$/, 'A section is a single letter, like A.')]),
);

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-07-05.')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    // Round-trip check: "2026-02-30" would otherwise roll over into March.
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'That date does not exist.');

/** A date written YYYY-MM-DD; an empty box means "not set". */
export const optionalDateSchema = z.preprocess(
  (value) => (value === '' || value === undefined ? null : value),
  isoDateSchema.nullable(),
);

export const COURSE_TYPES = ['THEORY', 'LAB', 'PROJECT', 'VIVA', 'OTHER'] as const;
export const courseTypeSchema = z.enum(COURSE_TYPES);
export type CourseType = z.infer<typeof courseTypeSchema>;

export const SEMESTER_STATUSES = ['UPCOMING', 'ACTIVE', 'COMPLETED', 'ARCHIVED'] as const;
export const semesterStatusSchema = z.enum(SEMESTER_STATUSES);
export type SemesterStatus = z.infer<typeof semesterStatusSchema>;

// ───────────────────────────── Departments ─────────────────────────────

export const departmentSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  batchCount: z.number(),
  courseCount: z.number(),
  teacherCount: z.number(),
});
export type Department = z.infer<typeof departmentSchema>;
export const departmentListSchema = z.object({ items: z.array(departmentSchema) });

const departmentNameSchema = z.string().trim().min(2, 'Enter the department name.').max(120);

export const createDepartmentRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2,6}$/, 'The code is 2 to 6 letters, like CSE.')),
  name: departmentNameSchema,
});
export const updateDepartmentRequestSchema = z.object({ name: departmentNameSchema });

// ───────────────────────────── Batches ─────────────────────────────

const semesterBriefSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: semesterStatusSchema,
});

export const batchSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  admissionSession: z.string(),
  status: z.enum(['ACTIVE', 'GRADUATED']),
  department: z.object({ id: z.string(), code: z.string() }),
  studentCount: z.number(),
  semesterCount: z.number(),
  /** The running semester, or the latest one when none is running. */
  currentSemester: semesterBriefSchema.nullable(),
});
export type BatchSummary = z.infer<typeof batchSummarySchema>;
export const batchListSchema = z.object({ items: z.array(batchSummarySchema) });

export const semesterSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  yearLevel: z.number(),
  term: z.number(),
  academicSession: z.string(),
  status: semesterStatusSchema,
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  offeringCount: z.number(),
  enrollmentCount: z.number(),
});
export type SemesterSummary = z.infer<typeof semesterSummarySchema>;

export const batchDetailSchema = batchSummarySchema.extend({
  semesters: z.array(semesterSummarySchema),
  /** Students per section; section null means "not assigned". */
  sections: z.array(z.object({ section: z.string().nullable(), count: z.number() })),
});
export type BatchDetail = z.infer<typeof batchDetailSchema>;

const batchNameSchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(2, 'Enter the batch name, like CSE 2021.').max(60));

export const createBatchRequestSchema = z.object({
  departmentId: z.uuid('Choose a department.'),
  name: batchNameSchema,
  admissionSession: sessionSchema,
});
export type CreateBatchRequest = z.infer<typeof createBatchRequestSchema>;

export const updateBatchRequestSchema = z
  .object({
    name: batchNameSchema,
    admissionSession: sessionSchema,
    status: z.enum(['ACTIVE', 'GRADUATED']),
  })
  .partial();
export type UpdateBatchRequest = z.infer<typeof updateBatchRequestSchema>;

// ───────────────────────────── Semesters ─────────────────────────────

const datesInOrder = (value: { startDate?: string | null; endDate?: string | null }) =>
  !value.startDate || !value.endDate || value.endDate > value.startDate;

export const createSemesterRequestSchema = z
  .object({
    yearLevel: z.coerce.number().int().min(1).max(4),
    term: z.coerce.number().int().min(1).max(2),
    academicSession: sessionSchema,
    startDate: optionalDateSchema,
    endDate: optionalDateSchema,
    status: z.enum(['UPCOMING', 'ACTIVE']).default('UPCOMING'),
  })
  .refine(datesInOrder, {
    path: ['endDate'],
    message: 'The end date must be after the start date.',
  })
  .refine((v) => (v.startDate === null) === (v.endDate === null), {
    path: ['endDate'],
    message: 'Give both dates, or neither.',
  })
  .refine((v) => v.status !== 'ACTIVE' || v.startDate !== null, {
    path: ['startDate'],
    message: 'A running semester needs its start and end dates.',
  });
export type CreateSemesterRequest = z.infer<typeof createSemesterRequestSchema>;

export const updateSemesterRequestSchema = z
  .object({
    academicSession: sessionSchema,
    startDate: optionalDateSchema,
    endDate: optionalDateSchema,
    status: z.enum(['UPCOMING', 'ACTIVE', 'COMPLETED']),
  })
  .partial()
  .refine(datesInOrder, {
    path: ['endDate'],
    message: 'The end date must be after the start date.',
  });
export type UpdateSemesterRequest = z.infer<typeof updateSemesterRequestSchema>;

export const offeringTeacherSchema = z.object({
  teacherId: z.string(),
  userId: z.string(),
  fullName: z.string(),
  initials: z.string().nullable(),
  isPrimary: z.boolean(),
});

export const offeringSummarySchema = z.object({
  id: z.string(),
  section: z.string(),
  credits: z.number(),
  course: z.object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    type: courseTypeSchema,
    departmentCode: z.string(),
  }),
  teachers: z.array(offeringTeacherSchema),
  enrolledCount: z.number(),
  withdrawnCount: z.number(),
});
export type OfferingSummary = z.infer<typeof offeringSummarySchema>;

export const semesterDetailSchema = semesterSummarySchema.extend({
  batch: z.object({
    id: z.string(),
    name: z.string(),
    admissionSession: z.string(),
    departmentCode: z.string(),
    studentCount: z.number(),
  }),
  offerings: z.array(offeringSummarySchema),
});
export type SemesterDetail = z.infer<typeof semesterDetailSchema>;

// ───────────────────────────── Courses ─────────────────────────────

export const courseSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  credits: z.number(),
  type: courseTypeSchema,
  theoryHours: z.number().nullable(),
  labHours: z.number().nullable(),
  yearLevel: z.number().nullable(),
  term: z.number().nullable(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  department: z.object({ id: z.string(), code: z.string() }),
  offeringCount: z.number(),
});
export type Course = z.infer<typeof courseSchema>;

export const courseListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  departmentId: z.uuid().optional(),
  yearLevel: z.coerce.number().int().min(1).max(4).optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  /** Large pages are allowed so pickers can load the whole catalogue. */
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export const courseListSchema = z.object({
  items: z.array(courseSchema),
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
});
export type CourseList = z.infer<typeof courseListSchema>;

const optionalHours = z.preprocess(
  (value) => (value === '' || value === undefined ? null : value),
  z.coerce.number().min(0, 'Hours cannot be negative.').max(20).nullable(),
);
const optionalLevel = (max: number) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.coerce.number().int().min(1).max(max).nullable(),
  );

const courseFields = {
  code: courseCodeSchema,
  title: z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(2, 'Enter the course title.').max(200)),
  credits: z.coerce
    .number('Enter the credits.')
    .gt(0, 'Credits must be more than 0.')
    .max(20, 'Credits cannot be more than 20.'),
  type: courseTypeSchema,
  theoryHours: optionalHours,
  labHours: optionalHours,
  yearLevel: optionalLevel(4),
  term: optionalLevel(2),
  description: z.preprocess(
    (value) =>
      value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value,
    z.string().trim().max(2000).nullable(),
  ),
};

export const createCourseRequestSchema = z.object({
  ...courseFields,
  departmentId: z.uuid('Choose a department.').optional(),
});
export type CreateCourseRequest = z.infer<typeof createCourseRequestSchema>;

export const updateCourseRequestSchema = z
  .object({ ...courseFields, isActive: z.boolean() })
  .partial();
export type UpdateCourseRequest = z.infer<typeof updateCourseRequestSchema>;

// ───────────────────────── Offerings and enrolment ─────────────────────────

export const createOfferingRequestSchema = z.object({
  courseId: z.uuid('Choose a course.'),
  section: sectionSchema.default(''),
  /** Teacher profile ids; the first is the primary teacher. */
  teacherIds: z.array(z.uuid()).max(5).default([]),
});
export type CreateOfferingRequest = z.infer<typeof createOfferingRequestSchema>;

export const setOfferingTeachersRequestSchema = z
  .object({
    teachers: z
      .array(z.object({ teacherId: z.uuid(), isPrimary: z.boolean() }))
      .max(5, 'A course can have at most 5 teachers.'),
  })
  .refine(
    ({ teachers }) =>
      teachers.length === 0 || teachers.filter((teacher) => teacher.isPrimary).length === 1,
    { path: ['teachers'], message: 'Choose exactly one primary teacher.' },
  )
  .refine(({ teachers }) => new Set(teachers.map((t) => t.teacherId)).size === teachers.length, {
    path: ['teachers'],
    message: 'A teacher is listed twice.',
  });
export type SetOfferingTeachersRequest = z.infer<typeof setOfferingTeachersRequestSchema>;

export const enrollmentSchema = z.object({
  id: z.string(),
  status: z.enum(['ENROLLED', 'WITHDRAWN']),
  type: z.enum(['REGULAR', 'RETAKE']),
  enrolledAt: z.string(),
  withdrawnAt: z.string().nullable(),
  student: z.object({
    id: z.string(),
    userId: z.string(),
    fullName: z.string(),
    registrationNo: z.string(),
    classRoll: z.number().nullable(),
    section: z.string().nullable(),
    batchName: z.string(),
  }),
});
export type Enrollment = z.infer<typeof enrollmentSchema>;

export const offeringDetailSchema = offeringSummarySchema.extend({
  semester: z.object({
    id: z.string(),
    code: z.string(),
    academicSession: z.string(),
    status: semesterStatusSchema,
    batch: z.object({ id: z.string(), name: z.string(), departmentCode: z.string() }),
  }),
  enrollments: z.array(enrollmentSchema),
  /** Current students of the batch (and section) who are not enrolled yet. */
  notEnrolledCount: z.number(),
});
export type OfferingDetail = z.infer<typeof offeringDetailSchema>;

export const addEnrollmentsRequestSchema = z.object({
  registrationNos: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[0-9]{6,12}$/, 'Registration numbers are 6 to 12 digits.'),
    )
    .min(1, 'Enter at least one registration number.')
    .max(300),
});

export const enrollmentResultSchema = z.object({
  added: z.number(),
  reenrolled: z.number(),
  alreadyEnrolled: z.number(),
  notFound: z.array(z.string()),
  notCurrent: z.array(z.string()),
});
export type EnrollmentResult = z.infer<typeof enrollmentResultSchema>;

export const updateEnrollmentRequestSchema = z.object({
  status: z.enum(['ENROLLED', 'WITHDRAWN']),
});

// ───────────────────────────── Lookups ─────────────────────────────

export const academicLookupsSchema = z.object({
  homeDepartmentCode: z.string(),
  departments: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  teachers: z.array(
    z.object({
      id: z.string(),
      userId: z.string(),
      fullName: z.string(),
      initials: z.string().nullable(),
      designation: z.string(),
      departmentCode: z.string(),
    }),
  ),
});
export type AcademicLookups = z.infer<typeof academicLookupsSchema>;

// ───────────────────── Course distribution import ─────────────────────

const formBoolean = z.preprocess((value) => value === true || value === 'true', z.boolean());

export const courseImportOptionsSchema = z
  .object({
    mode: z.enum(['preview', 'commit']),
    sheet: z.string().max(100).optional(),
    /** Replace titles, credits and hours of courses already in the catalogue. */
    updateExisting: formBoolean.default(false),
    /** Teachers known only by initials are added as placeholders to complete later. */
    createMissingTeachers: formBoolean.default(true),
    /** Dates of the term the distribution is for; applied to semesters it creates. */
    startDate: optionalDateSchema.default(null),
    endDate: optionalDateSchema.default(null),
    /** Make the new semesters the running ones (needs the dates). */
    activate: formBoolean.default(false),
  })
  .refine((v) => (v.startDate === null) === (v.endDate === null), {
    path: ['endDate'],
    message: 'Give both dates, or neither.',
  })
  .refine(datesInOrder, {
    path: ['endDate'],
    message: 'The end date must be after the start date.',
  })
  .refine((v) => !v.activate || v.startDate !== null, {
    path: ['startDate'],
    message: 'Give the term dates to make the semesters running.',
  });
export type CourseImportOptions = z.infer<typeof courseImportOptionsSchema>;

export const courseImportRowSchema = z.object({
  rowNumber: z.number(),
  /** What happens to the course offering in this row. */
  action: z.enum(['CREATE', 'UPDATE', 'UNCHANGED', 'SKIP']),
  /** e.g. "3/2 (2022-23)". */
  semester: z.string().nullable(),
  /** Department whose students take the course, e.g. CSE, or EEE for a non-major course. */
  audience: z.string().nullable(),
  code: z.string().nullable(),
  title: z.string(),
  credits: z.number().nullable(),
  hours: z.string().nullable(),
  teachers: z.array(z.string()),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  changes: z.array(z.string()),
});
export type CourseImportRow = z.infer<typeof courseImportRowSchema>;

export const courseImportResultSchema = z.object({
  mode: z.enum(['preview', 'commit']),
  fileName: z.string(),
  sheetName: z.string(),
  sheetNames: z.array(z.string()),
  counts: z.object({
    rows: z.number(),
    offeringsCreate: z.number(),
    offeringsUpdate: z.number(),
    offeringsUnchanged: z.number(),
    skip: z.number(),
    coursesCreate: z.number(),
    coursesUpdate: z.number(),
    withWarnings: z.number(),
  }),
  newDepartments: z.array(z.string()),
  newBatches: z.array(
    z.object({ name: z.string(), session: z.string(), departmentCode: z.string() }),
  ),
  newSemesters: z.array(z.object({ label: z.string(), status: semesterStatusSchema })),
  /** Parts of the sheet left out on purpose, e.g. a Masters section. */
  notes: z.array(z.string()),
  newTeachers: z.array(z.string()),
  /** Teachers named in the file who are missing and will not be created. */
  unknownTeachers: z.array(z.string()),
  rows: z.array(courseImportRowSchema),
});
export type CourseImportResult = z.infer<typeof courseImportResultSchema>;
