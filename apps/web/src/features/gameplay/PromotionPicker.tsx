import type { Color, Promo } from '@ct/chess-engine';

const PIECES: [Promo, string][] = [['q', 'queen'], ['r', 'rook'], ['b', 'bishop'], ['n', 'knight']];

export function PromotionPicker({ color, onPick }: { color: Color; onPick: (p: Promo) => void }) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center rounded-xl bg-ink/50">
      <div className="cg-wrap reveal flex items-center gap-2 rounded-2xl border border-line bg-surface p-3 shadow-xl" style={{ width: 'auto', height: 'auto' }}>
        <p className="sr-only">Promote to</p>
        {PIECES.map(([p, role]) => (
          <button
            key={p}
            aria-label={role}
            onClick={() => onPick(p)}
            className="promo-piece relative size-16 rounded-xl border border-line bg-paper transition hover:scale-105 hover:bg-brass/15 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <piece className={`${role} ${color}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
