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
| `boards.js` | Deals a fresh board for every game, on puzzles released since January 2027 (`mix: true`). Shared by the game and the server |
| `themes.js` | The first puzzle, Coffee, and how levels work. Shared by the game and the server |
| `palette.js` | The 50 colors, and every shade worked out from a puzzle's two |
| `latest.js` | Adds the puzzles released from the Workshop, and paints the page in the newest one's colors |
| `admin/` | The private admin page: stats and the Workshop; `builder.js` makes the boards |
| `config.js` | The score server's address. Empty = scores stay in the browser (handy offline) |
| `logo.svg`, `apple-touch-icon.png`, `og.png` | Tab icon, phone home-screen icon, and the original link-preview image (the live one is painted in the newest puzzle's colors by `server/preview.js`, from `og-base.png`) |
| `server/` | Score server: `worker.js` (HTTP), `rules.js` (what a valid score is), `workshop.js` (drafts and releasing), `stats.js`, `schema.sql`, `names.js` (name filter) |
| `tests/` | `node --test tests/*.test.mjs`: score rules, stats, the Workshop and puzzle data |
| `.github/workflows/pages.yml` | On every push to `main`: run the tests, then publish the site files only |

## How it works

**Screens** are picked by the URL hash: none (home), `#play` (the newest puzzle), `#play-<id>` (a past puzzle),
`#unpuzzles`, `#leaderboard`. Anyone can play any puzzle any number of times; there are no accounts.

**Saving.** A game in progress (board, moves, clock) is kept in the browser's `localStorage`, one per
puzzle, and survives a reload. Nothing read back is trusted: a saved game is used only if its moves,
replayed from the opening board, give exactly the saved board. Bad or old data is ignored.

**How to play** shows touch controls on phones and tablets and keyboard controls elsewhere
(`(hover: none) and (pointer: coarse)`); a link at the bottom switches to the other set.

**Levels.** `UW_LEVEL` in `themes.js` picks the level from the total number of letters; its pill colors are `.level` in `styles.css`, the
only colors besides gold and brown.

**Timer.** Runs while the letters are visible. After 60 seconds without a move, or while any window is
open, it stops and the letters hide, so nobody can plan off the clock. Start over resets it.

**Leaderboard.** Every finish goes on it by itself, by anyone, as many times as they like, fastest first with fewer
moves breaking ties, 100 at a time. The browser sends the full list of moves; the server replays them from the
puzzle's opening board and accepts only a real solve (`server/rules.js`). Everyone is "No name 1",
"No name 2" and so on from their first move (the `players` table) until they add one, on the win screen or on the leaderboard page. A name belongs to the browser (a random id), so it goes on all of
that player's finishes and on their next ones (`server/leaderboard.js`). Limits: names 1 to 20 characters with a
rude-word filter; times faster than 30 ms per move are refused; each network may send 60 finishes and 30 names an
hour. The time itself is reported by the browser and can't be proven.

**Averages and sharing.** The average time and moves are over every finish on the leaderboard, so they always match
it. They show beside the current game above the board, on the win screen and on the leaderboard. Share
my result opens the share sheet on phones and copies the result on computers, with a link straight
to that puzzle.

## Adding a puzzle

Sign in at https://unpuzzlingwords.com/admin, open the Workshop tab, and start a new unpuzzle: a theme, words
(3 to 8 letters, at least 45 letters in all) and two of the 50 colors. The board makes itself
(`admin/builder.js`): it finds a layout where every word fits, picks 60 tiles that are short the right number of
letters for the level, then slides tiles at random from that layout, so the board can always be solved. Test play
opens the real game with only that draft in it; nothing is saved or counted. Release puts it live within about a
minute, with no push or deploy. A released puzzle can't be changed or deleted, because scores depend on it.

Released puzzles live in the `puzzles` table. The server hands them out as `/puzzles.js` (never the solution), which
every page loads in `<head>` so it opens in the newest puzzle's colors; `latest.js` adds them to Coffee, which is in
`themes.js`, and keeps a copy in the browser in case the server can't be reached.

**Colors.** `palette.js` works out every shade from a puzzle's primary and secondary. The game and leaderboard use
their own puzzle's pair; the home page and All unpuzzles use the newest one's.

## Score server

Worker `unpuzzling-words-scores` and database `unpuzzling-words` in Jake's Cloudflare account.
The game's address must be listed in `ORIGINS` in `server/worker.js`, or the browser will refuse the
server's replies. To set up the tables: `cd server && npm run schema`. To remove a score, delete its
row from the `scores` table (and from `finishes`, to take it out of the averages).

## Admin page

`admin/index.html`, at https://unpuzzlingwords.com/admin, is Jake's private page: the Workshop (above) and stats. The old
/stats address forwards to it. The stats cover visits, games started,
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
