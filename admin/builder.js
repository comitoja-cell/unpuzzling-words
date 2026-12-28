/* Unpuzzling Words — turns a list of words into a playable puzzle. Used by the Workshop (admin/index.html).
   Pure functions, no page or network, so tests can run them in node.

   How a board is made:
   1. arrange(): fit every word onto the 8x8 board, letting words share letters where they cross or meet.
   2. pickTiles(): fill the rest up to 60 tiles so the puzzle is short exactly as many letters as its level needs.
   3. scramble(): slide tiles at random from that finished board. Playing those slides backward solves it,
      so every opening board is certain to be solvable. */
(() => {
  "use strict";
  const N = 8, CELLS = N * N, TILES = 60, GAPS = CELLS - TILES;
  const MIN_WORDS = 5, MIN_LEN = 3, MAX_LEN = N;
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const count = (s) => { const c = {}; for (const x of s) c[x] = (c[x] || 0) + 1; return c; };
  const letters = (words) => words.reduce((n, w) => n + w.length, 0);

  // The level a word list makes, from its total letters: the ranges in the difficulty guide. Under 45 is too few for a puzzle.
  const LEVELS = [{ name: "Easy", from: 45, to: 50 }, { name: "Medium", from: 51, to: 59 }, { name: "Hard", from: 60, to: 64 }, { name: "Extra hard", from: 65, to: Infinity }];
  const MIN_LETTERS = LEVELS[0].from;
  const levelOf = (words) => { const n = letters(words); return LEVELS.find((l) => n >= l.from && n <= l.to)?.name || ""; };
  // How many letters the words have to share, also from the guide: Easy 0, Medium 2 to 3, Hard 4 to 5, Extra hard 6 or more.
  function shortFor(words) {
    const n = letters(words), level = levelOf(words);
    return level === "Medium" ? (n < 56 ? 2 : 3) : level === "Hard" ? (n < 63 ? 4 : 5) : level === "Extra hard" ? Math.max(6, n - TILES) : 0;
  }
  // The number of shared letters that suits each level. Only advice: any number the words allow can be built.
  const ADVICE = { Easy: [0, 1], Medium: [2, 3], Hard: [4, 5], "Extra hard": [6, Infinity] };
  const adviceFor = (words) => ADVICE[levelOf(words)] || [0, Infinity];
  /** The most times each letter could be shared: { E: 3, ... }. A word can't share a letter with itself, so the word
      that uses a letter most always needs that many tiles of it. */
  function canShare(words) {
    const out = {}, need = count(words.join(""));
    for (const c of Object.keys(need).sort()) { const n = need[c] - Math.max(...words.map((w) => w.split(c).length - 1)); if (n > 0) out[c] = n; }
    return out;
  }
  /** The fewest and most letters these words can share. The fewest is what it takes to fit on 60 tiles. */
  const sharedLimits = (words) => [Math.max(0, letters(words) - TILES), Object.values(canShare(words)).reduce((a, b) => a + b, 0)];
  /** The shared letters of a board: every copy the words need beyond the tiles there are, most needed first. ["E", "E", "C"]. */
  function sharedLetters(words, board) {
    const need = count(words.join("")), have = count(board), over = (c) => need[c] - (have[c] || 0);
    return Object.keys(need).filter((c) => over(c) > 0).sort((a, b) => over(b) - over(a) || (a < b ? -1 : 1)).flatMap((c) => Array(over(c)).fill(c));
  }
  /** The tiles no word needs, in order. ["A", "A", "K"]. */
  function spareLetters(words, board) {
    const need = count(words.join("")), have = count(board.replace(/\./g, ""));
    return Object.keys(have).sort().flatMap((c) => Array(Math.max(0, have[c] - (need[c] || 0))).fill(c));
  }
  /** Proves a board can be won: plays its solution one slide at a time, by the game's own rules, from the opening
      board to the end. "" if every word gets spelled, or what's wrong. The score server repeats this before a release. */
  function problem(words, board) {
    const b = [...board.start], from = b.join("");
    if (b.length !== CELLS || !/^[A-Z.]+$/.test(from) || b.filter((c) => c === ".").length !== GAPS) return "The board isn't 60 letters and 4 spaces.";
    if (spelled(b, words).length) return "A word is already spelled at the start.";
    for (const [f, t] of board.solution) { if (!beside(f)?.includes(t) || b[f] === "." || b[t] !== ".") return "The solution has a slide that isn't allowed."; b[t] = b[f]; b[f] = "."; }
    return spelled(b, words).length === words.length ? "" : "The solution doesn't spell every word.";
  }
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  /** How many tiles of each letter a board has: { A: 4, ... }. */
  const tilesOf = (start) => count(start.replace(/\./g, ""));
  /** The fewest tiles of a letter these words can do with: as many as the word that uses it most. */
  const fewest = (words, c) => Math.max(0, ...words.map((w) => w.split(c).length - 1));
  /** One more (by = 1) or one fewer (by = -1) tile of a letter. A board always has 60, so another letter gives its place
      up or takes the free one: { tiles, other }, or null if none can. Letters in `mine` were set by hand and stay as they are. */
  function swap(words, tiles, c, by, mine = {}) {
    const need = count(words.join("")), have = (x) => tiles[x] || 0, over = (x) => have(x) - (need[x] || 0);
    if (by < 0 && have(c) <= fewest(words, c)) return null;
    const free = [...new Set([...Object.keys(tiles), ...Object.keys(need)])].filter((x) => x !== c && !(x in mine)).sort();
    const best = (list, by) => list.reduce((a, x) => (a === null || by(x) > by(a) ? x : a), null);
    let other;
    if (by > 0) { const can = free.filter((x) => have(x) > fewest(words, x)); other = best(can.filter((x) => over(x) > 0), over) ?? best(can, over); } // a spare one first, then one that can be shared
    else {
      const short = free.filter((x) => over(x) < 0), missing = Object.keys(need).reduce((n, x) => n + Math.max(0, -over(x)), 0);
      other = (over(c) > 0 && missing > shortFor(words) ? best(short, (x) => -over(x)) : null) ?? best(free.filter((x) => need[x] && over(x) >= 0), (x) => -over(x)) ?? best(free, (x) => -over(x));
    }
    if (other == null) return null;
    const next = { ...tiles, [c]: have(c) + by, [other]: have(other) - by };
    for (const x in next) if (!next[x]) delete next[x];
    return { tiles: next, other };
  }

  const slidesFor = (words) => ({ "": 200, Easy: 200, Medium: 400 })[levelOf(words)] || 6000; // 6000 is a full scramble

  /** Two words where spelling one spells the other for free, forward or backward: [shorter, longer], or null. BALL is in BALLOON, POTS is STOP backward. */
  function hidden(words) {
    for (const a of words) for (const b of words) if (a !== b && a.length <= b.length && (b.includes(a) || b.includes([...a].reverse().join("")))) return [a, b];
    return null;
  }
  const hiddenText = ([a, b]) => `${a} is ${b.includes(a) ? "inside" : a.length === b.length ? "the reverse of" : "inside"} ${b}${b.includes(a) || a.length === b.length ? "" : " backward"}, so spelling ${b} would spell both.`;
  /** Tidies one typed word: { word } or { error }. */
  function readWord(raw, words) {
    const word = String(raw).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[\s'’-]/g, "").toUpperCase();
    if (!word) return {};
    if (/[^A-Z]/.test(word)) return { word, error: `${word} has something that isn't a letter.` };
    if (word.length < MIN_LEN) return { word, error: `${word} is too short. Words need at least ${MIN_LEN} letters.` };
    if (word.length > MAX_LEN) return { word, error: `${word} is too long. Words can have up to ${MAX_LEN} letters.` };
    if (words.includes(word)) return { word, error: `${word} is already on the list.` };
    for (const w of words) { const pair = hidden([w, word]); if (pair) return { word, error: `${word} wasn't added. ${hiddenText(pair)}` }; }
    return { word };
  }

  function lines(cells) {
    const out = [];
    for (let i = 0; i < N; i++) {
      const row = cells.slice(i * N, i * N + N), col = cells.filter((_, k) => k % N === i);
      for (const l of [row, col]) out.push(l.join(""), l.slice().reverse().join(""));
    }
    return out;
  }
  const spelled = (cells, words) => { const l = lines(cells); return words.filter((w) => l.some((x) => x.includes(w))); };

  /** One attempt at fitting the words: simulated annealing. Returns 64 cells ("." = free) or null. */
  function arrange(words, short, must, set, steps, random, tried = () => {}) {
    const at = [], cell = range(CELLS).map(() => new Uint8Array(26)), total = new Uint8Array(CELLS), codes = words.map((w) => [...w].map((c) => c.charCodeAt(0) - 65));
    const all = letters(words), need = count(words.join("")), tiles = new Uint8Array(26), most = new Uint8Array(26).fill(CELLS); // tiles[c]: spots holding letter c, most[c]: how many there can be
    for (const [c, n] of [...Object.entries(count(must)).map(([c, n]) => [c, need[c] - n]), ...Object.entries(set)]) most[c.charCodeAt(0) - 65] = n;
    let clash = 0, used = 0, over = 0; // over: spots beyond what their letter can have
    const bad = (i) => { if (total[i] < 2) return 0; let m = 0; const at = cell[i]; for (let c = 0; c < 26; c++) if (at[c] > m) m = at[c]; return total[i] - m; };
    const place = () => { const d = random() * 4 | 0; return d; };
    const spot = (w) => { const L = codes[w].length, d = place(), line = random() * N | 0, off = random() * (N - L + 1) | 0; return { d, line, off }; };
    const index = (p, L, k) => { const j = p.off + (p.d & 1 ? L - 1 - k : k); return p.d & 2 ? j * N + p.line : p.line * N + j; };
    const change = (w, p, by) => { const c = codes[w]; for (let k = 0; k < c.length; k++) { const i = index(p, c.length, k); clash -= bad(i); if (!total[i]) used++; const x = c[k]; if (by > 0) { if (!cell[i][x]++ && tiles[x]++ >= most[x]) over++; } else if (!--cell[i][x] && --tiles[x] >= most[x]) over--; total[i] += by; if (!total[i]) used--; clash += bad(i); } };
    words.forEach((_, w) => { at[w] = spot(w); change(w, at[w], 1); });
    const cost = () => 2 * clash + Math.max(0, short - (all - used)) + over;
    let now = cost();
    for (let s = 0; s < steps; s++) {
      if (!now) { tried(s); return range(CELLS).map((i) => (total[i] ? String.fromCharCode(65 + cell[i].findIndex((x) => x)) : ".")); }
      const heat = 1.1 * (1 - s / steps) + 0.18, w = random() * words.length | 0, old = at[w];
      let p = spot(w);
      if (random() < 0.35) { const L = codes[w].length; p = { ...old, off: random() * (N - L + 1) | 0, d: old.d ^ (random() < 0.5 ? 1 : 0) }; }
      change(w, old, -1); change(w, p, 1);
      const next = cost();
      if (next <= now || random() < Math.exp((now - next) / heat)) { now = next; at[w] = p; } else { change(w, p, -1); change(w, old, 1); }
    }
    tried(steps);
    return null;
  }

  const shuffle = (a, random) => { for (let i = a.length - 1; i > 0; i--) { const j = random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  /** Adds the tiles no word needs, so the board has 60 tiles and exactly `short` shared letters, the ones in `must` among them.
      `set` holds the letters whose number of tiles was chosen by hand. */
  function pickTiles(cells, words, short, must, set, random) {
    const need = count(words.join("")), have = count(cells.filter((c) => c !== ".")), missing = [];
    for (const c in need) for (let i = have[c] || 0; i < need[c]; i++) missing.push(c);
    const out = cells.slice(), free = shuffle(range(CELLS).filter((i) => out[i] === "."), random), want = TILES - (CELLS - free.length), extra = [];
    for (const c in set) { // these first, exactly as asked
      const more = set[c] - (have[c] || 0); if (more < 0) return null;
      extra.push(...Array(more).fill(c)); short -= Math.max(0, (need[c] || 0) - set[c]);
      for (let i = missing.length; i--;) if (missing[i] === c) missing.splice(i, 1);
    }
    if (short < 0) return null;
    shuffle(missing, random);
    for (const c of must) { const i = missing.indexOf(c); if (i < 0) return null; missing.push("*" + missing.splice(i, 1)[0]); } // to the end, where they stay shared
    missing.forEach((c, i) => { missing[i] = c.at(-1); });
    extra.push(...missing.splice(0, Math.max(0, missing.length - short)));
    if (missing.length !== short || extra.length > want) return null;
    const open = (c) => !missing.includes(c) && !(c in set), safe = Object.keys(need).filter(open), pool = safe.length ? safe : [..."EAIONRTLSUDGHMCPBYFWKVXZJQ"].filter(open);
    if (!pool.length && extra.length < want) return null;
    while (extra.length < want) extra.push(...shuffle(pool.slice(), random).slice(0, want - extra.length));
    extra.forEach((c, k) => { out[free[k]] = c; });
    return out;
  }

  const beside = (i) => [i % N ? i - 1 : -1, i % N < N - 1 ? i + 1 : -1, i - N, i + N < CELLS ? i + N : -1].filter((j) => j >= 0);
  /** Slides at random from the finished board. Returns the opening board and the moves that solve it. */
  function scramble(done, words, slides, random) {
    let best = null;
    for (let t = 0; t < (slides > 1000 ? 12 : 90); t++) {
      const b = done.slice(), path = [], seen = new Set([b.join("")]);
      let last = -1, lastTo = -1;
      for (let s = 0; s < slides; s++) {
        const moves = [];
        for (let g = 0; g < CELLS; g++) if (b[g] === ".") for (const j of beside(g)) if (b[j] !== "." && !(j === lastTo && g === last)) moves.push([j, g]);
        const key = ([j, g]) => { b[g] = b[j]; b[j] = "."; const k = b.join(""); b[j] = b[g]; b[g] = "."; return k; };
        const fresh = slides > 1000 ? moves : moves.filter((m) => !seen.has(key(m)));
        const [j, g] = (fresh.length ? fresh : moves)[random() * (fresh.length || moves.length) | 0];
        b[g] = b[j]; b[j] = "."; last = j; lastTo = g; path.push([g, j]);
        if (slides <= 1000) seen.add(b.join(""));
      }
      if (spelled(b, words).length) continue;
      const l = lines(b), bits = words.filter((w) => w.length > 4 && range(w.length - 3).some((k) => l.some((x) => x.includes(w.slice(k, k + 4))))).length;
      const moved = b.filter((c, i) => c !== done[i]).length, score = moved - 20 * bits;
      if (!best || score > best.score) best = { score, start: b.join(""), solution: path.reverse() };
      if (slides > 1000) break;
    }
    return best;
  }

  // How many letters end up shared: what the level needs, or more if the letters set by hand leave no other way.
  function shortWith(words, set, must) {
    const need = count(words.join("")), all = Object.keys(need).every((c) => c in set), mine = Object.keys(need).reduce((n, c) => n + (c in set ? Math.max(0, need[c] - set[c]) : 0), 0);
    const spare = Object.keys(set).reduce((n, c) => n + Math.max(0, set[c] - (need[c] || 0)), 0);
    return all ? mine : Math.max(must.length, shortFor(words), mine, letters(words) + spare - TILES);
  }

  /** Builds a board with `short` shared letters. `must` names the ones that have to be among them. `set` says how many tiles
      some letters (or all of them) get, { O: 14 }, and the rest are up to the Workshop. Gives the page a moment to breathe between attempts. Resolves to a board, or null if none fits. */
  async function build(words, { must = [], set = {}, short = shortWith(words, set, must), seconds = 20, random = Math.random, stop = () => false, wait = () => new Promise((r) => setTimeout(r)) } = {}) {
    const slides = slidesFor(words), end = Date.now() + seconds * 1000;
    while (Date.now() < end && !stop()) {
      const cells = arrange(words, short, must, set, 60000, random);
      const done = cells && pickTiles(cells, words, short, must, set, random), open = done && scramble(done, words, slides, random);
      if (open && !problem(words, open)) return { size: N, gaps: GAPS, start: open.start, tiles: open.start.replace(/\./g, "").split("").sort().join(""), short, slides, solution: open.solution };
      await wait();
    }
    return null;
  }

  /* ---------- how hard a board is ----------
     Solves the board from scratch, many times over, and counts the tries it takes: move a word, see whether everything fits
     using only the tiles on the board, repeat. Few shared letters and lots of spare ones leave many ways to finish, so it
     goes quickly. Released puzzles come out in the same order as the times people take on them. */
  // Tries, as a power of ten, where each level starts, measured on boards the Workshop makes for that level.
  const EFFORT = [[1.9, "Easy"], [3.3, "Medium"], [4.9, "Hard"], [6, "Extra hard"], [7, ""]];
  const playsLike = (effort) => EFFORT.slice(0, 4).findLast(([from], i) => !i || effort >= from)[1];
  /** Where an effort falls on the four level bands: 0 is the start of Easy, 4 the end of Extra hard. */
  const placeOf = (effort) => { const e = Math.min(EFFORT[4][0], Math.max(EFFORT[0][0], effort)), i = Math.min(3, EFFORT.findLastIndex(([from]) => e >= from)); return i + (e - EFFORT[i][0]) / (EFFORT[i + 1][0] - EFFORT[i][0]); };
  /** Solves a board over and over. Resolves to { effort, solved }, or null if stopped. */
  async function simulate(words, start, { times = 40, seconds = 10, random = Math.random, stop = () => false, wait = () => new Promise((r) => setTimeout(r)) } = {}) {
    const caps = tilesOf(start), end = Date.now() + seconds * 1000, all = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", set = Object.fromEntries([...all].map((c) => [c, caps[c] || 0]));
    let tries = 0, solved = 0, last = Date.now();
    while (solved < times && Date.now() < end) {
      if (stop()) return null;
      const done = arrange(words, 0, [], set, 60000, random, (n) => { tries += n; }); if (done) solved++;
      if (Date.now() - last > 40) { await wait(); last = Date.now(); }
    }
    return { effort: Math.log10(Math.max(1, tries / Math.max(1, solved))), solved };
  }

  globalThis.UW_BUILDER = { N, TILES, GAPS, MIN_WORDS, MIN_LETTERS, MIN_LEN, MAX_LEN, LEVELS, letters, levelOf, hidden, hiddenText, shortFor, adviceFor, canShare, sharedLimits, sharedLetters, spareLetters, problem, readWord, spelled, build, tilesOf, fewest, swap, simulate, playsLike, placeOf };
})();
