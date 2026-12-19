import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { scoreFromUci } from '@ct/fair-play';

export interface Evaluation {
  /** Best move in UCI. */
  best: string;
  /** Centipawns from the side to move's point of view. */
  score: number;
}

export interface Engine {
  evaluate(fen: string, depth: number): Promise<Evaluation>;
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

  evaluate(fen: string, depth: number): Promise<Evaluation> {
    const run = this.queue.then(async () => {
      await this.ready;
      this.proc.stdin.write(`position fen ${fen}\n`);
      let score = 0;
      const done = await this.until('bestmove', `go depth ${depth}`, (l) => {
        const m = / score (cp|mate) (-?\d+)/.exec(l);
        if (l.startsWith('info') && m && !l.includes(' bound')) score = scoreFromUci(m[1] as 'cp' | 'mate', Number(m[2]));
      });
      return { best: done.split(' ')[1], score };
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  close() {
    this.proc.stdin.end('quit\n');
    this.proc.kill();
  }
}
