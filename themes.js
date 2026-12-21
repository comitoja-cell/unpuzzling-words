/* Unpuzzling Words — the puzzles, oldest first. Loaded by the game (index.html) and the score
   server (server/worker.js), so both always agree. Only puzzles with available: true are shown.
   Each needs: words, tiles (exactly size*size - gaps letters), start (the opening board, row by
   row, "." for empty), and week (the Monday it starts). Never change a released puzzle's start:
   scores depend on it. Checked by tests/puzzles.test.mjs; see README.md, "Adding next week's puzzle". */

globalThis.UW_THEMES = [
  {
    id: "coffee",
    name: "Coffee",
    week: "2026-12-21", // the Monday it starts; it runs through that Sunday
    tagline: "The original. 13 words, 60 tiles, 4 open spaces.",
    available: true,
    size: 8,
    gaps: 4,
    words: [
      "BEANS", "BREW", "CAFFEINE", "COFFEE", "ESPRESSO", "FILTER", "ICE",
      "LATTE", "MILK", "MOCHA", "MUG", "ROAST", "SUGAR"
    ],
    // Exact tile inventory from the version_2 sheet (60 tiles).
    tiles:
      "AAAAA" + "BB" + "CCC" + "EEEEEEEEE" + "FFFFF" + "GG" + "H" + "IIII" +
      "K" + "LLL" + "MMM" + "NN" + "OOOO" + "P" + "RRRR" + "SSSSS" + "TTT" +
      "UU" + "W",
    // The opening board, left to right, top to bottom ("." = empty). Everyone starts from this one,
    // so times can be compared. Never change it once scores exist for this puzzle.
    start: "KTFTS.FGNAWTSEMBRPHAFICFMLISREFROUUEESGAISC.NELLOOEEARCEE.MI.AOB",
    // Share-card emoji
    emoji: "☕"
  },
  { id: "farm",  name: "Farm Animals", available: false },
  { id: "space", name: "Outer Space",  available: false },
  { id: "jobs",  name: "Jobs",         available: false }
];
