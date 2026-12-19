import { SignInButton, UserButton } from '@clerk/react';
import { Link } from 'react-router';
import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { btn, btnPrimary } from '../../components/ui.ts';
import { useSession } from './auth.tsx';

function DevSignIn({ signIn }: { signIn(name: string): void }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) signIn(name.trim());
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 text-sm">
      <input id="dev-user" aria-label="Dev user name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)}
        className="h-11 w-28 rounded-xl border border-white/10 bg-white/5 px-3" />
      <button className={btnPrimary}>Dev sign in</button>
    </form>
  );
}

function Signed({ children }: { children: React.ReactNode }) {
  const s = useSession();
  return (
    <div className="flex items-center gap-2 text-sm">
      {s.me?.role === 'admin' && (
        <Link to="/admin" className="chip h-9 border-fuchsia-400/30 bg-fuchsia-500/10 px-3 text-fuchsia-200 hover:bg-fuchsia-500/20">
          <ShieldCheck className="size-4" />Admin
        </Link>
      )}
      <Link to="/profile" className="rounded-full px-3 py-2 font-medium text-zinc-200 hover:bg-white/10">{s.me?.username ?? 'Profile'}</Link>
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
