-- Unpuzzling Words leaderboard. Safe to run again: everything is IF NOT EXISTS.

-- Every finish of every puzzle: the leaderboard.
CREATE TABLE IF NOT EXISTS wins (
  id      INTEGER PRIMARY KEY,
  puzzle  TEXT    NOT NULL,   -- the puzzle's public id
  player  TEXT    NOT NULL,   -- random id made by the browser; never sent back out
  name    TEXT    NOT NULL,   -- as shown on the board, 1 to 20 characters; "No name" until they add one. The same on all of a player's rows
  ms      INTEGER NOT NULL,   -- time on the clock
  moves   INTEGER NOT NULL,
  at      INTEGER NOT NULL,   -- when it was finished (ms since 1970)
  UNIQUE (puzzle, player, ms, moves) -- the same finish sent twice counts once
);
CREATE INDEX IF NOT EXISTS wins_rank ON wins (puzzle, ms, moves, at);
CREATE INDEX IF NOT EXISTS wins_player ON wins (player);

-- Before Dec 22 2026 the leaderboard kept one row per player per puzzle here. No longer written; copied into wins.
CREATE TABLE IF NOT EXISTS scores (
  puzzle  TEXT    NOT NULL,   -- theme id from themes.js
  player  TEXT    NOT NULL,   -- random id made by the browser; never sent back out
  name    TEXT    NOT NULL,   -- as shown on the board, 1 to 20 characters
  ms      INTEGER NOT NULL,   -- time on the clock
  moves   INTEGER NOT NULL,
  at      INTEGER NOT NULL,   -- when that best finish happened (ms since 1970)
  PRIMARY KEY (puzzle, player)
);
CREATE INDEX IF NOT EXISTS scores_rank ON scores (puzzle, ms, moves, at);

-- Posts per network per hour. key = hash of the network address and the hour; nothing readable is kept.
CREATE TABLE IF NOT EXISTS throttle (
  key   TEXT    PRIMARY KEY,
  hour  INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS throttle_hour ON throttle (hour);

-- Every player's first finish of each puzzle, named or not, for the averages. Playing again doesn't change it.
CREATE TABLE IF NOT EXISTS finishes (
  puzzle  TEXT    NOT NULL,
  player  TEXT    NOT NULL,
  ms      INTEGER NOT NULL,
  moves   INTEGER NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (puzzle, player)
);

-- What visitors do, for the private stats page. One row per visit, start, progress report, finish or share.
-- One index only: each one is another write per event, and the free plan caps writes per day.
CREATE TABLE IF NOT EXISTS events (
  at      INTEGER NOT NULL,   -- ms since 1970
  day     TEXT    NOT NULL,   -- YYYY-MM-DD in New York
  kind    TEXT    NOT NULL,   -- visit, start, progress, finish, share
  player  TEXT    NOT NULL,   -- the same random browser id the leaderboard uses; no names or addresses
  device  TEXT    NOT NULL,   -- phone, tablet, desktop
  puzzle  TEXT    NOT NULL,   -- theme id; empty for a visit
  source  TEXT    NOT NULL,   -- the website that linked here, host name only; "share" for a shared result; empty if unknown
  words   INTEGER NOT NULL DEFAULT 0, -- progress only: the most words spelled at once so far in this game
  moves   INTEGER NOT NULL DEFAULT 0, -- progress and finish: moves made since this game's last report, so they add up
  ms      INTEGER NOT NULL DEFAULT 0, -- the same for time on the clock
  place   TEXT    NOT NULL DEFAULT '' -- city and state or country, from Cloudflare; empty before Dec 22 2026 or if unknown
);
CREATE INDEX IF NOT EXISTS events_day ON events (day, kind);

-- Every unpuzzle made in the Workshop, drafts and released. Coffee, the first, is in themes.js instead.
CREATE TABLE IF NOT EXISTS puzzles (
  id       TEXT    PRIMARY KEY, -- random, made when the draft is started
  slug     TEXT    UNIQUE,      -- its public id, from the name, set on release: used in links, scores and stats
  updated  INTEGER NOT NULL,    -- last saved (ms since 1970)
  released INTEGER,             -- when it came out; empty for a draft
  body     TEXT    NOT NULL     -- JSON: name, words, primary, secondary, board
);

-- Everyone who has made a move, numbered in the order they first played: "No name 7" until they add a name.
CREATE TABLE IF NOT EXISTS players (
  number INTEGER PRIMARY KEY,
  player TEXT NOT NULL UNIQUE
);

-- People who want an email when a new unpuzzle comes out.
CREATE TABLE IF NOT EXISTS subscribers (
  email   TEXT    PRIMARY KEY, -- lower case
  token   TEXT    NOT NULL UNIQUE, -- random, for their unsubscribe link
  joined  INTEGER NOT NULL,    -- when they signed up (ms since 1970)
  stopped INTEGER              -- when they unsubscribed; empty while they're on the list
);
-- The browsers each email was entered in, which connects it to plays and finishes.
CREATE TABLE IF NOT EXISTS subscriber_players (
  player TEXT PRIMARY KEY,
  email  TEXT NOT NULL
);

-- The email about each unpuzzle, as written in the admin page.
CREATE TABLE IF NOT EXISTS mailings (
  puzzle  TEXT    PRIMARY KEY, -- puzzles.id, or "coffee"
  subject TEXT    NOT NULL,
  message TEXT    NOT NULL,
  address TEXT    NOT NULL,    -- the postal address at the bottom
  updated INTEGER NOT NULL,
  started INTEGER              -- when it was sent to the list; people who joined later aren't sent it
);
-- Who has been sent which one, so nobody gets it twice.
CREATE TABLE IF NOT EXISTS mailed (
  puzzle TEXT    NOT NULL,
  email  TEXT    NOT NULL,
  at     INTEGER NOT NULL,
  PRIMARY KEY (puzzle, email)
);
-- Each person's own link in each email, and every time one was opened. The first email (Time Off) went out before links were tracked.
CREATE TABLE IF NOT EXISTS mail_links (
  code   TEXT PRIMARY KEY, -- 24 hex characters; says nothing about who it belongs to
  puzzle TEXT NOT NULL,
  email  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_clicks (
  code TEXT    NOT NULL,
  at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_clicks_code ON mail_clicks (code);
