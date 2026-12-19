import { useHealth } from '../hooks/useHealth.ts';

export function ApiStatus() {
  const s = useHealth();
  const [dot, label] =
    s.kind === 'loading'
      ? ['bg-stone-500', 'Checking server…']
      : s.kind === 'offline'
        ? ['bg-red-500', 'Server offline']
        : s.health.status === 'ok'
          ? ['bg-emerald-500', 'Server online']
          : ['bg-amber-500', 'Server degraded'];
  return (
    <span className="flex items-center gap-2 text-sm text-stone-300" role="status">
      <span className={`size-2.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}
