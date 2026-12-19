# Chess Tournament

A chess tournament app. So far: a playable board for two players, on one screen or online over a shared link.

- Board UI: [chessground](https://github.com/lichess-org/chessground) (the Lichess board, GPL-3.0)
- Rules: [chess.js](https://github.com/jhlywa/chess.js) (legal moves, check/mate, draws, SAN/PGN)
- Online play: [PeerJS](https://peerjs.com/) (WebRTC, peer-to-peer)
- Tooling: Vite + TypeScript, Vitest for tests

## Run it

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # rules tests
npm run build    # static site in dist/
```

## Online play

Click **Play online** to host a game as White. Send the link it shows to your opponent; opening it joins as Black. Moves go directly between the two browsers over WebRTC. PeerJS's free public server only introduces the players, so this works on GitHub Pages with no backend.

To use your own signalling server ([`peer`](https://github.com/peers/peerjs-server)), build with `VITE_PEER_HOST`, and optionally `VITE_PEER_PORT`, `VITE_PEER_PATH` and `VITE_PEER_SECURE=false`.

## Deploy

Every push to `main` builds the app and deploys `dist/` to GitHub Pages via `.github/workflows/deploy.yml`. In the repo's Settings → Pages, Source must be set to **GitHub Actions**.

## Layout

- `src/game.ts` wraps chess.js and translates to chessground's shapes (legal destinations, last move, status text). No DOM code, so it is unit tested in `src/game.test.ts`.
- `src/main.ts` mounts the board, handles promotion choice, undo, flip, the move list and online mode.
- `src/net.ts` is the PeerJS link (host/join, heartbeat). `src/protocol.ts` defines and validates the messages, tested in `src/protocol.test.ts`.

## License

Because chessground is GPL-3.0, this project is GPL-3.0-or-later.
