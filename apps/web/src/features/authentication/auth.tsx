import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ClerkProvider, useAuth } from '@clerk/react';
import type { Role } from '@ct/shared-types';
import { api, type TokenGetter } from '../../lib/api.ts';

/** The app's home, absolute so Clerk's redirects stay under the base path. */
const HOME = new URL(import.meta.env.BASE_URL, window.location.origin).href;

export const CLERK_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;
/** Local development without Clerk (the API must run with DEV_AUTH=true). Never set in production builds. */
export const DEV_AUTH = import.meta.env.DEV && import.meta.env.VITE_DEV_AUTH === 'true';

export interface Me {
  id: string;
  email: string;
  username: string;
  role: Role;
  rating: number;
  bio: string | null;
  avatarUrl: string | null;
  timeZone: string;
}

interface Session {
  /** False when the site was built without Clerk keys. */
  enabled: boolean;
  /** Dev-auth mode: sign in by typing a name. */
  dev?: { signIn(name: string): void; signOut(): void };
  signedIn: boolean;
  me: Me | null;
  token: TokenGetter;
  refresh(): void;
  setMe(me: Me): void;
}

const noAuth: Session = { enabled: false, signedIn: false, me: null, token: async () => null, refresh() {}, setMe() {} };
const Ctx = createContext<Session>(noAuth);
export const useSession = () => useContext(Ctx);

function ClerkSession({ children }: { children: ReactNode }) {
  const { isSignedIn, getToken } = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!isSignedIn) {
      setMe(null);
      return;
    }
    const ctrl = new AbortController();
    api<Me>('/api/me', { token: getToken, signal: ctrl.signal }).then(setMe).catch(() => setMe(null));
    return () => ctrl.abort();
  }, [isSignedIn, getToken, n]);
  return (
    <Ctx.Provider value={{ enabled: true, signedIn: !!isSignedIn, me, token: getToken, refresh: () => setN((x) => x + 1), setMe }}>
      {children}
    </Ctx.Provider>
  );
}

function DevSession({ children }: { children: ReactNode }) {
  const read = () => {
    try {
      return localStorage.getItem('devUser');
    } catch {
      return null;
    }
  };
  const [name, setName] = useState<string | null>(read);
  const [me, setMe] = useState<Me | null>(null);
  const [n, setN] = useState(0);
  const token = useCallback(async () => (name ? `dev:${name}` : null), [name]);
  useEffect(() => {
    if (!name) {
      setMe(null);
      return;
    }
    api<Me>('/api/me', { token }).then(setMe).catch(() => setMe(null));
  }, [name, token, n]);
  const save = (v: string | null) => {
    try {
      if (v) localStorage.setItem('devUser', v);
      else localStorage.removeItem('devUser');
    } catch {
      /* storage unavailable */
    }
    setName(v);
  };
  return (
    <Ctx.Provider
      value={{
        enabled: true, signedIn: !!name, me, token, refresh: () => setN((x) => x + 1), setMe,
        dev: { signIn: (v) => save(v.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24) || null), signOut: () => save(null) },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

/** Wraps the app in Clerk when a publishable key is configured. */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (DEV_AUTH) return <DevSession>{children}</DevSession>;
  if (!CLERK_KEY) return <Ctx.Provider value={noAuth}>{children}</Ctx.Provider>;
  return (
    <ClerkProvider
      publishableKey={CLERK_KEY}
      afterSignOutUrl={HOME}
      // On GitHub Pages the app lives under /<repo>/; Clerk's default "/" would leave it.
      signInFallbackRedirectUrl={HOME}
      signUpFallbackRedirectUrl={HOME}
    >
      <ClerkSession>{children}</ClerkSession>
    </ClerkProvider>
  );
}
