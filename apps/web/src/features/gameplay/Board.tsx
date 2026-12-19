import { useEffect, useRef } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Config } from 'chessground/config';

/** Thin React wrapper: mounts chessground once, then applies config changes. */
export function Board({ config }: { config: Config }) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);

  useEffect(() => {
    api.current = Chessground(el.current!, config);
    return () => {
      api.current?.destroy();
      api.current = null;
    };
    // Mount once; later changes go through set() below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    api.current?.set(config);
  }, [config]);

  return <div ref={el} className="aspect-square w-full" />;
}
