import { z } from 'zod';
import { emailSchema, roleSchema } from './auth';

export const USER_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED'] as const;
export const userStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof userStatusSchema>;

// ───────────────────────── Field rules ─────────────────────────

export const fullNameSchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(2, 'Enter the full name.').max(120, 'That name is too long.'));

/** Optional e-mail: an empty box means "no address on record". */
export const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  emailSchema.nullable(),
);

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{6,18}[0-9]$/, 'Enter a valid phone number, for example 01712345678.');

export const optionalPhoneSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  phoneSchema.nullable(),
);

export const registrationNoSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6,12}$/, 'A registration number is 6 to 12 digits.');

/**
 * The department's rule for sections: the last three digits of the
 * registration number (the serial within the batch), odd → A, even → B.
 * 2021331001 → A, 2021331002 → B.
 */
export function sectionFromRegistration(registrationNo: string): 'A' | 'B' {
  const serial = Number(registrationNo.slice(-3));
  return serial % 2 === 1 ? 'A' : 'B';
}

export const optionalClassRollSchema = z.preprocess(
  (value) => (value === '' || value === undefined ? null : value),
  z.coerce.number().int().min(1, 'Class roll starts at 1.').max(999).nullable(),
);

/** Section letter of a split batch; an empty box means "none". */
export const optionalSectionSchema = z.preprocess(
  (value) =>
    value === undefined || (typeof value === 'string' && value.trim() === '')
      ? null
      : typeof value === 'string'
        ? value.trim().toUpperCase()
        : value,
  z
    .string()
    .regex(/^[A-Z]$/, 'A section is a single letter, like A.')
    .nullable(),
);

export const designationSchema = z
  .string()
  .trim()
  .min(2, 'Enter the designation, for example Lecturer.')
  .max(80);

/** Short code used on the printed routine, e.g. MSR. */
export const optionalInitialsSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2,6}$/, 'Initials are 2 to 6 letters, for example MSR.'))
    .nullable(),
);

// ───────────────────────── Listing ─────────────────────────

export const adminUserListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  /** CR is not an account role, but it is a useful filter. */
  role: z.enum(['STUDENT', 'TEACHER', 'ADMIN', 'CR']).optional(),
  status: userStatusSchema.optional(),
  batchId: z.uuid().optional(),
  /** "no" lists people who cannot be given an account yet. */
  hasEmail: z.enum(['yes', 'no']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminUserSummarySchema = z.object({
  id: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  status: userStatusSchema,
  roles: z.array(roleSchema),
  lastLoginAt: z.string().nullable(),
  student: z
    .object({
      registrationNo: z.string(),
      classRoll: z.number().nullable(),
      section: z.string().nullable(),
      batchId: z.string(),
      batchName: z.string(),
      status: z.string(),
      isClassRepresentative: z.boolean(),
    })
    .nullable(),
  teacher: z
    .object({
      designation: z.string(),
      initials: z.string().nullable(),
      departmentId: z.string(),
      departmentCode: z.string(),
      isActive: z.boolean(),
    })
    .nullable(),
});
export type AdminUserSummary = z.infer<typeof adminUserSummarySchema>;

export const adminUserListSchema = z.object({
  items: z.array(adminUserSummarySchema),
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
});
export type AdminUserList = z.infer<typeof adminUserListSchema>;

export const adminUserDetailSchema = adminUserSummarySchema.extend({
  createdAt: z.string(),
  activatedAt: z.string().nullable(),
  /** True while wrong passwords have temporarily locked sign-in. */
  isLocked: z.boolean(),
  /** When an unused activation link is outstanding, the time it stops working. */
  activationLinkExpiresAt: z.string().nullable(),
  /** True when this is the signed-in administrator's own account. */
  isSelf: z.boolean(),
});
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;

// ───────────────────────── Create / update ─────────────────────────

const personFields = {
  fullName: fullNameSchema,
  email: optionalEmailSchema,
  phone: optionalPhoneSchema,
};

export const createUserRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('STUDENT'),
    ...personFields,
    registrationNo: registrationNoSchema,
    classRoll: optionalClassRollSchema,
    section: optionalSectionSchema,
    batchId: z.uuid('Choose a batch.'),
  }),
  z.object({
    kind: z.literal('TEACHER'),
    ...personFields,
    designation: designationSchema,
    initials: optionalInitialsSchema,
    departmentId: z.uuid('Choose a department.'),
    /** Also make this teacher a department administrator. */
    isAdmin: z.boolean().default(false),
  }),
  z.object({
    // An administrator who is neither a teacher nor a student (technical staff).
    kind: z.literal('STAFF'),
    fullName: fullNameSchema,
    email: emailSchema,
    phone: optionalPhoneSchema,
  }),
]);
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

