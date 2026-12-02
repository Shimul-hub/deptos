import { z } from 'zod';
import { roleSchema } from './auth';

export const profileCourseSchema = z.object({
  offeringId: z.string(),
  code: z.string(),
  title: z.string(),
  credits: z.number(),
  type: z.string(),
});

export const studentProfileViewSchema = z.object({
  registrationNo: z.string(),
  classRoll: z.number().nullable(),
  status: z.string(),
  batch: z.object({ id: z.string(), name: z.string(), admissionSession: z.string() }),
  isClassRepresentative: z.boolean(),
  /** The batch's running semester, e.g. "3-2"; null between semesters. */
  currentSemester: z
    .object({ id: z.string(), code: z.string(), academicSession: z.string() })
    .nullable(),
  /** Courses the student is enrolled in this semester. */
  courses: z.array(
    profileCourseSchema.extend({
      teachers: z.array(z.string()),
      isRetake: z.boolean(),
    }),
  ),
});

export const teacherProfileViewSchema = z.object({
  designation: z.string(),
  initials: z.string().nullable(),
  department: z.object({ code: z.string(), name: z.string() }),
  /** Courses being taught in running and upcoming semesters. */
  courses: z.array(
    profileCourseSchema.extend({
      batchName: z.string(),
      semesterCode: z.string(),
      studentCount: z.number(),
    }),
  ),
});

export const profileSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  /** Null for someone on record without an e-mail address (they cannot sign in yet). */
  email: z.string().nullable(),
  /** Only present for the person themself and administrators. */
  phone: z.string().nullable(),
  roles: z.array(roleSchema),
  student: studentProfileViewSchema.nullable(),
  teacher: teacherProfileViewSchema.nullable(),
  isSelf: z.boolean(),
});
export type Profile = z.infer<typeof profileSchema>;

export const updateOwnProfileRequestSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 -]{6,18}[0-9]$/, 'Enter a valid phone number, for example 01712345678.')
    .nullable(),
});
export type UpdateOwnProfileRequest = z.infer<typeof updateOwnProfileRequestSchema>;
