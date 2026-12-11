import { LogoutButton } from '@/components/auth/LogoutButton';

// Placeholder: the real workspace shell replaces this in LUM-026.
export default function AppPage() {
  return (
    <>
      <h1 className="mt-4 text-2xl font-semibold">New chat</h1>
      <div className="mt-4">
        <LogoutButton />
      </div>
    </>
  );
}
