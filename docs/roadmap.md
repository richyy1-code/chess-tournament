# Roadmap

Each milestone ships a working deliverable and passes its tests before the next one starts.

| # | Milestone | Scope | Status |
|---|---|---|---|
| 1 | Project foundation | Monorepo, TypeScript, web, API, database, env config, CI, deploy config | Done (PR 3) |
| 2 | Auth and users | Clerk, player profiles, admin permissions, account security | Code done (PR 5); needs Clerk keys to go live |
| 3 | Tournament management | Admin dashboard, creation, registration, limits, lifecycle | Done (PR 6); auto-close at the deadline comes with the scheduler |
| 4 | Chess gameplay | Server-authoritative games, 15-minute clocks, Socket.IO, reconnection, PGN | Done (PR 7); games start via admin test games until the scheduler lands |
| 5 | League and knockout engine | Swiss pairings, standings, qualification, brackets, three-game matchups, Armageddon | Pure engine done (PR 4); wiring to API and workers pending |
| 6 | Scheduling | Fixed sessions, multiple tournaments, availability, conflicts, auto progression | |
| 7 | Fair play | Stockfish analysis, reports, admin review, appeals | |
| 8 | Launch prep | Spectators, stats, notifications, security and load testing, production deploy | |

## Launch test scenarios

| Scenario | Expected |
|---|---|
| Four participants register | Tournament can begin |
| Three participants register | Tournament cannot begin |
| Twenty participants register | Eight qualify |
| A player disconnects | 60-second reconnection window |
| A player refreshes the browser | Game state is restored |
| A game ends early | Players wait for the next session |
| An illegal move is attempted | Server rejects it |
| Two players draw three games | Armageddon begins |
| Two tournaments overlap | Conflicting registration rejected |
| Two tournaments don't overlap | Registration accepted |
| A player attempts an admin action | Access denied |
| The server restarts during a game | Persisted game state is recovered |
| A duplicate move is submitted | Duplicate rejected |
| A clock reaches zero | Official result is processed |

We'll also simulate at least 100 concurrent players before launch, and run the scheduler against synthetic datasets with thousands of registrations.

## First release definition

A complete tournament runs without manual intervention: an admin creates it, players register, conflicts are detected, league pairings are generated, games start on time and finish reliably, standings update, qualifiers are chosen, the bracket and three-game matchups run, Armageddon breaks ties, a champion is crowned, and results and game histories are kept.
