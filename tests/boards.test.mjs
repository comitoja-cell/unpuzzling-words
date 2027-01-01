// Fresh boards for every game (boards.js). Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../themes.js";
import "../boards.js";
import "../admin/builder.js";
import { checkFinish, spelled } from "../server/rules.js";

const { deal, fair, travel, quiet } = globalThis.UW_BOARDS, sorted = (s) => [...s].sort().join("");
const seeded = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const LISTS = { Easy: "BEAN BREW CUP DRIP FOAM ICE LATTE MILK MOCHA MUG POT ROAST SIP", Medium: "BEANS BREW COFFEE CREAM DRIP FILTER FOAM ICE LATTE MILK MOCHA MUG ROAST", Hard: "BEANS BREW COFFEE CREAM ESPRESSO FILTER ICE LATTE MILK MOCHA MUG ROAST SUGAR" };
const made = {};
for (const [level, list] of Object.entries(LISTS)) { const words = list.split(" "), b = await globalThis.UW_BUILDER.build(words, { random: seeded(7), seconds: 60 }); made[level] = { id: level.toLowerCase(), available: true, size: 8, gaps: 4, words, start: b.start, solution: b.solution, mix: true }; }

for (const [level, p] of Object.entries(made)) test(`${level}: every game gets its own board, with the same letters and the same difficulty`, () => {
  const goal = travel(p), seen = new Set([p.start]), random = seeded(3);
  for (let i = 0; i < 60; i++) {
    const b = deal(p, random);
    assert.equal(sorted(b), sorted(p.start), "same letters, 4 spaces");
    assert.ok(Math.abs(travel(p, b) - goal) <= Math.max(1, goal * 0.04), `${travel(p, b)} is close to ${goal}`);
    assert.equal(spelled(p, [...b]).length, 0); assert.ok(quiet(p, b) && fair(p, b)); seen.add(b);
  }
  assert.equal(seen.size, 61, "no repeats");
});

test("puzzles released before this keep their one board", () => {
  const coffee = globalThis.UW_THEMES[0];
  assert.equal(deal(coffee), coffee.start); assert.ok(fair(coffee, coffee.start)); assert.ok(!fair(coffee, deal({ ...coffee, mix: true }, seeded(1))));
});

