/* Unpuzzling Words — the rules a score must pass. Pure functions, no I/O, so they're easy to test
   (see tests/server.test.mjs) and the same checks run everywhere. */

import "../boards.js"; // the same dealer the game uses (sets globalThis.UW_BOARDS)
import { BLOCK, ALLOW } from "./names.js";

export const MAX_NAME = 20;          // characters, counted as the player sees them
export const MAX_MOVES = 20000;      // far above any real game; caps the work one request can cause
export const MIN_MS_PER_MOVE = 30;   // faster than any person can play
export const MAX_MS = 30 * 864e5;    // 30 days on the clock
export const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/* ---------- names ---------- */
const rot13 = (s) => s.replace(/[a-z]/g, (c) => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
const blocked = rot13(BLOCK).split(" ").map((t) => new RegExp(t.replace(/\^|\$/g, "\\b")));
const fine = rot13(ALLOW).split("|");
const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s", "!": "i", "(": "c" };

/** True if the name contains a blocked word, including l33t spellings, stretched letters and s p a c i n g. */
export function rude(name) {
  let s = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  for (const w of fine) s = s.replaceAll(w, " ");
  s = s.replace(/[013457@$!(]/g, (c) => LEET[c]);
  const forms = [s, s.replace(/(.)\1+/g, "$1"), s.replace(/(.)\1+/g, "$1$1")];
  if (/^(\S[\s._-]+)+\S$/.test(s)) forms.push(s.replace(/[\s._-]/g, ""));
  return blocked.some((re) => forms.some((f) => re.test(f)));
}

/** Normalizes a submitted name: unicode-normalized, invisible characters removed, spaces collapsed. */
export const cleanName = (raw) =>
  String(raw ?? "").normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();

/* ---------- games ---------- */
/** Replays moves from the puzzle's opening board. True only if every move is legal and all words end up spelled. */
export function solved(puzzle, moves) {
  const n = puzzle.size, cells = puzzle.start.split("");
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 2) return false;
    const [a, b] = m;
    if (![a, b].every((x) => Number.isInteger(x) && x >= 0 && x < n * n)) return false;
    const step = Math.abs(Math.floor(a / n) - Math.floor(b / n)) + Math.abs((a % n) - (b % n));
    if (step !== 1 || cells[a] === "." || cells[b] !== ".") return false;
    cells[b] = cells[a]; cells[a] = ".";
  }
  return spelled(puzzle, cells).length === puzzle.words.length;
}
/** The puzzle's words that can be read on a board, in any direction along a row or column. */
export function spelled(puzzle, cells) {
  const n = puzzle.size, lines = [];
  for (let i = 0; i < n; i++) {
    const row = cells.slice(i * n, i * n + n), col = cells.filter((_, k) => k % n === i);
    for (const l of [row, col]) lines.push(l.join(""), l.slice().reverse().join(""));
  }
  return puzzle.words.filter((w) => lines.some((l) => l.includes(w)));
}

const TAKEN = /^(no ?name|player) ?\d*$/i;
/** Checks a name for the leaderboard. Returns { ok: true, name } or { ok: false, status, error, field }. */
export function checkName(raw) {
  const name = cleanName(raw);
  if (!name || [...name].length > MAX_NAME) return { ok: false, status: 422, error: `Enter a name of 1 to ${MAX_NAME} characters.`, field: "name" };
  // "No name 3" and "Player 7" are what the site calls people who haven't picked a name.
  if (rude(name) || TAKEN.test(name)) return { ok: false, status: 422, error: "Pick a different name.", field: "name" };
  return { ok: true, name };
}

/** The same for a finished game that comes with a name. */
export function checkSubmission(body, puzzles) {
  const game = checkFinish(body, puzzles), named = game.ok ? checkName(body.name) : game;
  return named.ok ? { ok: true, entry: { ...game.entry, name: named.name } } : named;
}

/**
 * Checks a finished game against the released puzzles.
 * Returns { ok: true, entry } or { ok: false, status, error }.
 */
export function checkFinish(body, puzzles) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, status: 400, error: "Bad request" };
  const p = puzzles.find((t) => t.id === body.puzzle && t.available);
  if (!p) return { ok: false, status: 404, error: "Unknown puzzle" };
  return checkGame(body, p);
}

export const EVENTS = ["visit", "start", "progress", "finish", "share"], DEVICES = ["phone", "tablet", "desktop"];

/** Checks one thing a visitor did, for the stats page. Returns { ok: true, entry } or { ok: false }. */
export function checkEvent(body, puzzles) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false };
  const { kind, player, device } = body;
  if (!EVENTS.includes(kind) || !DEVICES.includes(device) || typeof player !== "string" || !ID_RE.test(player)) return { ok: false };
  const p = puzzles.find((t) => t.id === body.puzzle && t.available);
  if (kind !== "visit" && !p) return { ok: false };
  if (kind === "progress" && !(Number.isInteger(body.words) && body.words >= 0 && body.words <= p.words.length)) return { ok: false };
  // Moves and time since the last report. Games opened before these were counted don't send them.
  const played = kind === "progress" || kind === "finish", moves = played ? body.moves ?? 0 : 0, ms = played ? body.ms ?? 0 : 0;
  if (!Number.isInteger(moves) || moves < 0 || moves > MAX_MOVES || !Number.isInteger(ms) || ms < 0 || ms > MAX_MS) return { ok: false };
  const source = kind === "visit" && typeof body.source === "string" && /^[a-z0-9.-]{1,60}$/.test(body.source) ? body.source : "";
  return { ok: true, entry: { kind, player, device, puzzle: kind === "visit" ? "" : p.id, source, words: kind === "progress" ? body.words : 0, moves, ms } };
}

// The player id, the clock, the board it began from and a full replay of the moves.
function checkGame(body, p) {
  // Puzzles with fresh boards: the game says which board it dealt, and it has to be one this puzzle could deal.
  const from = body.start === undefined || body.start === p.start ? p : globalThis.UW_BOARDS.fair(p, body.start) ? { ...p, start: body.start } : null;
  if (typeof body.player !== "string" || !ID_RE.test(body.player)) return { ok: false, status: 400, error: "Bad request" };
  const { moves, ms } = body;
  if (!Array.isArray(moves) || !moves.length || moves.length > MAX_MOVES || !Number.isInteger(ms) ||
      ms < moves.length * MIN_MS_PER_MOVE || ms > MAX_MS || !from || !solved(from, moves)) {
    return { ok: false, status: 422, error: "This game couldn't be verified." };
  }
  return { ok: true, entry: { puzzle: p.id, player: body.player, ms, moves: moves.length } };
}
