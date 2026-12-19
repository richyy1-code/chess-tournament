import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { Crown } from 'lucide-react';
import { ApiStatus } from './components/ApiStatus.tsx';
import { AccountMenu } from './features/authentication/AccountMenu.tsx';
import { AuthProvider } from './features/authentication/auth.tsx';
import { ProfilePage } from './features/profiles/ProfilePage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { PlayPage } from './pages/PlayPage.tsx';
import { TournamentsPage } from './features/tournaments/TournamentsPage.tsx';
import { TournamentPage } from './features/tournaments/TournamentPage.tsx';
import { GamePage } from './features/gameplay/GamePage.tsx';
import { MyGamesPage } from './features/gameplay/MyGamesPage.tsx';

const NAV = [
  ['/tournaments', 'Tournaments'],
  ['/games', 'My games'],
  ['/practice', 'Practice'],
] as const;

function Nav() {
  return (
    <nav className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 p-1 backdrop-blur-xl">
      {NAV.map(([to, label]) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            `rounded-full px-4 py-2 text-sm font-medium transition duration-300 ${
              isActive ? 'bg-white text-zinc-900 shadow-lg shadow-fuchsia-500/20' : 'text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Re-runs the page reveal on every navigation. */
function Page() {
  const { pathname } = useLocation();
  return (
    <main key={pathname} className="reveal flex-1 pb-16">
      <Routes>
        <Route path="/" element={<TournamentsPage />} />
        <Route path="/tournaments" element={<TournamentsPage />} />
        <Route path="/tournaments/:id" element={<TournamentPage />} />
        <Route path="/practice" element={<PlayPage />} />
        <Route path="/games" element={<MyGamesPage />} />
        <Route path="/games/:id" element={<GamePage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<p className="py-16 text-center text-zinc-400">Page not found.</p>} />
      </Routes>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <header className="sticky top-0 z-20 mb-6 border-b border-white/5 bg-ink/60 backdrop-blur-xl">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <Link to="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
              <span className="grid size-9 place-items-center rounded-xl bg-linear-to-br from-violet-500 via-fuchsia-500 to-amber-400 shadow-lg shadow-fuchsia-500/30">
                <Crown className="size-5 text-white" strokeWidth={2.25} />
              </span>
              <span className="hidden sm:inline">Chess Tournament</span>
              <ApiStatus />
            </Link>
            <Nav />
            <AccountMenu />
          </div>
        </header>
        <div className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-6xl flex-col px-4 sm:px-6">
          <Page />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
