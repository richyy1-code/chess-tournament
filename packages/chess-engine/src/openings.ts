/** The first four fields of a FEN: pieces, side to move, castling, en passant. Move counters don't matter for openings. */
export const epd = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/**
 * A book of opening positions. `positions` holds every position along every
 * known opening line (as EPD, one per line); `named` maps the positions that
 * end a named line to "ECO<TAB>name". Built ahead of time by
 * scripts/build-openings.ts, so loading is just reading two lists.
 */
export class OpeningBook {
  private book: Set<string>;
  private names = new Map<string, { eco: string; name: string }>();

  constructor(data: { positions: string; named: string }) {
    this.book = new Set(data.positions.split('\n'));
    for (const line of data.named.split('\n')) {
      const [key, eco, name] = line.split('\t');
      if (key && eco && name) this.names.set(key, { eco, name });
    }
  }

  get size() {
    return this.book.size;
  }

  /** Whether the position (after a move) is known opening theory. */
  has(fen: string) {
    return this.book.has(epd(fen));
  }

  /** The opening's name if this exact position ends a named line. */
  name(fen: string) {
    return this.names.get(epd(fen)) ?? null;
  }
}
