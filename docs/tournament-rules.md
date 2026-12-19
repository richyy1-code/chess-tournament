# Tournament rules (spec v1.0)

The rules the tournament engine and scheduler must enforce. Source: Chess tournament platform technical specification v1.0, December 2026.

## Format

- Time control: 15+0 rapid.
- A Swiss league, followed by a single-elimination knockout.
- Several tournaments can run at the same time.

## Roles

| Capability | Player | Administrator |
|---|---|---|
| Create account, edit profile | Yes | Yes |
| Register for tournaments, play, view standings | Yes | Yes |
| Create tournaments, edit settings, control schedules | No | Yes |
| Monitor active games, review cheating reports | No | Yes |
| Disqualify players, correct disputed results | No | Yes |

- Administrators are provisioned through a secure process. Players can never grant themselves admin rights by changing browser data or API requests.
- Every consequential admin action goes in the audit log with the actor, the timestamp and a reason.

## Registration

Only administrators create tournaments. A player can register when all of these hold:

1. Registration is open.
2. The participant limit has not been reached.
3. The player is not already registered.
4. The new tournament's schedule doesn't conflict with the player's other tournaments (see Scheduling).

When registration closes, the eligible participant list is locked. A tournament needs at least **4** eligible participants to begin.

## League

The default number of rounds depends on the locked participant count N. Admins can override it before registration closes.

| Participants | League rounds |
|---|---|
| 4 to 7 | 2 |
| 8 to 15 | 3 |
| 16 or more | 4 |

Swiss pairings, for every round:

1. Group players by current score.
2. Avoid repeat opponents.
3. Balance White and Black.
4. Give a bye when the count is odd. No player gets a second bye while another eligible player has had none.
5. Publish pairings before the session begins.

Scoring: win 1, draw 0.5, loss 0, bye 1.

## Qualification

Q = max(4, 2^⌈log₂(⌈N/4⌉)⌉), where N is the locked participant count.

| N | 12 | 16 | 20 | 32 | 40 | 64 | 100 |
|---|---|---|---|---|---|---|---|
| Q | 4 | 4 | 8 | 8 | 16 | 16 | 32 |

The highest-ranked players qualify. League tiebreaks settle equal scores, in this order (our choice; the spec leaves it open):

1. Points
2. Buchholz (sum of opponents' points; byes add nothing)
3. Sonneborn-Berger (points of beaten opponents plus half the points of drawn opponents)
4. Number of wins
5. Rating

## Knockout

Each matchup has three 15+0 games:

1. Game 1: player A is White.
2. Game 2: player B is White.
3. Game 3: colours are assigned at random.

A 1.5 to 1.5 aggregate goes to **Armageddon**: White 5+0, Black 4+0, and Black advances on a draw. The player who had Black in game 3 takes White in Armageddon (our choice; the spec leaves it open). A matchup ends early once a player reaches 2 points.

Bracket seeding is standard: 1 v Q, 2 v Q−1 and so on, placed so seeds 1 and 2 can only meet in the final. The higher seed is player A. The knockout continues until one champion remains.

## Scheduling

- Every standard game gets a fixed **30-minute session** (15:00 per side). The session stays reserved even if the game ends early.
- All league pairings in a round start together. All knockout matchups in a bracket round start together, and their games use the same slots. A matchup gets three consecutive sessions.
- When a game ends early, the board turns read-only and shows the result and a countdown to the next game.
- When a clock runs out, the server decides the result.
- The next knockout round is scheduled only after the previous one is fully resolved, with extra time reserved for tiebreaks.
- All official times are stored in UTC and shown in each player's time zone.

### Conflicts across tournaments

Every player has one schedule covering all of their tournaments. A registration is rejected if any reserved session would overlap, or come within **10 minutes** of, another reserved session. The check covers whole reserved sessions, not expected game lengths.

| Tournament A | Tournament B | Outcome |
|---|---|---|
| 10:00 to 10:30 | 10:20 to 10:50 | Rejected (overlap) |
| 10:00 to 10:30 | 10:40 to 11:10 | Accepted (10-minute buffer) |

Reservations: all known league sessions are reserved for registered players. Knockout sessions are provisionally reserved for everyone who could qualify, and released for non-qualifiers once qualification is complete.

## Disconnections

- A disconnected player has **60 seconds** to reconnect, and their clock keeps running.
- If they reconnect in time, the game resumes from the server's latest valid position.
- If they don't, the game is marked abandoned and the opponent wins by forfeit. An admin can review exceptional circumstances.
- A browser refresh never resets the clock or restores an earlier position.
- If an outage affects a whole round, admins can suspend the tournament and reschedule it.

## Fair play

The fair-play system produces evidence and recommendations only. Disqualification needs an authorized human decision, and players can appeal.
