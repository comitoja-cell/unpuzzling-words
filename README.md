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

The URL hash picks the screen: no hash (or `#home`) is home, `#play` is the game, `#leaderboard` is the leaderboard.
The leaderboard keeps this browser's 10 best finished games in `localStorage`. A shared one needs a server; replace `scoresFor` and `addScore` in `game.js`.

The How to play window opens whenever `#play` is entered with no moves made, and from the ? icon. Opening it pauses the timer.

## Rules (as implemented)

- 8×8 board, 60 letter tiles, 4 empty spaces. One tile moves at a time.
- A word counts when it reads along a row or a column in any direction (left, right, up, or down), anywhere on the board. Words may share letters.
- Any arrangement showing all 13 words wins. Nothing locks; moving a letter out un-spells the word.
- Each game is a fresh random shuffle. With four empty spaces every arrangement is reachable, so every shuffle is solvable. A forward-only solution for the coffee tile set was verified by search.

## Keys

A gold glow marks the letter you are holding.

| Key | Action |
|---|---|
| Arrows | Move the glow. If the next space is empty, the letter slides into it; otherwise the glow hops to the next letter |
| A–Z | Jump to the next tile with that letter (press again to cycle) |
| Tab / Shift+Tab | Next / previous letter that can move right now |
| Shift+arrow | Hop over an empty space without sliding anything |
| Delete / Backspace / Ctrl+Z | Undo |
| Enter Enter | Start over (same puzzle, opening board) |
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
