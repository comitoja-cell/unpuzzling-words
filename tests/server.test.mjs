// Score server rules. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../themes.js";
import { solved, rude, cleanName, checkSubmission, checkFinish, checkEvent, MIN_MS_PER_MOVE } from "../server/rules.js";

// A tiny made-up puzzle (no real puzzle's solution is kept in this public repo).
//   C A .        C A T
//   X Y T   ->   X Y .   one move: the T slides up (cell 5 to cell 2)
//   Q R S        Q R S
const TINY = { id: "tiny", name: "Tiny", available: true, size: 3, gaps: 1, words: ["CAT", "AY"], start: "CA.XYTQRS" };
const SOLUTION = [[5, 2]];
const PUZZLES = [...globalThis.UW_THEMES, TINY];
const coffee = PUZZLES.find((t) => t.id === "coffee");
const PLAYER = "0b7e2c1a-5f3d-4c8e-9a6b-1d2e3f4a5b6c";
const submit = (over = {}) => checkSubmission({ puzzle: "tiny", player: PLAYER, name: "Jake", ms: 60_000, moves: SOLUTION, ...over }, PUZZLES);

test("a real solution is accepted", () => {
  assert.equal(solved(TINY, SOLUTION), true);
  assert.equal(solved(TINY, [[5, 2], [2, 5], [5, 2]]), true, "moving back and forth still counts");
  const r = submit();
  assert.equal(r.ok, true);
  assert.deepEqual(r.entry, { puzzle: "tiny", player: PLAYER, name: "Jake", ms: 60_000, moves: 1 });
});

test("unfinished, illegal and malformed games are refused", () => {
  assert.equal(solved(TINY, []), false, "no moves");
  assert.equal(solved(TINY, [[5, 2], [2, 5]]), false, "undone");
  assert.equal(solved(TINY, [[1, 2]]), false, "legal move, words not spelled");
  assert.equal(solved(coffee, [[0, 9]]), false, "diagonal");
  assert.equal(solved(coffee, [[0, 16]]), false, "jump of two");
  assert.equal(solved(coffee, [[7, 8]]), false, "wraps across rows");
  assert.equal(solved(coffee, [[-1, 0]]), false, "off the board");
  assert.equal(solved(coffee, [[1.5, 2]]), false, "not a whole number");
  assert.equal(solved(coffee, [["0", "1"]]), false, "strings");
  assert.equal(solved(coffee, [[0]]), false, "half a move");
  for (const bad of [[], "nope", null, Array(20001).fill([0, 1])]) assert.equal(submit({ moves: bad }).ok, false);
});

test("a move must slide a tile into an empty space", () => {
  const filled = coffee.start.indexOf("K"), empty = coffee.start.indexOf(".");
  assert.equal(solved(coffee, [[empty, empty + 1]]), false, "moving an empty space");
  assert.equal(solved(coffee, [[filled, filled + 1]]), false, "onto another tile");
});

test("impossible times are refused", () => {
  assert.equal(submit({ moves: Array(5).fill(0).flatMap(() => [[5, 2], [2, 5]]).concat([[5, 2]]), ms: 11 * MIN_MS_PER_MOVE - 1 }).ok, false);
  assert.equal(submit({ moves: Array(5).fill(0).flatMap(() => [[5, 2], [2, 5]]).concat([[5, 2]]), ms: 11 * MIN_MS_PER_MOVE }).ok, true);
  for (const ms of [0, -5, 1.5, "100000", 31 * 864e5]) assert.equal(submit({ ms }).ok, false, String(ms));
});

test("names: cleaned, length-checked, rude ones refused", () => {
  assert.equal(cleanName("  Big \u200b  Lou \n"), "Big Lou");
  assert.equal(cleanName(undefined), "");
  assert.equal(submit({ name: "   " }).field, "name");
  assert.equal(submit({ name: "x".repeat(21) }).field, "name");
  assert.equal(submit({ name: "x".repeat(20) }).ok, true);
  assert.equal(submit({ name: "😀".repeat(20) }).ok, true, "emoji count as one character each");
  for (const n of ["sh1thead", "f u c k", "FUUUCK", "a$$hole"]) assert.equal(rude(n), true, n);
  for (const n of ["Scunthorpe", "Cassandra", "Matsushita", "Peacock", "Espresso Ed"]) assert.equal(rude(n), false, n);
});

test("unknown puzzles, bad ids and odd bodies are refused", () => {
  assert.equal(submit({ puzzle: "farm" }).status, 404, "not released");
  assert.equal(submit({ puzzle: "coffee" }).status, 422, "real puzzle, wrong moves");
  assert.equal(submit({ puzzle: "nope" }).status, 404);
  for (const player of ["", "abc", "0B7E2C1A-5F3D-4C8E-9A6B-1D2E3F4A5B6C", null, 7]) assert.equal(submit({ player }).status, 400);
  for (const body of [null, [], "x", 5]) assert.equal(checkSubmission(body, PUZZLES).status, 400);
});

test("a finish needs no name but must be a real, verified game", () => {
  const finish = (over = {}) => checkFinish({ puzzle: "tiny", player: PLAYER, ms: 60_000, moves: SOLUTION, ...over }, PUZZLES);
  assert.deepEqual(finish(), { ok: true, entry: { puzzle: "tiny", player: PLAYER, ms: 60_000, moves: SOLUTION.length } });
  assert.equal(finish({ name: "anything" }).ok, true);
  assert.equal(finish({ puzzle: "nope" }).status, 404);
  assert.equal(finish({ player: "x" }).status, 400);
  assert.equal(finish({ moves: [] }).status, 422);
  assert.equal(finish({ ms: 1 }).status, 422);
  for (const body of [null, [], "x", 5]) assert.equal(checkFinish(body, PUZZLES).status, 400);
});

test("only known events are counted, and only what's needed is kept", () => {
  const ev = (over = {}) => checkEvent({ kind: "start", player: PLAYER, device: "phone", puzzle: "tiny", ...over }, PUZZLES);
  assert.deepEqual(ev({ name: "Jake", extra: 1 }).entry, { kind: "start", player: PLAYER, device: "phone", puzzle: "tiny", source: "", words: 0, moves: 0, ms: 0 });
  assert.deepEqual(ev({ kind: "visit", source: "www.reddit.com" }).entry, { kind: "visit", player: PLAYER, device: "phone", puzzle: "", source: "www.reddit.com", words: 0, moves: 0, ms: 0 });
  assert.equal(ev({ kind: "progress", words: 1 }).entry.words, 1);
  assert.equal(ev({ kind: "progress", words: 0, moves: 40 }).entry.moves, 40);
  assert.equal(ev({ kind: "start", moves: 40 }).entry.moves, 0);
  for (const moves of [-1, 1.5, "9", 1e6]) assert.equal(ev({ kind: "finish", moves }).ok, false);
  for (const ms of [-1, 1.5, "9", 1e12]) assert.equal(ev({ kind: "finish", ms }).ok, false);
  for (const words of [-1, 99, 1.5, "1", undefined]) assert.equal(ev({ kind: "progress", words }).ok, false);
  assert.equal(ev({ kind: "visit", source: "<script>" }).entry.source, "");
  for (const bad of [{ kind: "nope" }, { device: "toaster" }, { player: "x" }, { puzzle: "nope" }, { puzzle: undefined }]) assert.equal(ev(bad).ok, false);
  for (const body of [null, [], "x", 5]) assert.equal(checkEvent(body, PUZZLES).ok, false);
});
