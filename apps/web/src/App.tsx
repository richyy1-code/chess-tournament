import { BrowserRouter, Link, Route, Routes } from 'react-router';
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

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
          <header className="flex flex-wrap items-center justify-between gap-3 py-4">
            <nav className="flex items-center gap-5">
              <Link to="/" className="text-xl font-semibold">Chess Tournament</Link>
              <Link to="/tournaments" className="text-sm text-stone-300 hover:text-white">Tournaments</Link>
              <Link to="/games" className="text-sm text-stone-300 hover:text-white">My games</Link>
              <Link to="/practice" className="text-sm text-stone-300 hover:text-white">Practice board</Link>
            </nav>
            <div className="flex items-center gap-4">
              <ApiStatus />
              <AccountMenu />
            </div>
          </header>
          <main className="flex-1">
            <Routes>
              <Route path="/" element={<TournamentsPage />} />
              <Route path="/tournaments" element={<TournamentsPage />} />
              <Route path="/tournaments/:id" element={<TournamentPage />} />
              <Route path="/practice" element={<PlayPage />} />
              <Route path="/games" element={<MyGamesPage />} />
              <Route path="/games/:id" element={<GamePage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<p className="py-8 text-stone-400">Page not found.</p>} />
            </Routes>
          </main>
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
