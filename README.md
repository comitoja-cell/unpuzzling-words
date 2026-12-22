# Unpuzzling Words

A sliding word puzzle: slide letter tiles around a crowded board to spell every word on the list at once.
Live at **https://unpuzzlingwords.com**. Created by Jake Comito (Games Over Coffee).

The site is plain HTML, CSS and JavaScript with no build step and no dependencies. The shared
leaderboard is a small Cloudflare Worker with a D1 (SQLite) database.

## Layout

| Path | What it is |
|---|---|
| `index.html` | Every screen: home, game, How to play, settings, win, all unpuzzles, leaderboard |
| `styles.css` | All styling. Colors and fonts are tokens in `:root` at the top |
| `game.js` | Game logic: board, moves, undo, word detection, timer, saving, screens, keys, sound |
| `themes.js` | The puzzles: words, tiles, opening board and release date. Shared by the game and the server |
| `config.js` | The score server's address. Empty = scores stay in the browser (handy offline) |
| `logo.svg`, `apple-touch-icon.png`, `og.png` | Tab icon, phone home-screen icon, link-preview image |
| `server/` | Score server: `worker.js` (HTTP), `rules.js` (what a valid score is), `schema.sql`, `names.js` (name filter) |
| `tests/` | `node --test tests/*.test.mjs`: score rules and puzzle data checks |
| `.github/workflows/pages.yml` | On every push to `main`: run the tests, then publish the site files only |

## How it works

**Screens** are picked by the URL hash: none (home), `#play` (the newest puzzle), `#play-<id>` (a past puzzle),
`#unpuzzles`, `#leaderboard`. Anyone can play any puzzle any number of times; there are no accounts.

**Saving.** A game in progress (board, moves, clock) is kept in the browser's `localStorage`, one per
puzzle, and survives a reload. Nothing read back is trusted: a saved game is used only if its moves,
replayed from the opening board, give exactly the saved board. Bad or old data is ignored.

**How to play** shows touch controls on phones and tablets and keyboard controls elsewhere
(`(hover: none) and (pointer: coarse)`); a link at the bottom switches to the other set.

**Levels.** `UW_LEVEL` in `themes.js` picks the level; its pill colors are `.level` in `styles.css`, the
only colors besides gold and brown.

**Timer.** Runs while the letters are visible. After 60 seconds without a move, or while any window is
open, it stops and the letters hide, so nobody can plan off the clock. Start over resets it.

**Leaderboard.** After a win the player can add a name. The browser sends the full list of moves; the
server replays them from the puzzle's opening board and accepts only a real solve
(`server/rules.js`). It keeps one row per browser (a random id), that browser's best time, and shows
the top 20 per puzzle, fastest first, fewer moves breaking ties. Limits: names 1 to 20 characters
with a rude-word filter; times faster than 30 ms per move are refused; each network may post 30
scores an hour. The time itself is reported by the browser and can't be proven.

**Averages and sharing.** Every win, named or not, is sent to `/finishes`, checked the same way, and
counted once per browser per puzzle (its first finish), 60 an hour per network. The average time and
moves show beside the current game above the board, on the win screen and on the leaderboard. Share
my result opens the share sheet on phones and copies the result on computers, with a link straight
to that puzzle.

## Adding a puzzle

1. Copy the `coffee` block in `themes.js`. Set `id`, `name`, `words`, `tiles` (exactly 60 letters),
   `released` (today's date), and `start`: the opening board, 64
   characters read left to right, top to bottom, `.` for the 4 empty spaces.
2. Make sure a solution exists: every word must fit on the board at once.
3. Run `node --test tests/*.test.mjs`. It checks the tiles, board, words and date.
4. Push to `main` (the site updates itself), then redeploy the server so it knows the new puzzle:
   `cd server && npm install && npx wrangler deploy`.

The level (Easy, Medium, Hard, Extra hard) and the word and letter counts are worked out from `words`
and `tiles`; see `UW_LEVEL` in `themes.js`.

Never change a puzzle's `start` once people have scores on it.

## Score server

Worker `unpuzzling-words-scores` and database `unpuzzling-words` in Jake's Cloudflare account.
The game's address must be listed in `ORIGINS` in `server/worker.js`, or the browser will refuse the
server's replies. To set up the tables: `cd server && npm run schema`. To remove a score, delete its
row from the `scores` table (and from `finishes`, to take it out of the averages).

## Stats page

`stats/index.html`, at https://unpuzzlingwords.com/stats/, is Jake's private dashboard: visits, games started,
completed and shared, by day, device, puzzle and source, as people (distinct browsers) and totals. It also shows
how many words people reached in puzzles they didn't finish, and visits from shared results (`?from=share`). The game sends
one small event for each (`track()` in `game.js`); `server/stats.js` stores and adds them up. Progress is sent
once when play stops, not per word, because the free plan caps database writes at 100,000 a day for the whole
account; past that the leaderboard stops too. A full play is about 15 writes. The page itself holds
no numbers. It asks for the password in the Worker secret `STATS_PASSWORD`; changing that secret signs everyone out.
When uploading the Worker through the API instead of wrangler, send `keep_bindings: ["secret_text"]` or the secret is lost.
To test locally, put `STATS_PASSWORD=anything` in `server/.dev.vars` (never committed) and run `npx wrangler dev`.

## Keys

| Key | Action |
|---|---|
| Arrows | Move the glowing letter; toward an empty space it slides in, otherwise the glow hops |
| A–Z | Jump to the next tile with that letter |
| Tab / Shift+Tab | Next / previous letter that can move |
| Shift+arrow | Hop over an empty space without sliding |
| Delete / Backspace / Ctrl+Z | Undo |
| Enter, twice | Start over |
| Esc | Settings, or close the open window |
| ? | How to play |

Mouse and touch: click or tap a letter next to an empty space to slide it. If it has more than one
space beside it, that picks it up and the spaces pulse; click or tap the one you want.

## Later

Ads (planned sizes 160×600, 300×250, 728×90 / 320×50), and a phone app wrapped with Capacitor.
