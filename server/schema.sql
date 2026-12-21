-- One row per device per puzzle: that player's best finish.
CREATE TABLE IF NOT EXISTS scores (
  puzzle  TEXT    NOT NULL,
  player  TEXT    NOT NULL,   -- random id made by the browser; never sent back out
  name    TEXT    NOT NULL,
  ms      INTEGER NOT NULL,
  moves   INTEGER NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (puzzle, player)
);
CREATE INDEX IF NOT EXISTS scores_rank ON scores (puzzle, ms, moves, at);
