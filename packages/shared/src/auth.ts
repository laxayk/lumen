import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const PASSWORD_MIN_LENGTH = 10;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(128);

/** Body of POST /auth/signup (password policy enforced). */
export const credentialsSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});
export type Credentials = z.infer<typeof credentialsSchema>;

/** Body of POST /auth/login: no policy check, so a wrong or short password is just a 401. */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128)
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
