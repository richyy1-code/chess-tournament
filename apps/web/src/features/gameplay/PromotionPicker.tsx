import type { Color, Promo } from '@ct/chess-engine';

const PIECES: [Promo, string][] = [['q', 'queen'], ['r', 'rook'], ['b', 'bishop'], ['n', 'knight']];

export function PromotionPicker({ color, onPick }: { color: Color; onPick: (p: Promo) => void }) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center rounded-xl bg-ink/60 backdrop-blur-sm">
      <div className="cg-wrap reveal flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/90 p-3 shadow-2xl" style={{ width: 'auto', height: 'auto' }}>
        <p className="sr-only">Promote to</p>
        {PIECES.map(([p, role]) => (
          <button
            key={p}
            aria-label={role}
            onClick={() => onPick(p)}
            className="promo-piece relative size-16 rounded-xl border border-white/10 bg-white/10 transition hover:scale-105 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-fuchsia-400"
          >
            <piece className={`${role} ${color}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
