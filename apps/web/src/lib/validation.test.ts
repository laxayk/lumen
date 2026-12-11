import { describe, expect, it } from 'vitest';
import {
  displayNameFromEmail,
  initialsFromEmail,
  safeNext,
  validateEmail,
  validateLoginPassword,
  validateNewPassword
} from './validation';

describe('validation', () => {
  it('validates email', () => {
    expect(validateEmail('')).toMatch(/Enter your email/);
    expect(validateEmail('nope')).toMatch(/valid email/);
    expect(validateEmail(' you@example.com ')).toBeNull();
  });
  it('explains the password rule', () => {
    expect(validateNewPassword('short')).toMatch(/at least 10/);
    expect(validateNewPassword('0123456789')).toBeNull();
  });
  it('login only needs a value', () => {
    expect(validateLoginPassword('')).not.toBeNull();
    expect(validateLoginPassword('x')).toBeNull();
  });
  it('safeNext blocks open redirects', () => {
    expect(safeNext('/app/x')).toBe('/app/x');
    expect(safeNext('//evil.com')).toBe('/app');
    expect(safeNext('https://evil.com')).toBe('/app');
    expect(safeNext('/\\evil.com')).toBe('/app');
    expect(safeNext(null)).toBe('/app');
  });
  it('derives initials and names', () => {
    expect(initialsFromEmail('lakshay.kamra@x.com')).toBe('LK');
    expect(initialsFromEmail('bob@x.com')).toBe('BO');
    expect(displayNameFromEmail('lakshay.kamra@x.com')).toBe('Lakshay');
  });
});
