/* Unpuzzling Words — shared leaderboard (Cloudflare Worker + D1)
   GET  /scores?puzzle=coffee[&player=id]  -> { top: [{ rank, name, ms, moves, at, you }] }
   POST /scores { puzzle, player, name, ms, moves: [[from, to], ...] }
        -> { rank, best, ...top }
   The server replays every move from the puzzle's opening board, so only a real solve gets in.
   It can't prove the time, which the browser reports; it only rejects impossible ones. */

import "../themes.js"; // same words and opening boards as the game
import { BLOCK, ALLOW } from "./names.js";

const TOP = 20, MAX_MOVES = 20000, MIN_MS_PER_MOVE = 30;
const ORIGINS = ["https://unpuzzlingwords.com", "https://www.unpuzzlingwords.com", "https://comitoja-cell.github.io"];

const rot13 = (s) => s.replace(/[a-z]/g, (c) => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
const blocked = rot13(BLOCK).split(" ").map((t) => new RegExp(t.replace(/\^|\$/g, "\\b")));
const fine = rot13(ALLOW).split("|");
const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s", "!": "i", "(": "c" };
function rude(name) {
  let s = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  for (const w of fine) s = s.replaceAll(w, " ");
  s = s.replace(/[013457@$!(]/g, (c) => LEET[c]);
  const forms = [s, s.replace(/(.)\1+/g, "$1"), s.replace(/(.)\1+/g, "$1$1")];
  if (/^(\S[\s._-]+)+\S$/.test(s)) forms.push(s.replace(/[\s._-]/g, "")); // s p a c e d   o u t
  return blocked.some((re) => forms.some((f) => re.test(f)));
}

const allowed = (origin) => ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
const reply = (origin, body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json", "cache-control": "no-store", vary: "Origin",
    ...(allowed(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type" } : {})
  }
});

function solved(puzzle, moves) {
  const n = puzzle.size, cells = puzzle.start.split("");
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 2) return false;
    const [a, b] = m;
    if (![a, b].every((x) => Number.isInteger(x) && x >= 0 && x < n * n)) return false;
    const step = Math.abs(Math.floor(a / n) - Math.floor(b / n)) + Math.abs((a % n) - (b % n));
    if (step !== 1 || cells[a] === "." || cells[b] !== ".") return false;
    cells[b] = cells[a]; cells[a] = ".";
  }
  const lines = [];
  for (let i = 0; i < n; i++) {
    const row = cells.slice(i * n, i * n + n), col = cells.filter((_, k) => k % n === i);
    for (const l of [row, col]) lines.push(l.join(""), l.slice().reverse().join(""));
  }
  return puzzle.words.every((w) => lines.some((l) => l.includes(w)));
}

async function top(env, puzzle, player) {
  const { results } = await env.DB.prepare(
    "SELECT player, name, ms, moves, at FROM scores WHERE puzzle = ? ORDER BY ms, moves, at LIMIT ?"
  ).bind(puzzle, TOP).all();
  return results.map((r, i) => ({ rank: i + 1, name: r.name, ms: r.ms, moves: r.moves, at: r.at, you: !!player && r.player === player }));
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("origin") || "", url = new URL(req.url);
    if (req.method === "OPTIONS") return reply(origin, {});
    if (url.pathname !== "/scores") return reply(origin, { error: "Not found" }, 404);
    const find = (id) => globalThis.UW_THEMES.find((t) => t.id === id && t.available);
    try {
      if (req.method === "GET") {
        const p = find(url.searchParams.get("puzzle"));
        if (!p) return reply(origin, { error: "Unknown puzzle" }, 404);
        return reply(origin, { top: await top(env, p.id, url.searchParams.get("player")) });
      }
      if (req.method !== "POST") return reply(origin, { error: "Not allowed" }, 405);

      const text = await req.text();
      if (text.length > 400000) return reply(origin, { error: "Too large" }, 413);
      let b; try { b = JSON.parse(text); } catch (e) { return reply(origin, { error: "Bad request" }, 400); }
      const p = b && find(b.puzzle);
      if (!p) return reply(origin, { error: "Unknown puzzle" }, 404);
      const name = String(b.name || "").normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();
      if (!name || [...name].length > 20) return reply(origin, { error: "Enter a name of 1 to 20 characters.", field: "name" }, 422);
      if (rude(name)) return reply(origin, { error: "Pick a different name.", field: "name" }, 422);
      if (!/^[0-9a-f-]{36}$/.test(b.player || "")) return reply(origin, { error: "Bad request" }, 400);
      if (!Array.isArray(b.moves) || !b.moves.length || b.moves.length > MAX_MOVES || !Number.isInteger(b.ms) ||
          b.ms < b.moves.length * MIN_MS_PER_MOVE || b.ms > 864e5 * 30 || !solved(p, b.moves)) {
        return reply(origin, { error: "This game couldn't be verified." }, 422);
      }
      const count = b.moves.length;
      // Keep each player's best finish; a slower replay only updates the name.
      await env.DB.prepare("INSERT INTO scores (puzzle, player, name, ms, moves, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (puzzle, player) DO UPDATE SET name = ?3, at = CASE WHEN (?4, ?5) < (ms, moves) THEN ?6 ELSE at END, moves = CASE WHEN (?4, ?5) < (ms, moves) THEN ?5 ELSE moves END, ms = MIN(ms, ?4)").bind(p.id, b.player, name, b.ms, count, Date.now()).run();
      const best = await env.DB.prepare("SELECT ms, moves, at FROM scores WHERE puzzle = ? AND player = ?").bind(p.id, b.player).first();
      const { ahead } = await env.DB.prepare("SELECT COUNT(*) AS ahead FROM scores WHERE puzzle = ?1 AND (ms, moves, at) < (?2, ?3, ?4)")
        .bind(p.id, best.ms, best.moves, best.at).first();
      return reply(origin, { rank: ahead + 1, best: best.ms === b.ms && best.moves === count, top: await top(env, p.id, b.player) });
    } catch (e) {
      console.error(e);
      return reply(origin, { error: "Something went wrong. Try again." }, 500);
    }
  }
};
