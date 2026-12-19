import { useSession } from '../features/authentication/auth.tsx';

/** Admin dashboard shell; tournament management arrives in milestone 3. */
export function AdminPage() {
  const s = useSession();
  if (s.me?.role !== 'admin') return <p className="py-8 text-stone-400">Administrators only.</p>;
  return (
    <div className="py-8">
      <h2 className="text-2xl font-semibold">Admin</h2>
      <p className="mt-2 text-stone-400">Tournament management is coming in the next milestone.</p>
    </div>
  );
}
