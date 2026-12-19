import { SignInButton, UserButton } from '@clerk/react';
import { Link } from 'react-router';
import { useSession } from './auth.tsx';

export function AccountMenu() {
  const s = useSession();
  if (!s.enabled) return null;
  if (!s.signedIn) {
    return (
      <SignInButton mode="modal">
        <button className="rounded-md bg-amber-500 px-3 py-1.5 text-sm font-semibold text-stone-900 hover:bg-amber-400">Sign in</button>
      </SignInButton>
    );
  }
  return (
    <div className="flex items-center gap-3 text-sm">
      {s.me?.role === 'admin' && <Link to="/admin" className="text-amber-300 hover:underline">Admin</Link>}
      <Link to="/profile" className="hover:underline">{s.me?.username ?? 'Profile'}</Link>
      <UserButton />
    </div>
  );
}
