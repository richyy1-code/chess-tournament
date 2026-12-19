# Chess Tournament

A chess tournament app. Step one: a playable two-player board.

- Board UI: [chessground](https://github.com/lichess-org/chessground) (the Lichess board, GPL-3.0)
- Rules: [chess.js](https://github.com/jhlywa/chess.js) (legal moves, check/mate, draws, SAN/PGN)
- Tooling: Vite + TypeScript, Vitest for tests

## Run it

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # rules tests
npm run build    # static site in dist/
```

## Deploy

Every push to `main` builds the app and deploys `dist/` to GitHub Pages via `.github/workflows/deploy.yml`. In the repo's Settings → Pages, Source must be set to **GitHub Actions**.

## Layout

- `src/game.ts` wraps chess.js and translates to chessground's shapes (legal destinations, last move, status text). No DOM code, so it is unit tested in `src/game.test.ts`.
- `src/main.ts` mounts the board, handles promotion choice, undo, flip and the move list.

## License

Because chessground is GPL-3.0, this project is GPL-3.0-or-later.
