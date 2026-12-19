import { ApiStatus } from './components/ApiStatus.tsx';
import { PlayPage } from './pages/PlayPage.tsx';

export function App() {
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
      <header className="flex items-center justify-between py-4">
        <h1 className="text-xl font-semibold">Chess Tournament</h1>
        <ApiStatus />
      </header>
      <main className="flex-1">
        <PlayPage />
      </main>
    </div>
  );
}
