/* Unpuzzling Words — the Workshop: drafts, releasing, and the list of released puzzles.

   GET  /puzzles.js                                  -> a script that sets UW_LATEST: every puzzle released from the Workshop, oldest first
   GET  /workshop                                    -> { puzzles }: drafts and released puzzles. Needs the admin sign-in, like everything below
   POST /workshop { action: "save", puzzle }         -> { ok }        a draft, whole, replacing the last save
   POST /workshop { action: "delete", id }           -> { ok }        drafts only
   POST /workshop { action: "release", id }          -> { puzzle }    drafts only, and only if the board can be solved

   Coffee, the first puzzle, lives in themes.js. All others live in the `puzzles` table. A released puzzle
   can't be saved over, deleted or released again: people's scores depend on it. Solutions never leave the admin page. */

import { signedIn, dayOf } from "./stats.js";
import { ID_RE, spelled, solved } from "./rules.js";

export const MIN_LETTERS = 45, MAX_NAME = 24; // the same limits as admin/builder.js and the Theme box
const SIZE = 8, GAPS = 4, KEEP = 30_000; // ms this copy of the server remembers the released list
const bad = (error, status = 422) => ({ status, body: { error } });
const first = () => globalThis.UW_THEMES.filter((t) => t.available);

/* ---------- released puzzles ---------- */
let known = { at: 0, list: [] };
export const forget = () => { known = { at: 0, list: [] }; };
/** Every released puzzle, oldest first. Looks again early when asked about one it doesn't know. */
export async function released(env, id) {
  const age = Date.now() - known.at, missing = typeof id === "string" && ![...first(), ...known.list].some((p) => p.id === id);
  if (age > KEEP || (missing && age > 1000)) {
    const { results } = await env.DB.prepare("SELECT slug, released, body FROM puzzles WHERE released IS NOT NULL ORDER BY released, rowid").bind().all();
    known = { at: Date.now(), list: results.map(shown) };
  }
  return [...first(), ...known.list];
}
// What players get: everything the game needs and nothing about the answer.
function shown(row) {
  const { name, words, primary, secondary, board, mix } = JSON.parse(row.body);
  return { id: row.slug, name, released: dayOf(row.released), available: true, primary, secondary, size: SIZE, gaps: GAPS, words: words.slice().sort(), tiles: [...board.start.replaceAll(".", "")].sort().join(""), start: board.start, ...(mix && { mix: true }) };
}
/** The script the site loads before anything shows, so the page opens in the newest puzzle's colors. */
export async function script(env) {
  const list = (await released(env)).slice(first().length);
  return `globalThis.UW_LATEST=${JSON.stringify(list).replaceAll("<", "\\u003c")};`;
}

