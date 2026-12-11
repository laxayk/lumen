import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { getCurrentUser } from '@/lib/server-auth';

export const metadata = { title: 'Workspace' };

// Server-side guard: the proxy only checks that a cookie exists; this checks it is a live session.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return (
    <Suspense fallback={null}>
      <AppShell user={user} />
      {children}
    </Suspense>
  );
}
