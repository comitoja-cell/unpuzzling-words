# Unpuzzling Words

Slide the tiles to spell all 13 words at once. A word puzzle by Games Over Coffee.

Plain HTML/CSS/JS, no build step. Open `index.html` in a browser, or host the folder as a static site.

## Files

| File | What it is |
|---|---|
| `index.html` | Page structure: home, leaderboard, game board, How to play, settings, win screen |
| `logo.svg` | Placeholder logo (tab icon). The home screen has the same drawing inline in `index.html` |
| `styles.css` | All styling. Design tokens live in `:root` at the top |
| `themes.js` | Theme data: words and the exact tile inventory per theme |
| `game.js` | Game logic: shuffle, moves, undo, word detection, win state, sounds, keys |

## Screens

The URL hash picks the screen: no hash (or `#home`) is home, `#play` is the game, `#play-<id>` is one past puzzle, `#unpuzzles` lists every puzzle, `#leaderboard` is the leaderboard.
Any puzzle can be played any number of times. A game in progress is kept in that browser's `localStorage`.
After a win, players enter a name (no accounts). The leaderboard shows the 20 fastest per puzzle, one row per device (its best time).
It uses the server whose address is in `config.js`; while that is empty, scores stay in the browser.

## Score server

`server/` is a Cloudflare Worker with a D1 database. It replays each submitted game from the puzzle's opening board before accepting it.
The game lives at https://unpuzzlingwords.com (also comitoja-cell.github.io/unpuzzling-words). The score server is live at the address in `config.js`, and only accepts scores from the addresses in ORIGINS in `server/worker.js`. It's, in Jake's Cloudflare account (Worker `unpuzzling-words-scores`, database `unpuzzling-words`).
To deploy a change: `cd server && npm install && npx wrangler deploy`. To remove a score, delete its row from the `scores` table.
Redeploy the server whenever `themes.js` changes, since it reads the same puzzles.

The How to play window opens whenever `#play` is entered with no moves made, and from the ? icon. Opening it pauses the timer.

## Rules (as implemented)

- 8×8 board, 60 letter tiles, 4 empty spaces. One tile moves at a time.
- A word counts when it reads along a row or a column in any direction (left, right, up, or down), anywhere on the board. Words may share letters.
- Any arrangement showing all 13 words wins. Nothing locks; moving a letter out un-spells the word.
- Every puzzle has one fixed opening board (`start` in `themes.js`), the same for everyone. With four empty spaces every arrangement is reachable, so every shuffle is solvable. A forward-only solution for the coffee tile set was verified by search.

## Keys

A gold glow marks the letter you are holding.

| Key | Action |
|---|---|
| Arrows | Move the glow. If the next space is empty, the letter slides into it; otherwise the glow hops to the next letter |
| A–Z | Jump to the next tile with that letter (press again to cycle) |
| Tab / Shift+Tab | Next / previous letter that can move right now |
| Shift+arrow | Hop over an empty space without sliding anything |
| Delete / Backspace / Ctrl+Z | Undo |
| Enter Enter | Start over (same puzzle, opening board, clock back to zero) |
| Esc | Settings, or close the open window |
| ? | How to play |

Mouse: click a tile beside an empty space to slide it, or click any tile to pick it up.

## Adding a theme

Copy the `coffee` block in `themes.js`, set `words`, set `tiles` to the exact 60-letter inventory, and set `available: true`. Verify the inventory can spell every word at once (a crossword-style layout with shared letters) before shipping it.

## Ads

No ad slots right now (removed in v1.3.0). Planned sizes when they return: 160×600 rail, 300×250 square, 728×90 banner (320×50 on phones).

## Deploy

Any static host works: GitHub Pages, Netlify, Vercel, Cloudflare Pages. Point it at the repo root.

## Mobile app (later)

Wrap this folder with Capacitor for iOS/Android, add touch swipe handling in `game.js`, and add AdMob.
