/* Unpuzzling Words — the first puzzle. Every later one is made in the Workshop (admin/) and kept in the score
   server's database; latest.js adds those to this list. Loaded by the game (index.html) and the score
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
  }
];

// A puzzle's level comes from how many letters its words have in all (Jake). The Workshop uses the same ranges
// (admin/builder.js). How many letters are shared is for Jake to see and choose there; it never changes the level.
globalThis.UW_LEVEL = (t) => {
  const letters = t.words.join("").length;
  return letters < 51 ? "Easy" : letters < 60 ? "Medium" : letters < 65 ? "Hard" : "Extra hard";
};
