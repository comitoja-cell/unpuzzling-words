-- Unpuzzling Words leaderboard. Safe to run again: everything is IF NOT EXISTS.

-- One row per player (a random browser id) per puzzle: that player's best finish.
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
