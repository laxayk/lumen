import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/server-auth';

export const metadata = { title: 'Workspace' };

// Server-side guard: the proxy only checks that a cookie exists; this checks it is a live session.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return (
    <main className="landing p-10">
      <p className="text-muted">Signed in as {user.email}</p>
      {children}
    </main>
  );
}
