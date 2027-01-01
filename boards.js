/* Unpuzzling Words — a fresh board for every game. Used by the game (index.html) and the score server (server/rules.js).
   A puzzle released with mix: true deals its 60 letters and 4 spaces into new places each time. The board from the Workshop
   (puzzle.start) sets how hard: every dealt board has its letters about as far from their words as that one does, so no one
   gets a lucky board. Any arrangement of the same tiles can be won, since four open spaces let every tile reach every cell. */
(() => {
  "use strict";
  const CLOSE = 0.04; // a dealt board's travel is within this share of the Workshop board's
  const places = {}; // word length, board size -> every line of cells a word could sit on
  function linesFor(len, n) {
    return places[len + "x" + n] ||= (() => {
      const out = [];
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (c + len <= n) out.push(Array.from({ length: len }, (_, i) => r * n + c + i));
        if (r + len <= n) out.push(Array.from({ length: len }, (_, i) => (r + i) * n + c));
      }
      return out;
    })();
  }
  // About how many slides it takes to bring one word together, wherever that's easiest, in either direction.
  function wordTravel(word, cells, n) {
    const L = word.length, spots = {}, far = (a, b) => Math.abs(Math.floor(a / n) - Math.floor(b / n)) + Math.abs((a % n) - (b % n));
    for (const ch of word) spots[ch] ||= cells.flatMap((c, i) => (c === ch ? [i] : []));
    const near = {}; for (const ch in spots) near[ch] = cells.map((_, i) => spots[ch].reduce((m, s) => Math.min(m, far(s, i)), 99));
    let best = 999;
    for (const w of [word, [...word].reverse().join("")]) for (const line of linesFor(L, n)) {
      let least = 0; for (let k = 0; k < L; k++) least += near[w[k]][line[k]];
      if (least >= best) continue;
      const used = new Set(); let sum = 0;
      for (let k = 0; k < L; k++) if (cells[line[k]] === w[k]) used.add(line[k]);
      for (let k = 0; k < L && sum < best; k++) {
        if (cells[line[k]] === w[k]) continue;
        let m = 99, pick = -1; for (const s of spots[w[k]]) { const d = far(s, line[k]); if (d < m && !used.has(s)) { m = d; pick = s; } }
        used.add(pick); sum += m;
      }
      if (sum < best) best = sum;
    }
    return best;
  }
  const travel = (words, cells, n) => words.reduce((sum, w) => sum + wordTravel(w, cells, n), 0);
  // No word, and no four letters of one, is already spelled.
  function quiet(words, cells, n) {
    const lines = [];
    for (let i = 0; i < n; i++) for (const l of [cells.slice(i * n, i * n + n), cells.filter((_, k) => k % n === i)]) lines.push(l.join(""), l.slice().reverse().join(""));
    return !words.some((w) => { for (let k = 0; k < Math.max(1, w.length - 3); k++) if (lines.some((l) => l.includes(w.slice(k, k + 4)))) return true; return false; });
  }
  const sorted = (s) => [...s].sort().join("");

  /** True for a board this puzzle could have dealt: the same tiles, nothing spelled, and not easier than the rest. */
  function fair(puzzle, start) {
    if (start === puzzle.start) return true;
    if (!puzzle.mix || typeof start !== "string" || sorted(start) !== sorted(puzzle.start)) return false;
    const cells = [...start], n = puzzle.size;
    return quiet(puzzle.words, cells, n) && travel(puzzle.words, cells, n) >= Math.floor(travel(puzzle.words, [...puzzle.start], n) * (1 - CLOSE)) - 1;
  }
  /** A new opening board: shuffled, then nudged two tiles at a time until it's as hard as the Workshop's. */
  function deal(puzzle, random = Math.random) {
    if (!puzzle.mix) return puzzle.start;
    const { words, size: n } = puzzle, goal = travel(words, [...puzzle.start], n), room = Math.max(1, goal * CLOSE);
    for (let turn = 0; turn < 8; turn++) {
      const cells = [...puzzle.start];
      for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
      const each = words.map((w) => wordTravel(w, cells, n)); let now = each.reduce((a, b) => a + b, 0);
      for (let s = 0; s < 1500; s++) {
        if (Math.abs(now - goal) <= room && quiet(words, cells, n)) return cells.join("");
        const a = Math.floor(random() * cells.length), b = Math.floor(random() * cells.length), x = cells[a], y = cells[b];
        if (x === y) continue;
        cells[a] = y; cells[b] = x;
        const next = words.map((w, i) => (w.includes(x) || w.includes(y) ? wordTravel(w, cells, n) : each[i])), sum = next.reduce((p, q) => p + q, 0);
        // Closer to the goal, or already close and only breaking up something spelled.
        if (Math.abs(sum - goal) <= Math.max(Math.abs(now - goal), room)) { now = sum; next.forEach((v, i) => { each[i] = v; }); } else { cells[a] = x; cells[b] = y; }
      }
    }
    return puzzle.start;
  }
  globalThis.UW_BOARDS = { deal, fair, travel: (puzzle, start = puzzle.start) => travel(puzzle.words, [...start], puzzle.size), quiet: (puzzle, start) => quiet(puzzle.words, [...start], puzzle.size) };
})();
