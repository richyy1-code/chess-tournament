import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { Gamepad2, ShieldCheck, Swords, Trophy, User } from 'lucide-react';
import { useSession } from './features/authentication/auth.tsx';
import { ApiStatus } from './components/ApiStatus.tsx';
import { AccountMenu } from './features/authentication/AccountMenu.tsx';
import { AuthProvider } from './features/authentication/auth.tsx';
import { ProfilePage } from './features/profiles/ProfilePage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { PlayPage } from './pages/PlayPage.tsx';
import { TournamentsPage } from './features/tournaments/TournamentsPage.tsx';
import { TournamentPage } from './features/tournaments/TournamentPage.tsx';
import { GamePage } from './features/gameplay/GamePage.tsx';
import { ReviewPage } from './features/gameplay/ReviewPage.tsx';
import { PlayerPage } from './features/profiles/PlayerPage.tsx';
import { MyGamesPage } from './features/gameplay/MyGamesPage.tsx';

const NAV = [
  ['/tournaments', 'Tournaments'],
  ['/games', 'My games'],
  ['/practice', 'Practice'],
] as const;

/** Desktop and tablet: pill navigation in the header. */
function Nav() {
  return (
    <nav className="hidden items-center gap-1 rounded-full border border-line bg-surface p-1 sm:flex">
      {NAV.map(([to, label]) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            `rounded-full px-4 py-2 text-sm font-medium transition duration-300 ${
              isActive ? 'bg-ink text-paper' : 'text-ink-soft hover:bg-ink/[0.06] hover:text-ink'
            }`}
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Phones: a tab bar along the bottom, within thumb reach. */
function TabBar() {
  const s = useSession();
  const tabs: [string, string, typeof Trophy][] = [
    ['/tournaments', 'Tournaments', Trophy],
    ['/games', 'My games', Swords],
    ['/practice', 'Practice', Gamepad2],
    ...(s.me?.role === 'admin' ? [['/admin', 'Admin', ShieldCheck] as [string, string, typeof Trophy]] : []),
    ...(s.signedIn ? [['/profile', 'Profile', User] as [string, string, typeof Trophy]] : []),
  ];
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
      <ul className="mx-auto flex max-w-md">
        {tabs.map(([to, label, Icon]) => (
          <li key={to} className="flex-1">
            <NavLink to={to} className={({ isActive }) =>
              `flex h-15 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${isActive ? 'text-accent' : 'text-muted'}`}>
              <Icon className="size-5" aria-hidden />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Re-runs the page reveal on every navigation. */
function Page() {
  const { pathname } = useLocation();
  return (
    <main key={pathname} className="reveal flex-1 pb-28 sm:pb-16">
      <Routes>
        <Route path="/" element={<TournamentsPage />} />
        <Route path="/tournaments" element={<TournamentsPage />} />
        <Route path="/tournaments/:id" element={<TournamentPage />} />
        <Route path="/practice" element={<PlayPage />} />
        <Route path="/games" element={<MyGamesPage />} />
        <Route path="/games/:id" element={<GamePage />} />
        <Route path="/games/:id/review" element={<ReviewPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/players/:username" element={<PlayerPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<p className="py-16 text-center text-muted">Page not found.</p>} />
      </Routes>
      <p className="mt-12 px-4 text-center text-xs text-muted">
        Board by <a className="underline" href="https://github.com/lichess-org/chessground">chessground</a> (GPL-3.0). Sounds from{' '}
        <a className="underline" href="https://github.com/shaack/chess-console">chess-console</a> by Stefan Haack (
        <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).
      </p>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <header className="sticky top-0 z-20 mb-4 border-b border-line bg-paper/90 pt-[env(safe-area-inset-top)] backdrop-blur sm:mb-6">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:px-6 sm:py-3">
            <Link to="/" className="flex items-center gap-2.5 font-semibold">
              <span aria-hidden className="grid size-9 place-items-center rounded-full bg-accent pb-0.5 text-2xl leading-none text-paper">♞</span>
              <span className="hidden font-display text-xl sm:inline">Chess Tournament</span>
              <ApiStatus />
            </Link>
            <Nav />
            <AccountMenu />
          </div>
        </header>
        <TabBar />
        <div className="mx-auto flex min-h-[calc(100dvh-5rem)] max-w-6xl flex-col px-3 sm:px-6">
          <Page />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
