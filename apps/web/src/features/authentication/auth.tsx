import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ClerkProvider, useAuth } from '@clerk/react';
import type { Role } from '@ct/shared-types';
import { api, type TokenGetter } from '../../lib/api.ts';

export const CLERK_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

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

/** Wraps the app in Clerk when a publishable key is configured. */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (!CLERK_KEY) return <Ctx.Provider value={noAuth}>{children}</Ctx.Provider>;
  return (
    <ClerkProvider publishableKey={CLERK_KEY} afterSignOutUrl={import.meta.env.BASE_URL}>
      <ClerkSession>{children}</ClerkSession>
    </ClerkProvider>
  );
}
