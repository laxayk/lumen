'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { ApiError, authApi } from '@/lib/api';
import {
  MIN_PASSWORD_LENGTH,
  safeNext,
  validateEmail,
  validateLoginPassword,
  validateNewPassword
} from '@/lib/validation';
import { Icon } from '../Icon';

type Mode = 'signup' | 'login';
type Errors = { email?: string; password?: string; form?: string };

const COPY = {
  signup: {
    title: 'Create your workspace',
    sub: "Free while we're in preview.",
    cta: 'Create account',
    busy: 'Creating account…',
    swap: ['Already have an account?', 'Log in', '/login'],
    autocomplete: 'new-password'
  },
  login: {
    title: 'Welcome back',
    sub: 'Log in to your private workspace.',
    cta: 'Log in',
    busy: 'Logging in…',
    swap: ['New to Lumen?', 'Create an account', '/signup'],
    autocomplete: 'current-password'
  }
} as const;

export function AuthForm({ mode, next, expired }: { mode: Mode; next?: string; expired?: boolean }) {
  const router = useRouter();
  const copy = COPY[mode];
  const ids = { email: useId(), password: useId(), hint: useId() };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    const found: Errors = {};
    const emailErr = validateEmail(email);
    const pwErr = mode === 'signup' ? validateNewPassword(password) : validateLoginPassword(password);
    if (emailErr) found.email = emailErr;
    if (pwErr) found.password = pwErr;
    setErrors(found);
    if (emailErr || pwErr) return;

    setLoading(true);
    try {
      const addr = email.trim();
      await (mode === 'signup' ? authApi.signup(addr, password) : authApi.login(addr, password));
      router.replace(safeNext(next));
      router.refresh();
      // keep the loading state: the page is navigating away
    } catch (err) {
      setLoading(false);
      const api = err instanceof ApiError ? err : null;
      if (api?.status === 409) {
        setErrors({ email: 'An account with this email already exists. Try logging in instead.' });
      } else if (mode === 'login' && api?.status === 401) {
        // Deliberately generic: never reveal whether the email exists.
        setErrors({ form: 'Invalid email or password.' });
        setPassword('');
      } else if (mode === 'signup' && api?.status === 400 && /password/i.test(api.message)) {
        setErrors({ password: api.message });
      } else {
        setErrors({ form: api?.message ?? 'Something went wrong. Please try again.' });
      }
    }
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate aria-labelledby={`${ids.email}-title`}>
      <h2 id={`${ids.email}-title`}>{copy.title}</h2>
      <p style={{ color: 'var(--muted)', marginTop: -6 }}>{copy.sub}</p>

      {expired && !errors.form && (
        <div className="form-alert" role="status">
          <Icon name="alert" style={{ marginTop: 2 }} />
          <span>Your session expired, please log in again.</span>
        </div>
      )}

      {errors.form && (
        <div className="form-alert" role="alert">
          <Icon name="alert" style={{ marginTop: 2 }} />
          <span>{errors.form}</span>
        </div>
      )}

      <div className="field">
        <label htmlFor={ids.email}>Email</label>
        <input
          id={ids.email}
          name="email"
          className="input"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? `${ids.email}-err` : undefined}
          disabled={loading}
          autoFocus
        />
        {errors.email && (
          <span id={`${ids.email}-err`} className="field-error" role="alert">
            {errors.email}
          </span>
        )}
      </div>

      <div className="field">
        <label htmlFor={ids.password}>Password</label>
        <input
          id={ids.password}
          name="password"
          className="input"
          type="password"
          autoComplete={copy.autocomplete}
          placeholder="••••••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={
            errors.password ? `${ids.password}-err` : mode === 'signup' ? ids.hint : undefined
          }
          disabled={loading}
        />
        {errors.password ? (
          <span id={`${ids.password}-err`} className="field-error" role="alert">
            {errors.password}
          </span>
        ) : (
          mode === 'signup' && (
            <span id={ids.hint} style={{ fontSize: 11.5, color: 'var(--faint)' }}>
              At least {MIN_PASSWORD_LENGTH} characters.
            </span>
          )
        )}
      </div>

      {mode === 'signup' && (
        <div className="note" role="note">
          <Icon name="info" />
          <div>
            <b style={{ color: 'var(--text)' }}>How your data is handled.</b> Your files stay in your private
            workspace and are indexed on our server. To write an answer, the few passages that match your
            question are sent to our language-model provider (Groq). We never log document content.
          </div>
        </div>
      )}

      <button
        type="submit"
        className="btn primary lg"
        style={{ justifyContent: 'center' }}
        disabled={loading}
        aria-busy={loading}
      >
        {loading ? (
          <>
            <span className="spinner" aria-hidden="true" />
            {copy.busy}
          </>
        ) : (
          copy.cta
        )}
      </button>

      <div style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>
        {copy.swap[0]}{' '}
        <Link
          href={copy.swap[2]}
          style={{ color: 'var(--violet)', textDecoration: 'underline', textUnderlineOffset: 3 }}
        >
          {copy.swap[1]}
        </Link>
      </div>
    </form>
  );
}
