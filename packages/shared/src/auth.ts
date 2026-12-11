import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const PASSWORD_MIN_LENGTH = 10;
/** Upper bound keeps argon2 work bounded (a 100 KB password would be a cheap DoS). */
export const PASSWORD_MAX_LENGTH = 256;
/** Length in Unicode code points, so emoji and astral characters count as one. */
const codePoints = (s: string): number => [...s].length;
export const passwordSchema = z
  .string()
  .refine(
    (s) => codePoints(s) >= PASSWORD_MIN_LENGTH,
    `Password must be at least ${PASSWORD_MIN_LENGTH} characters`
  )
  .refine(
    (s) => codePoints(s) <= PASSWORD_MAX_LENGTH,
    `Password must be at most ${PASSWORD_MAX_LENGTH} characters`
  );

/** Body of POST /auth/signup (password policy enforced). */
export const credentialsSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});
export type Credentials = z.infer<typeof credentialsSchema>;

/** Body of POST /auth/login: no policy check, so a wrong or short password is just a 401. */
export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1)
    .refine((s) => codePoints(s) <= PASSWORD_MAX_LENGTH, 'Password is too long')
});
export type LoginInput = z.infer<typeof loginSchema>;

export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string()
});
export type PublicUser = z.infer<typeof publicUserSchema>;

/** Response of signup (201), login (200) and GET /me (200). */
export const authResponseSchema = z.object({ user: publicUserSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const SESSION_COOKIE_NAME = 'lumen_session';
