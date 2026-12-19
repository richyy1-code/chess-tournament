import { useEffect, useState } from 'react';
import type { HealthResponse } from '@ct/shared-types';
import { getJson } from '../lib/api.ts';

export type HealthState = { kind: 'loading' } | { kind: 'offline' } | { kind: 'online'; health: HealthResponse };

/** Polls the API health endpoint every 30 seconds. */
export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({ kind: 'loading' });
  useEffect(() => {
    const ctrl = new AbortController();
    const load = () =>
      getJson<HealthResponse>('/api/health', ctrl.signal)
        // A 503 page from the host (e.g. Render while it deploys) has no JSON body.
        .then((health) => setState(health?.status ? { kind: 'online', health } : { kind: 'offline' }))
        .catch(() => !ctrl.signal.aborted && setState({ kind: 'offline' }));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      ctrl.abort();
      clearInterval(t);
    };
  }, []);
  return state;
}
