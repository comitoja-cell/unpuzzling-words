/* Unpuzzling Words — the puzzles, oldest first. Loaded by the game (index.html) and the score
   server (server/worker.js), so both always agree. Only puzzles with available: true are shown.
   Each needs: primary and secondary (its two colors), words, tiles (exactly size*size - gaps letters), start (the opening board, row by
   row, "." for empty), and released (the date it came out). Never change a released puzzle's start:
   scores depend on it. Checked by tests/puzzles.test.mjs; see README.md, "Adding a puzzle". */

globalThis.UW_THEMES = [
  {
    id: "coffee",
    name: "Coffee",
    released: "2026-12-21",
    available: true,
    primary: "#d4a24c",
    secondary: "#2c1308",
    size: 8,
    gaps: 4,
    words: [
      "BEANS", "BREW", "CAFFEINE", "COFFEE", "ESPRESSO", "FILTER", "ICE",
      "LATTE", "MOCHA", "MUG", "SUGAR"
    ],
    // Exact tile inventory from the version_2 sheet (60 tiles).
    tiles:
      "AAAAA" + "BB" + "CCC" + "EEEEEEEEE" + "FFFFF" + "GG" + "H" + "IIII" +
      "K" + "LLL" + "MMM" + "NN" + "OOOO" + "P" + "RRRR" + "SSSSS" + "TTT" +
      "UU" + "W",
    // The opening board, left to right, top to bottom ("." = empty). Everyone starts from this one,
    // so times can be compared. Never change it once scores exist for this puzzle.
    start: "MEAURFCOHLWPS.ETGLRALBETACATEI.ERSFSSEFNU.NFMIECKIFEIRSEOMOG.BOA",
    // Share-card emoji
    emoji: "☕"
  },
  { id: "farm",  name: "Farm Animals", available: false },
  { id: "space", name: "Outer Space",  available: false },
  { id: "jobs",  name: "Jobs",         available: false }
];

// A puzzle's level comes from how many letters it is short: letters the words need, one word at a
// time, minus the tiles on the board. Every letter short is a tile two words must share.
globalThis.UW_SHORT = (t) => {
  const need = t.words.join("");
  return [...new Set(need)].reduce((n, c) => n + Math.max(0, need.split(c).length - t.tiles.split(c).length), 0);
};
globalThis.UW_LEVEL = (t) => {
  const short = globalThis.UW_SHORT(t);
  return short < 2 ? "Easy" : short < 4 ? "Medium" : short < 6 ? "Hard" : "Extra hard";
};
