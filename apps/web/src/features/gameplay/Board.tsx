import { useEffect, useRef } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Config } from 'chessground/config';

/**
 * Thin React wrapper: mounts chessground, then applies config changes.
 *
 * Chessground binds its mouse and touch handlers only when it is created,
 * and skips them while `viewOnly` is on. So when a board turns from
 * view-only to playable (a game starting while you watch it), it is
 * re-created; otherwise you couldn't move at all.
 *
 * After each update, a queued premove is played if it is now your turn.
 */
export function Board({ config }: { config: Config }) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const viewOnly = useRef<boolean | undefined>(undefined);

  useEffect(() => () => {
    api.current?.destroy();
    api.current = null;
  }, []);

  useEffect(() => {
    const vo = !!config.viewOnly;
    if (!api.current || viewOnly.current !== vo) {
      api.current?.destroy();
      api.current = Chessground(el.current!, config);
      viewOnly.current = vo;
      return;
    }
    api.current.set(config);
    const s = api.current.state;
    if (s.premovable.current && s.movable.color === s.turnColor) api.current.playPremove();
  }, [config]);

  return <div ref={el} className="aspect-square w-full touch-none select-none" />;
}
