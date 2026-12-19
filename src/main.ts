import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { Game, type Color, type Promo } from './game';
import { Net } from './net';
import { isGameId, newGameId, type Msg } from './protocol';

type Sq = Parameters<Game['move']>[0];
type Mode = 'local' | 'host' | 'guest';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main class="layout">
    <div class="board-wrap">
      <div id="board" class="board"></div>
      <div id="promo" class="promo" hidden></div>
    </div>
    <aside class="panel">
      <h1>Chess Tournament</h1>
      <p id="mode" class="mode"></p>
      <p id="status" class="status" role="status"></p>
      <div id="invite" class="invite" hidden>
        <label for="link">Send this link to your opponent</label>
        <div class="invite-row">
          <input id="link" readonly />
          <button id="copy">Copy</button>
        </div>
      </div>
      <p id="net" class="net" role="status"></p>
      <div class="buttons">
        <button id="new">New game</button>
        <button id="undo">Undo</button>
        <button id="flip">Flip board</button>
      </div>
      <div class="buttons">
        <button id="online">Play online</button>
        <button id="leave" hidden>Leave online game</button>
      </div>
      <ol id="moves" class="moves"></ol>
    </aside>
  </main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const modeEl = $('mode');
const netEl = $('net');
const movesEl = $<HTMLOListElement>('moves');
const promoEl = $('promo');
const inviteEl = $('invite');
const linkEl = $<HTMLInputElement>('link');

const game = new Game();
let mode: Mode = 'local';
let me: Color = 'white';
let net: Net | null = null;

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
  const o = orig as Sq;
  const d = dest as Sq;
  if (game.isPromotion(o, d)) {
    askPromotion(game.turn, (piece) => play(o, d, piece));
    return;
  }
  play(o, d);
}

function play(o: Sq, d: Sq, promotion?: Promo) {
  if (game.move(o, d, promotion) && mode !== 'local') {
    net?.send(promotion ? { type: 'move', from: o, to: d, promotion } : { type: 'move', from: o, to: d });
  }
  sync();
}

function askPromotion(color: Color, done: (p: Promo) => void) {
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

/** Which color, if any, may move right now on this screen. */
function movableColor(): Color | undefined {
  if (game.isGameOver()) return undefined;
  if (mode === 'local') return game.turn;
  return net?.connected && game.turn === me ? me : undefined;
}

function sync() {
  const turn = game.turn;
  cg.set({
    fen: game.fen,
    turnColor: turn,
    check: game.inCheck ? turn : false,
    lastMove: game.lastMove() as Key[] | undefined,
    movable: { color: movableColor(), dests: game.dests() as Map<Key, Key[]> },
  });
  let status = game.status();
  if (mode !== 'local' && !game.isGameOver()) {
    status = game.turn === me ? `Your move (${me}).` : "Opponent's move.";
    if (game.inCheck) status = status.replace('.', ', in check.');
  }
  statusEl.textContent = status;
  modeEl.textContent =
    mode === 'local' ? 'Same screen: two players take turns.' : `Online: you play ${me === 'white' ? 'White' : 'Black'}.`;
  $<HTMLButtonElement>('undo').disabled = mode !== 'local';
  $('online').hidden = mode !== 'local';
  $('leave').hidden = mode === 'local';
  renderMoves();
}

function renderMoves() {
  const h = game.history();
  movesEl.innerHTML = '';
  movesEl.hidden = h.length === 0;
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    li.textContent = h[i] + (h[i + 1] ? `  ${h[i + 1]}` : '');
    movesEl.append(li);
  }
  movesEl.scrollTop = movesEl.scrollHeight;
}

// ---- online play ----

function onMsg(m: Msg) {
  switch (m.type) {
    case 'move':
      // Only accept the opponent's moves, and only legal ones.
      if (game.turn === me) return;
      game.move(m.from as Sq, m.to as Sq, m.promotion);
      break;
    case 'sync':
      if (mode === 'guest') {
        game.reset();
        if (m.pgn) game.loadPgn(m.pgn);
      }
      break;
    case 'reset':
      promoEl.hidden = true;
      game.reset();
      break;
    default:
      return;
  }
  sync();
}

const events = {
  onOpen() {
    inviteEl.hidden = true;
    netEl.textContent = 'Opponent connected.';
    if (mode === 'host') net?.send({ type: 'sync', pgn: game.pgn() });
    sync();
  },
  onMsg,
  onClose() {
    netEl.textContent =
      mode === 'host' ? 'Opponent left. They can rejoin with the same link.' : 'Disconnected from the game.';
    if (mode === 'host') inviteEl.hidden = false;
    sync();
  },
  onError(text: string) {
    netEl.textContent = text;
    sync();
  },
};

function inviteUrl(id: string): string {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('game', id);
  return u.toString();
}

function hostGame() {
  const id = newGameId();
  mode = 'host';
  me = 'white';
  game.reset();
  cg.set({ orientation: 'white' });
  netEl.textContent = 'Setting up the game…';
  net = Net.host(id, events, () => {
    linkEl.value = inviteUrl(id);
    inviteEl.hidden = false;
    netEl.textContent = 'Waiting for your opponent to open the link.';
  });
  sync();
}

function joinGame(id: string) {
  mode = 'guest';
  me = 'black';
  game.reset();
  cg.set({ orientation: 'black' });
  netEl.textContent = 'Connecting to the game…';
  net = Net.join(id, events);
  sync();
}

function leaveGame() {
  net?.destroy();
  net = null;
  mode = 'local';
  me = 'white';
  inviteEl.hidden = true;
  netEl.textContent = '';
  history.replaceState(null, '', location.pathname);
  game.reset();
  cg.set({ orientation: 'white' });
  sync();
}

// ---- controls ----

$('new').addEventListener('click', () => {
  promoEl.hidden = true;
  game.reset();
  if (mode !== 'local') net?.send({ type: 'reset' });
  sync();
});
$('undo').addEventListener('click', () => {
  promoEl.hidden = true;
  game.undo();
  sync();
});
$('flip').addEventListener('click', () => cg.toggleOrientation());
$('online').addEventListener('click', hostGame);
$('leave').addEventListener('click', leaveGame);
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(linkEl.value);
    $('copy').textContent = 'Copied';
  } catch {
    linkEl.select();
    $('copy').textContent = 'Press Ctrl+C';
  }
  setTimeout(() => ($('copy').textContent = 'Copy'), 2000);
});
linkEl.addEventListener('focus', () => linkEl.select());

addEventListener('pagehide', () => net?.destroy());

// ---- start ----

const joinId = new URLSearchParams(location.search).get('game');
if (isGameId(joinId)) {
  joinGame(joinId);
} else {
  // Keep a same-screen game across hot reloads when hosted as a Claude artifact.
  type Hot = { snapshot(f: () => unknown): void; ready?(f: (d: { pgn?: string }) => void): void; data?: { pgn?: string } };
  const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;
  hot?.snapshot(() => (mode === 'local' ? { pgn: game.pgn() } : {}));
  const start = (d: { pgn?: string } = {}) => {
    if (d.pgn) game.loadPgn(d.pgn);
    sync();
  };
  if (hot?.ready) hot.ready(start);
  else start(hot?.data ?? {});
}