/** Every field is optional; only the ones sent are changed. */
export const updateUserRequestSchema = z
  .object({
    fullName: fullNameSchema,
    email: optionalEmailSchema,
    phone: optionalPhoneSchema,
    // Student
    registrationNo: registrationNoSchema,
    classRoll: optionalClassRollSchema,
    section: optionalSectionSchema,
    batchId: z.uuid(),
    studentStatus: z.enum(['ACTIVE', 'GRADUATED', 'WITHDRAWN']),
    // Teacher
    designation: designationSchema,
    initials: optionalInitialsSchema,
    departmentId: z.uuid(),
  })
  .partial();
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

export const setAdminRoleRequestSchema = z.object({ isAdmin: z.boolean() });
export const setClassRepresentativeRequestSchema = z.object({
  isClassRepresentative: z.boolean(),
});

export const activationLinkResponseSchema = z.object({
  link: z.string(),
  expiresAt: z.string(),
  email: z.string(),
  fullName: z.string(),
});
export type ActivationLinkResponse = z.infer<typeof activationLinkResponseSchema>;

// ───────────────────────── Lookups for forms ─────────────────────────

export const adminLookupsSchema = z.object({
  batches: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      admissionSession: z.string(),
      studentCount: z.number(),
    }),
  ),
  departments: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  /** Code of the department this installation serves. */
  homeDepartmentCode: z.string(),
});
export type AdminLookups = z.infer<typeof adminLookupsSchema>;

// ───────────────────────── Spreadsheet import ─────────────────────────

export const IMPORT_KINDS = ['STUDENTS', 'TEACHERS'] as const;
export const importKindSchema = z.enum(IMPORT_KINDS);
export type ImportKind = z.infer<typeof importKindSchema>;

export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 2000;

const formBoolean = z.preprocess((value) => value === true || value === 'true', z.boolean());

/** Text fields sent alongside the uploaded file. */
export const importOptionsSchema = z
  .object({
    kind: importKindSchema,
    /** "preview" changes nothing; "commit" saves. */
    mode: z.enum(['preview', 'commit']),
    /** Worksheet to read; the first one when omitted. */
    sheet: z.string().max(100).optional(),
    /** Replace name, phone and e-mail of people who already exist with the file's values. */
    updateExisting: formBoolean.default(false),
    /** Turn names typed in CAPITALS into normal capitalisation (Md. Delwar Jahan). */
    properCaseNames: z.preprocess((value) => value !== false && value !== 'false', z.boolean()),
    // Students: an existing batch, or details of a new one to create.
    batchId: z.uuid().optional(),
    newBatchName: z.string().trim().min(2).max(60).optional(),
    newBatchSession: z
      .string()
      .trim()
      .regex(/^[0-9]{4}-[0-9]{2}$/, 'Write the session like 2021-22.')
      .optional(),
    // Teachers: department used when the file has no department column.
    departmentId: z.uuid().optional(),
  })
  .superRefine((value, context) => {
    if (
      value.kind === 'STUDENTS' &&
      !value.batchId &&
      !(value.newBatchName && value.newBatchSession)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['batchId'],
        message: 'Choose a batch, or give a name and session for a new one.',
      });
    }
  });
export type ImportOptions = z.infer<typeof importOptionsSchema>;

export const importRowSchema = z.object({
  /** Row number in the spreadsheet, as the administrator sees it. */
  rowNumber: z.number(),
  /** What committing will do with this row. */
  action: z.enum(['CREATE', 'UPDATE', 'UNCHANGED', 'SKIP']),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  registrationNo: z.string().nullable(),
  classRoll: z.number().nullable(),
  section: z.string().nullable(),
  designation: z.string().nullable(),
  initials: z.string().nullable(),
  /** Problems that stop the row from being imported. */
  errors: z.array(z.string()),
  /** Things the administrator should know; the row is still imported. */
  warnings: z.array(z.string()),
  /** For UPDATE rows: what will change. */
  changes: z.array(z.string()),
});
export type ImportRow = z.infer<typeof importRowSchema>;

export const importResultSchema = z.object({
  mode: z.enum(['preview', 'commit']),
  kind: importKindSchema,
  fileName: z.string(),
  sheetName: z.string(),
  sheetNames: z.array(z.string()),
  /** Which spreadsheet column was used for each field, e.g. { email: "Email Address" }. */
  columns: z.record(z.string(), z.string()),
  /** Column headings in the file that were not used. */
  ignoredColumns: z.array(z.string()),
  batch: z.object({ id: z.string().nullable(), name: z.string(), isNew: z.boolean() }).nullable(),
  counts: z.object({
    total: z.number(),
    create: z.number(),
    update: z.number(),
    unchanged: z.number(),
    skip: z.number(),
    withWarnings: z.number(),
    withoutEmail: z.number(),
  }),
  rows: z.array(importRowSchema),
});
export type ImportResult = z.infer<typeof importResultSchema>;
