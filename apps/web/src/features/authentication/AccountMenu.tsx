import { SignInButton, UserButton } from '@clerk/react';
import { Link } from 'react-router';
import { useState, type FormEvent } from 'react';
import { useSession } from './auth.tsx';

function DevSignIn({ signIn }: { signIn(name: string): void }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) signIn(name.trim());
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 text-sm">
      <input id="dev-user" aria-label="Dev user name" placeholder="dev user" value={name} onChange={(e) => setName(e.target.value)}
        className="w-28 rounded-md border border-stone-600 bg-stone-800 px-2 py-1" />
      <button className="rounded-md bg-amber-500 px-3 py-1 font-semibold text-stone-900">Dev sign in</button>
    </form>
  );
}

export function AccountMenu() {
  const s = useSession();
  if (!s.enabled) return null;
  if (s.dev) {
    if (!s.signedIn) return <DevSignIn signIn={s.dev.signIn} />;
    return (
      <div className="flex items-center gap-3 text-sm">
        {s.me?.role === 'admin' && <Link to="/admin" className="text-amber-300 hover:underline">Admin</Link>}
        <Link to="/profile" className="hover:underline">{s.me?.username ?? 'Profile'}</Link>
        <button onClick={s.dev.signOut} className="text-stone-400 hover:text-white">Sign out</button>
      </div>
    );
  }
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
