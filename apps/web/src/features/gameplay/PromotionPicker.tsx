import type { Color, Promo } from '@ct/chess-engine';

const PIECES: [Promo, string][] = [['q', 'queen'], ['r', 'rook'], ['b', 'bishop'], ['n', 'knight']];

export function PromotionPicker({ color, onPick }: { color: Color; onPick: (p: Promo) => void }) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-black/50">
      <div className="cg-wrap flex items-center gap-2 rounded-lg bg-stone-800 p-3" style={{ width: 'auto', height: 'auto' }}>
        <p className="mr-2">Promote to</p>
        {PIECES.map(([p, role]) => (
          <button
            key={p}
            aria-label={role}
            onClick={() => onPick(p)}
            className="promo-piece relative size-16 rounded-md border border-stone-600 bg-stone-700 hover:bg-stone-600 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <piece className={`${role} ${color}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
