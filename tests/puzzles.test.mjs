// Puzzle data checks: run before adding a new week's puzzle. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../themes.js";

const released = globalThis.UW_THEMES.filter((t) => t.available);
const sorted = (s) => [...s].sort().join("");

test("ids are unique", () => {
  const ids = globalThis.UW_THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("weeks start on a Monday, one week apart, oldest first", () => {
  released.forEach((t, i) => {
    assert.match(t.week, /^\d{4}-\d{2}-\d{2}$/, t.id);
    const d = new Date(t.week + "T00:00:00Z");
    assert.equal(d.getUTCDay(), 1, `${t.id} week should start on a Monday`);
    if (i) assert.equal(d - new Date(released[i - 1].week + "T00:00:00Z"), 7 * 864e5, `${t.id} should follow the previous week`);
  });
});

for (const t of released) {
  test(`${t.id}: board, tiles and words fit together`, () => {
    assert.equal(t.start.length, t.size * t.size, "board size");
    assert.equal(t.tiles.length, t.size * t.size - t.gaps, "tile count");
    assert.equal([...t.start].filter((c) => c === ".").length, t.gaps, "empty spaces");
    assert.equal(sorted(t.start.replaceAll(".", "")), sorted(t.tiles), "opening board uses exactly the tiles");
    for (const w of t.words) {
      assert.match(w, /^[A-Z]+$/, w);
      assert.ok(w.length <= t.size, `${w} fits in a row`);
      for (const ch of new Set(w)) assert.ok([...w].filter((c) => c === ch).length <= [...t.tiles].filter((c) => c === ch).length, `${w} has enough ${ch} tiles`);
    }
    assert.ok(t.name && t.name.length <= 30, "name");
  });

  test(`${t.id}: the opening board doesn't give words away`, () => {
    const n = t.size, rows = [], cells = [...t.start];
    for (let i = 0; i < n; i++) {
      const row = cells.slice(i * n, i * n + n).join(""), col = cells.filter((_, k) => k % n === i).join("");
      rows.push(row, col, [...row].reverse().join(""), [...col].reverse().join(""));
    }
    assert.deepEqual(t.words.filter((w) => rows.some((r) => r.includes(w))), []);
  });
}
