import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128);

/** Body of POST /auth/signup and POST /auth/login. */
export const credentialsSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string()
});
export type PublicUser = z.infer<typeof publicUserSchema>;

/** Response of signup (201), login (200) and GET /me (200). */
export const authResponseSchema = z.object({ user: publicUserSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const SESSION_COOKIE_NAME = 'lumen_session';
