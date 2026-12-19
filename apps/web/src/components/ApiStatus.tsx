import { useHealth } from '../hooks/useHealth.ts';

/** A small status dot; the label is for screen readers and the tooltip. */
export function ApiStatus() {
  const s = useHealth();
  const [dot, label] =
    s.kind === 'loading'
      ? ['bg-zinc-500', 'Checking server']
      : s.kind === 'offline'
        ? ['bg-rose-500', 'Server offline']
        : s.health.status === 'ok'
          ? ['bg-emerald-400', 'Server online']
          : ['bg-amber-400', 'Server degraded'];
  return (
    <span className="relative flex size-2.5" role="status" title={label}>
      {s.kind !== 'loading' && s.kind !== 'offline' && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 ${dot}`} />}
      <span className={`relative inline-flex size-2.5 rounded-full ${dot}`} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
