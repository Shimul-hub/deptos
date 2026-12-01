import { z } from 'zod';

export const ROLES = ['STUDENT', 'TEACHER', 'ADMIN'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Passwords so common that they are refused outright. Compared in lower case. */
const COMMON_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  '11111111',
  '00000000',
  '87654321',
  'password',
  'password1',
  'password123',
  'passw0rd',
  'qwertyui',
  'qwerty123',
  'qwertyuiop',
  'asdfghjk',
  'iloveyou',
  'admin123',
  'administrator',
  'welcome1',
  'welcome123',
  'letmein1',
  'abcd1234',
  'abc12345',
  '1q2w3e4r',
  '1qaz2wsx',
  'sust1234',
  'sustcse1',
  'bangladesh',
  'bangladesh1',
  'student123',
  'teacher123',
]);

export const emailSchema = z
  .string()
  .trim()
  .min(1, 'Enter your e-mail address.')
  .max(254, 'That e-mail address is too long.')
  .pipe(z.email('Enter a valid e-mail address.'))
  .transform((value) => value.toLowerCase());

export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters.`)
  .refine((value) => !COMMON_PASSWORDS.has(value.toLowerCase()), {
    message: 'That password is too common. Choose a different one.',
  })
  .refine((value) => new Set(value).size >= 4, {
    message: 'Use a wider mix of characters.',
  });

/** Link tokens are 32 random bytes in base64url form. */
export const linkTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{20,200}$/, 'This link is not valid.');

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const emailOnlyRequestSchema = z.object({ email: emailSchema });
export type EmailOnlyRequest = z.infer<typeof emailOnlyRequestSchema>;

export const verifyLinkRequestSchema = z.object({ token: linkTokenSchema });

export const setPasswordWithTokenRequestSchema = z.object({
  token: linkTokenSchema,
  password: newPasswordSchema,
});
export type SetPasswordWithTokenRequest = z.infer<typeof setPasswordWithTokenRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(PASSWORD_MAX_LENGTH),
  newPassword: newPasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** The signed-in person, as the web app sees them. */
export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  roles: z.array(roleSchema),
  student: z
    .object({
      registrationNo: z.string(),
      classRoll: z.number().nullable(),
      batchId: z.string(),
      batchName: z.string(),
      /** True when the student is a current Class Representative of their batch. */
      isClassRepresentative: z.boolean(),
    })
    .nullable(),
  teacher: z
    .object({
      designation: z.string(),
      initials: z.string().nullable(),
      departmentCode: z.string(),
    })
    .nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authResponseSchema = z.object({ user: authUserSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;

/** Shown on the activation / reset page before the person types a password. */
export const linkPreviewSchema = z.object({
  fullName: z.string(),
  email: z.string(),
});
export type LinkPreview = z.infer<typeof linkPreviewSchema>;

export const messageResponseSchema = z.object({ message: z.string() });
export type MessageResponse = z.infer<typeof messageResponseSchema>;

export const AUTH_ERROR_CODES = {
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',
  ACCESS_TOKEN_EXPIRED: 'ACCESS_TOKEN_EXPIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  LINK_INVALID: 'LINK_INVALID',
  BAD_ORIGIN: 'BAD_ORIGIN',
} as const;

/** Development-only view of e-mails the system would have sent. */
export const devOutboxSchema = z.object({
  messages: z.array(
    z.object({
      id: z.string(),
      to: z.string(),
      subject: z.string(),
      text: z.string(),
      link: z.string().nullable(),
      sentAt: z.string(),
    }),
  ),
});
export type DevOutbox = z.infer<typeof devOutboxSchema>;
