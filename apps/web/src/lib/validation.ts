export const MIN_PASSWORD_LENGTH = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return 'Enter your email address.';
  if (!EMAIL_RE.test(v)) return 'Enter a valid email address, like you@example.com.';
  return null;
}

/** Signup rule only. Login never reveals the rule, so it just requires a non-empty value. */
export function validateNewPassword(password: string): string | null {
  if (!password) return 'Choose a password.';
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters. Longer is better: a short phrase works well.`;
  return null;
}

export function validateLoginPassword(password: string): string | null {
  return password ? null : 'Enter your password.';
}

/** Only allow same-site relative redirects after login. */
export function safeNext(next: string | null | undefined, fallback = '/app'): string {
  // Browsers strip tab/newline/CR from URLs, so "/\t/evil.test" would become the protocol-relative "//evil.test".
  // eslint-disable-next-line no-control-regex
  if (!next || /[\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return fallback;
  return next;
}

export function initialsFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._\-+\s]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : local.slice(0, 2);
  return (letters || '?').toUpperCase();
}

export function displayNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const first = local.split(/[._\-+\s]+/).filter(Boolean)[0] ?? local;
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : 'You';
}
