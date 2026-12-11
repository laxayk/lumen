'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { authApi } from '@/lib/api';
import { Icon } from '../Icon';

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      disabled={busy}
      aria-label="Log out"
      onClick={async () => {
        setBusy(true);
        try {
          await authApi.logout();
        } catch {
          /* leave anyway: the guard bounces us back if the session is still alive */
        }
        router.replace('/login');
        router.refresh();
      }}
    >
      <Icon name="logout" /> Log out
    </button>
  );
}
