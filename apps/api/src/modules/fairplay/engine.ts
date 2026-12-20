import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { scoreFromUci } from '@ct/fair-play';

export interface Evaluation {
  /** Best move in UCI. */
  best: string;
  /** Centipawns from the side to move's point of view. */
  score: number;
  /** With `lines: 2`: the second-best move and its score (null if there was only one legal move). */
  second?: { move: string; score: number } | null;
}

export interface Engine {
  evaluate(fen: string, depth: number, opts?: { lines?: 1 | 2 }): Promise<Evaluation>;
  close(): void;
}

/**
 * Stockfish 19 (WASM, single-threaded lite build) in a child process,
 * spoken to over UCI. One position at a time.
 */
export class StockfishEngine implements Engine {
  private proc: ChildProcessWithoutNullStreams;
  private lines: ((line: string) => void)[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void>;
  private multiPv = 1;

  constructor() {
    const require = createRequire(import.meta.url);
    const path = require.resolve('stockfish/bin/stockfish-19-lite-single.js');
    this.proc = spawn(process.execPath, [path], { stdio: 'pipe' });
    this.proc.on('error', (e) => console.error('stockfish failed', e));
    createInterface({ input: this.proc.stdout }).on('line', (l) => this.lines.forEach((f) => f(l)));
    this.ready = this.until('uciok', 'uci').then(() => this.until('readyok', 'isready')).then(() => undefined);
  }

  private until(prefix: string, command: string, onLine?: (l: string) => void): Promise<string> {
    return new Promise((resolve) => {
      const f = (l: string) => {
        onLine?.(l);
        if (l.startsWith(prefix)) {
          this.lines = this.lines.filter((x) => x !== f);
          resolve(l);
        }
      };
      this.lines.push(f);
      this.proc.stdin.write(`${command}\n`);
    });
  }

  evaluate(fen: string, depth: number, opts: { lines?: 1 | 2 } = {}): Promise<Evaluation> {
    const lines = opts.lines ?? 1;
    const run = this.queue.then(async () => {
      await this.ready;
      if (lines !== this.multiPv) {
        this.proc.stdin.write(`setoption name MultiPV value ${lines}\n`);
        await this.until('readyok', 'isready');
        this.multiPv = lines;
      }
      this.proc.stdin.write(`position fen ${fen}\n`);
      // Latest score and first move per line (MultiPV 1 and 2).
      const pv: Record<number, { score: number; move: string }> = {};
      const done = await this.until('bestmove', `go depth ${depth}`, (l) => {
        if (!l.startsWith('info') || l.includes(' bound')) return;
        const m = / score (cp|mate) (-?\d+)/.exec(l);
        if (!m) return;
        const n = Number(/ multipv (\d+)/.exec(l)?.[1] ?? 1);
        const move = / pv (\S+)/.exec(l)?.[1] ?? '';
        pv[n] = { score: scoreFromUci(m[1] as 'cp' | 'mate', Number(m[2])), move };
      });
      const best = done.split(' ')[1];
      const score = pv[1]?.score ?? 0;
      if (lines === 1) return { best, score };
      return { best, score, second: pv[2] && pv[2].move && pv[2].move !== best ? pv[2] : null };
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  close() {
    this.proc.stdin.end('quit\n');
    this.proc.kill();
  }
}