// Brings any board to a given finished one whose spaces are the last four cells. A cell at a time: a space goes into the cell,
// then the letter is walked to it with the other spaces, never touching what's already in place. The last 2x4 corner is searched.
function solve(start, goal, random) {
  const near = (i) => [i % 8 ? i - 1 : -1, i % 8 < 7 ? i + 1 : -1, i - 8, i + 8 < 64 ? i + 8 : -1].filter((j) => j >= 0), b = [...start], moves = [], locked = new Set();
  const slide = (f, t) => { b[t] = b[f]; b[f] = "."; moves.push([f, t]); };
  const path = (from, to, ok) => { const prev = new Map([[from, -1]]), q = [from]; for (const x of q) { if (to(x)) { const out = []; for (let y = x; y !== -1; y = prev.get(y)) out.unshift(y); return out; } for (const y of near(x)) if (!prev.has(y) && ok(y)) { prev.set(y, x); q.push(y); } } return null; };
  const open = (cell, keep) => { if (b[cell] === ".") return true; const p = path(cell, (x) => b[x] === ".", (y) => !locked.has(y) && !keep.includes(y)); if (!p) return false; for (let k = p.length - 1; k > 0; k--) slide(p[k - 1], p[k]); return true; };
  const bring = (cell) => {
    if (b[cell] === goal[cell]) return true;
    if (!open(cell, [])) return false;
    const route = path(cell, (x) => b[x] === goal[cell], (y) => !locked.has(y)); let at = route.at(-1);
    for (let k = route.length - 2; k >= 0; k--) { if (!open(route[k], k ? [at, cell] : [at])) return false; slide(at, route[k]); at = route[k]; }
    return b[cell] === goal[cell];
  };
  const order = [...Array(48).keys(), 48, 56, 49, 57, 50, 58, 51, 59];
  for (const cell of order) {
    for (let t = 0; !bring(cell); t++) { // in its own way: stir the rest a little and try again
      if (t > 300) return null;
      for (let s = 0; s < 12; s++) { const all = b.flatMap((c, g) => (c === "." && !locked.has(g) ? near(g).filter((x) => b[x] !== "." && !locked.has(x)).map((x) => [x, g]) : [])); slide(...all[Math.floor(random() * all.length)]); }
    }
    locked.add(cell);
  }
  const from = b.join(""), prev = new Map([[from, null]]), q = [from];
  for (const x of q) {
    if (x === goal) { const tail = []; for (let y = x; prev.get(y); y = prev.get(y)[0]) tail.unshift(prev.get(y)[1]); return [...moves, ...tail]; }
    [...x].forEach((c, g) => { if (c === ".") for (const f of near(g)) if (x[f] !== "." && !locked.has(f)) { const y = [...x]; y[g] = y[f]; y[f] = "."; const k = y.join(""); if (!prev.has(k)) { prev.set(k, [x, [f, g]]); q.push(k); } } });
  }
  return null;
}
test("dealt boards can always be won, all the way to an accepted finish", () => {
  const random = seeded(11); let won = 0;
  for (const p of Object.values(made)) {
    const done = [...p.start]; for (const [f, t] of p.solution) { done[t] = done[f]; done[f] = "."; }
    // the finished board with its spaces walked to the last row's end, and the slides back from there
    const back = [], b = done.slice(); for (let c = 63; c >= 60; c--) { let g = b.findLastIndex((x, i) => x === "." && i <= c); while (g !== c) { const row = Math.floor(g / 8), n = g % 8 !== c % 8 && row < 7 ? g + Math.sign(c % 8 - g % 8) : row < 7 ? g + 8 : g + Math.sign(c - g); if (b[n] !== ".") { b[g] = b[n]; b[n] = "."; back.unshift([g, n]); } g = n; } }
    assert.ok(b.slice(60).every((x) => x === "."));
    for (let i = 0; i < 15; i++) {
      const start = deal(p, random), m = solve(start, b.join(""), random); assert.ok(m, "solved");
      const body = { puzzle: p.id, player: "0b7e2c1a-5f3d-4c8e-9a6b-1d2e3f4a5b6c", ms: 9e5, start, moves: [...m, ...back] }, r = checkFinish(body, [p]);
      assert.equal(r.ok, true, r.error); won++;
      assert.equal(checkFinish({ ...body, start: p.start }, [p]).ok, false, "the same slides don't win from another board");
      assert.equal(checkFinish({ ...body, start: undefined }, [p]).ok, false);
      assert.equal(checkFinish(body, [{ ...p, mix: false }]).ok, false, "older puzzles take only their own board");
    }
  }
  assert.ok(won === 45, `${won} wins`);
});

test("made-up boards are refused", () => {
  const p = made.Medium, done = [...p.start]; for (const [f, t] of p.solution) { done[t] = done[f]; done[f] = "."; }
  const almost = p.solution.slice(-3), near = [...p.start]; for (const [f, t] of p.solution.slice(0, -3)) { near[t] = near[f]; near[f] = "."; }
  for (const start of [near.join(""), done.join(""), p.start.replace("E", "A"), p.start.slice(1), "", null, 7, {}, []]) {
    assert.equal(fair(p, start), false, String(start).slice(0, 12));
    assert.equal(checkFinish({ puzzle: p.id, player: "0b7e2c1a-5f3d-4c8e-9a6b-1d2e3f4a5b6c", ms: 9e5, start, moves: almost }, [p]).ok, false);
  }
  assert.equal(checkFinish({ puzzle: p.id, player: "0b7e2c1a-5f3d-4c8e-9a6b-1d2e3f4a5b6c", ms: 9e5, moves: p.solution }, [p]).ok, true, "the Workshop's own board still counts");
});
