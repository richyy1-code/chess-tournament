import { SignInButton, UserButton } from '@clerk/react';
import { Link } from 'react-router';
import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { btn, btnPrimary } from '../../components/ui.ts';
import { useSession } from './auth.tsx';
import { NotificationBell } from '../notifications/NotificationBell.tsx';

function DevSignIn({ signIn }: { signIn(name: string): void }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) signIn(name.trim());
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 text-sm">
      <input id="dev-user" aria-label="Dev user name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)}
        className="h-11 w-24 rounded-xl border border-line bg-ink/[0.03] px-3 sm:w-28" />
      <button className={btnPrimary}>Dev sign in</button>
    </form>
  );
}

function Signed({ children }: { children: React.ReactNode }) {
  const s = useSession();
  return (
    <div className="flex items-center gap-2 text-sm">
      <NotificationBell />
      {s.me?.role === 'admin' && (
        <Link to="/admin" className="chip hidden h-9 border-accent/40 bg-accent/10 px-3 text-accent hover:bg-accent/10 sm:inline-flex">
          <ShieldCheck className="size-4" />Admin
        </Link>
      )}
      <Link to="/profile" className="hidden max-w-40 truncate rounded-full px-3 py-2 font-medium text-ink-soft hover:bg-ink/[0.06] sm:block">{s.me?.username ?? 'Profile'}</Link>
      {children}
    </div>
  );
}

export function AccountMenu() {
  const s = useSession();
  if (!s.enabled) return null;
  if (s.dev) {
    if (!s.signedIn) return <DevSignIn signIn={s.dev.signIn} />;
    return <Signed><button onClick={s.dev.signOut} className={btn}>Sign out</button></Signed>;
  }
  if (!s.signedIn) {
    return (
      <SignInButton mode="modal">
        <button className={btnPrimary}>Sign in</button>
      </SignInButton>
    );
  }
  return <Signed><UserButton /></Signed>;
}
