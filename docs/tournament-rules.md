# Tournament rules (spec v1.0)

The rules the tournament engine and scheduler must enforce. Source: Chess tournament platform technical specification v1.0, December 2026.

## Format

- Time control: set by the admin for each tournament when creating it (15+0 rapid by default; presets from 3+2 to 30+0, or custom). It can't change once registration opens.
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
- Every consequential admin action goes in the audit log with the actor and the timestamp. A written reason is required only for fair-play decisions, because the player sees it.
- Admins can cancel a tournament (games not yet played are called off, live ones stop, calendar holds are freed) and delete a tournament that isn't running. Both ask for confirmation first and can't be undone.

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
5. Registration order (earlier first). There are no ratings.

## Knockout

Each matchup has three games at the tournament's time control:

1. Game 1: player A is White.
2. Game 2: player B is White.
3. Game 3: colours are assigned at random.

A 1.5 to 1.5 aggregate goes to **Armageddon**: White 5+0, Black 4+0 (for tournaments faster than 5 minutes a side: White gets the tournament's base time and Black 80% of it), and Black advances on a draw. The player who had Black in game 3 takes White in Armageddon (our choice; the spec leaves it open). A matchup ends early once a player reaches 2 points.

Bracket seeding is standard: 1 v Q, 2 v Q−1 and so on, placed so seeds 1 and 2 can only meet in the final. The higher seed is player A. The knockout continues until one champion remains.

## Scheduling

- Every standard game gets a fixed **session** long enough for both clocks to run out, plus 40 moves of increment each, rounded up to 5 minutes (at least 10). 15+0 gives the spec's 30 minutes, 10+5 also 30, 3+2 gives 10. The session stays reserved even if the game ends early.
- Games are **1 minute** apart throughout: between league rounds, between games of a knockout match, and between knockout rounds. The only long break is **10 minutes** between the end of the league and the knockout. The published schedule is the latest each session can start.
- **Rounds start early when they can.** A new league or knockout round starts 1 minute after the last game of the previous round ends (the knockout 10 minutes after the last league game), and every later session moves up by the same amount. In a knockout match, the next game starts 1 minute after the previous game of that match ends, without waiting for the other matches.
- All league pairings in a round start together. All knockout matchups in a bracket round start their first game together.
- When a game ends early, the board turns read-only and shows the result and a countdown to the next game.
- When a clock runs out, the server decides the result.
- The next knockout round is scheduled only after the previous one is fully resolved, with extra time reserved for tiebreaks.
- All official times are stored in UTC and shown in each player's time zone.

### Timing guarantees

The runner enforces these whatever happens to the clock or the network:

- A league round's pairings are published only after every game of the previous round is over, so league rounds never overlap.
- The knockout starts only after every league game is over, and its first game always waits at least a **10-minute break** after the last league game, even if the league ran late.
- A knockout game is created only after the previous game of that match is over.
- If a round runs past the next round's slot, the next round still waits its full gap. If round 1 starts late, it starts 3 minutes after its pairings are published.
- Times only ever move earlier than published, except when games run late.
- A tournament still open for registration is re-laid out when these gaps change (on deploy), keeping every player's reservations.
- A tournament game never starts while either player is still in another tournament game (if another event's game overran, this one waits).
- Games start only while their tournament is running. Cancelling a tournament calls off scheduled games and stops live ones.
- If disqualifications leave fewer than two players in the league, the tournament ends. If they leave two or three, the top two play a final.
- A **league** game neither player turns up for (or both leave) is a **double forfeit**: it counts as played and lost by both (0 points each, no tiebreak credit), settled automatically, so everyone has the same number of league games on record.
- A **knockout** game abandoned by both players has no result until an admin sets one on the admin page. The match waits for that.

### Conflicts across tournaments

Every player has one schedule covering all of their tournaments. A registration is rejected if any reserved session would overlap, or come within **10 minutes** of, another reserved session. The check covers whole reserved sessions, not expected game lengths.

| Tournament A | Tournament B | Outcome |
|---|---|---|
| 10:00 to 10:30 | 10:20 to 10:50 | Rejected (overlap) |
| 10:00 to 10:30 | 10:40 to 11:10 | Accepted (10-minute buffer) |

Reservations: all known league sessions are reserved for registered players. Knockout sessions are provisionally reserved for everyone who could qualify, and released for non-qualifiers once qualification is complete.

## Disconnections

- Draws are automatic for stalemate, threefold repetition, insufficient material and the 50-move rule. If a player runs out of time but the opponent couldn't possibly checkmate (a lone king, or king and one bishop or knight against a bare king), the game is a draw.
- Premoves: on the opponent's turn a player can queue one move; it is played the moment their turn starts, if it's still legal.
- A disconnected player has **2 minutes** to reconnect in games of 5 minutes a side or more (1 minute in faster games), and their clock keeps running. Each reconnection resets the window.
- The site notices a dropped connection within about 20 seconds, reconnects on its own, and refreshes the board when the connection, the tab or the window comes back. A move that couldn't be sent is undone on the board with a message, so it can simply be played again.
- If they reconnect in time, the game resumes from the server's latest valid position.
- If they don't, the game is marked abandoned and the opponent wins by forfeit. An admin can review exceptional circumstances.
- A browser refresh never resets the clock or restores an earlier position.
- If an outage affects a whole round, admins can suspend the tournament and reschedule it.

## Watching and reviewing

- Anyone, signed in or not, can watch a tournament game live.
- Each game has a chat. Signed-in players and spectators can post (up to 300 characters, at most 5 messages in 10 seconds). Everyone in the game, players included, sees every message with the sender's username and whether they are White, Black, a spectator or an admin. Passing hints is not allowed; admins review game chats.
- Each player has a public stats page: results overall and by colour, best winning streak, tournament finishes, and recent games.
- Players get in-app notifications (bell icon, and optional desktop alerts) for upcoming games, games starting, results, tournament news, and fair-play decisions.
- After a game, its players (and admins) can review it with Stockfish: every move gets an evaluation, the engine's best move, and a label from how much it lowered the mover's winning chances (in percentage points): best (the engine's choice), excellent (under 2), good (under 5), inaccuracy (under 10), mistake (under 20), blunder (20 or more). Three special labels: brilliant (a sound sacrifice: it gives up material and is still among the best moves), great (the only good move: the engine's second choice is at least 15 points worse), and miss (the opponent had just lost 10 or more points and this move doesn't take advantage of it). Each side gets an accuracy score and a count of each label.
- Players can keep private notes on any move, or on the whole game.

## Fair play

The fair-play system produces evidence and recommendations only. Disqualification needs an authorized human decision, and players can appeal.

### Analysis

- Every finished league, knockout and Armageddon game is analysed with Stockfish (depth 12 by default). Friendly test games are not.
- The first 10 half-moves (opening theory), forced moves (only one legal move) and positions already decided by more than 4 pawns are not counted. Losses are capped at 5 pawns a move, so one blunder can't hide everything else.
- For each side we measure the **engine match rate** (moves equal to Stockfish's first choice) and the **average centipawn loss** (ACPL).
- A side is flagged only with at least 12 counted moves:

| Risk | Match rate | ACPL |
|---|---|---|
| High | 90% or more | 12 or less |
| Medium | 80% or more | 20 or less |

A flag opens a report for admins with the move-by-move comparison. The player isn't told about open reports.

### Decisions

- **Dismiss**: nothing changes, and the player is never told.
- **Uphold**: the player is disqualified from that tournament. They leave the standings. Their unplayed games and any knockout match they're still in go to their opponents, and a game in progress is forfeited. Finished results stand. The player sees the decision and its reason on their profile.
- Every decision needs a reason and is written to the audit log.

### Appeals

A player can appeal an upheld decision once, in writing, from their profile. An admin grants or denies it with a reason. Granting clears the player's record (the report becomes dismissed). Results already applied in that tournament stand.
