import { redirect } from 'next/navigation';
import { AuthSide } from '@/components/auth/AuthSide';
import { getCurrentUser } from '@/lib/server-auth';

// Logged-in users never see the auth pages. This checks the session with the API
// (a stale cookie fails the check, so it cannot cause a redirect loop with the /app guard).
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getCurrentUser()) redirect('/app');
  return (
    <div className="authwrap">
      <AuthSide />
      <main className="authform">{children}</main>
    </div>
  );
}