/* ---------- drafts ---------- */
const HEX = /^#[0-9a-f]{6}$/, WORD = /^[A-Z]{3,8}$/;
function tidy(p) {
  if (!p || typeof p !== "object" || !ID_RE.test(p.id) || typeof p.name !== "string" || p.name.length > MAX_NAME) return null;
  if (!Array.isArray(p.words) || p.words.length > 60 || new Set(p.words).size !== p.words.length || !p.words.every((w) => typeof w === "string" && WORD.test(w))) return null;
  if (!HEX.test(p.primary) || !HEX.test(p.secondary)) return null;
  const b = p.board;
  if (b !== null && !(b && typeof b.start === "string" && /^[A-Z.]{64}$/.test(b.start) && Array.isArray(b.solution) && b.solution.length <= 10000)) return null;
  // How many tiles some letters should have, chosen by hand: { O: 14 }. Only the Workshop uses it, to make the next board.
  const set = Object.entries(p.set ?? {});
  if (set.length > 26 || !set.every(([c, n]) => /^[A-Z]$/.test(c) && Number.isInteger(n) && n >= 0 && n <= 60)) return null;
  return { name: p.name, words: p.words, primary: p.primary, secondary: p.secondary, board: b && { start: b.start, solution: b.solution }, ...(set.length && { set: Object.fromEntries(set) }) };
}
// Words count in any direction, so a word inside another one, forward or backward, would be spelled for free.
const hidden = (words) => words.some((a) => words.some((b) => a !== b && (b.includes(a) || b.includes([...a].reverse().join("")))));
/** Why a draft can't be released, or "" if it can. */
export function blocker(p) {
  if (!p.name.trim()) return "Add a theme first.";
  if (p.words.join("").length < MIN_LETTERS) return `It needs at least ${MIN_LETTERS} letters.`;
  if (hidden(p.words)) return "One word is hidden inside another, so spelling one would spell both. Remove one of them.";
  if (p.primary === p.secondary) return "Pick two different colors.";
  const puzzle = p.board && { size: SIZE, words: p.words, start: p.board.start };
  if (!puzzle || [...puzzle.start].filter((c) => c === ".").length !== GAPS || spelled(puzzle, [...puzzle.start]).length || !solved(puzzle, p.board.solution)) return "The board isn't ready. Open the draft again and give it a moment.";
  return "";
}
const slugOf = (name) => name.normalize("NFKD").replace(/[\p{M}'’]/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "puzzle";

const forAdmin = (row) => ({ id: row.id, ...JSON.parse(row.body), updated: row.updated, released: row.released });
const coffee = (t) => ({ id: t.id, name: t.name, words: t.words, primary: t.primary, secondary: t.secondary, board: null, updated: 0, released: Date.parse(t.released + "T12:00:00Z") });

export async function workshop(req, body, env, now = Date.now()) {
  if (!(await signedIn(req, env, now))) return bad("Sign in again.", 401);
  if (req.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, updated, released, body FROM puzzles ORDER BY updated DESC").bind().all();
    return { status: 200, body: { puzzles: [...first().map(coffee), ...results.map(forAdmin)] } };
  }
  if (!body || typeof body !== "object") return bad("Bad request", 400);
  if (body.action === "save") {
    const p = tidy(body.puzzle);
    if (!p) return bad("Bad request", 400);
    const done = await env.DB.prepare(
      "INSERT INTO puzzles (id, updated, body) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET updated = ?2, body = ?3 WHERE released IS NULL RETURNING id"
    ).bind(body.puzzle.id, now, JSON.stringify(p)).first();
    return done ? { status: 200, body: { ok: true } } : bad("This unpuzzle is already released, so it can't be changed.", 409);
  }
  if (body.action === "delete") {
    await env.DB.prepare("DELETE FROM puzzles WHERE id = ?1 AND released IS NULL").bind(String(body.id)).run();
    return { status: 200, body: { ok: true } };
  }
  if (body.action === "release") {
    const row = await env.DB.prepare("SELECT id, updated, released, body FROM puzzles WHERE id = ?1").bind(String(body.id)).first();
    if (!row) return bad("That draft isn't here anymore.", 404);
    if (row.released) return bad("This unpuzzle is already released.", 409);
    const p = JSON.parse(row.body), why = blocker(p);
    if (why) return bad(why);
    const { results } = await env.DB.prepare("SELECT slug FROM puzzles WHERE slug IS NOT NULL").bind().all();
    const taken = new Set([...globalThis.UW_THEMES.map((t) => t.id), ...results.map((r) => r.slug)]), base = slugOf(p.name);
    let slug = base; for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    const out = { ...p, name: p.name.trim(), board: { start: p.board.start }, mix: true }; // the solution has done its job; mix: every game gets a fresh board (boards.js)
    const done = await env.DB.prepare("UPDATE puzzles SET slug = ?2, released = ?3, body = ?4 WHERE id = ?1 AND released IS NULL AND updated = ?5 RETURNING id")
      .bind(row.id, slug, now, JSON.stringify(out), row.updated).first();
    if (!done) return bad("The draft changed while it was being released. Try again.", 409);
    known.at = 0;
    return { status: 200, body: { puzzle: { id: row.id, ...out, updated: row.updated, released: now } } };
  }
  return bad("Bad request", 400);
}
