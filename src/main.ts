import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { Game, type Promo } from './game';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main class="layout">
    <div class="board-wrap">
      <div id="board" class="board"></div>
      <div id="promo" class="promo" hidden></div>
    </div>
    <aside class="panel">
      <h1>Chess Tournament</h1>
      <p id="status" class="status" role="status"></p>
      <div class="buttons">
        <button id="new">New game</button>
        <button id="undo">Undo</button>
        <button id="flip">Flip board</button>
      </div>
      <ol id="moves" class="moves"></ol>
    </aside>
  </main>`;

const game = new Game();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const movesEl = $<HTMLOListElement>('moves');
const promoEl = $('promo');

const cg: Api = Chessground($('board'), {
  fen: game.fen,
  orientation: 'white',
  turnColor: 'white',
  movable: { free: false, color: 'white', dests: game.dests() as Map<Key, Key[]>, showDests: true },
  premovable: { enabled: false },
  highlight: { lastMove: true, check: true },
  animation: { enabled: true, duration: 180 },
  events: { move: onUserMove },
});

function onUserMove(orig: Key, dest: Key) {
  const o = orig as Parameters<Game['move']>[0];
  const d = dest as Parameters<Game['move']>[1];
  if (game.isPromotion(o, d)) {
    askPromotion(game.turn, (piece) => {
      game.move(o, d, piece);
      sync();
    });
    return;
  }
  game.move(o, d);
  sync();
}

function askPromotion(color: 'white' | 'black', done: (p: Promo) => void) {
  const pieces: [Promo, string][] = [['q', 'queen'], ['r', 'rook'], ['b', 'bishop'], ['n', 'knight']];
  promoEl.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'promo-box cg-wrap';
  const label = document.createElement('p');
  label.textContent = 'Promote to';
  box.append(label);
  for (const [p, role] of pieces) {
    const b = document.createElement('button');
    b.className = 'promo-choice';
    b.setAttribute('aria-label', role);
    const piece = document.createElement('piece');
    piece.className = `${role} ${color}`;
    b.append(piece);
    b.addEventListener('click', () => {
      promoEl.hidden = true;
      done(p);
    });
    box.append(b);
  }
  promoEl.append(box);
  promoEl.hidden = false;
}

function sync() {
  const turn = game.turn;
  cg.set({
    fen: game.fen,
    turnColor: turn,
    check: game.inCheck ? turn : false,
    lastMove: game.lastMove() as Key[] | undefined,
    movable: { color: game.isGameOver() ? undefined : turn, dests: game.dests() as Map<Key, Key[]> },
  });
  statusEl.textContent = game.status();
  renderMoves();
}

function renderMoves() {
  const h = game.history();
  movesEl.innerHTML = '';
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    li.textContent = h[i] + (h[i + 1] ? `  ${h[i + 1]}` : '');
    movesEl.append(li);
  }
  movesEl.scrollTop = movesEl.scrollHeight;
}

$('new').addEventListener('click', () => {
  promoEl.hidden = true;
  game.reset();
  sync();
});
$('undo').addEventListener('click', () => {
  promoEl.hidden = true;
  game.undo();
  sync();
});
$('flip').addEventListener('click', () => cg.toggleOrientation());

// Keep the game across hot reloads when hosted as a Claude artifact.
type Hot = { snapshot(f: () => unknown): void; ready?(f: (d: { pgn?: string }) => void): void; data?: { pgn?: string } };
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;
hot?.snapshot(() => ({ pgn: game.pgn() }));
const start = (d: { pgn?: string } = {}) => {
  if (d.pgn) game.loadPgn(d.pgn);
  sync();
};
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
