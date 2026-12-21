/* Unpuzzling Words — shared leaderboard (Cloudflare Worker + D1 database)

   GET  /scores?puzzle=<id>[&player=<id>]
        -> 200 { top: [{ rank, name, ms, moves, at, you }] }      the top 20, fastest first
   POST /scores { puzzle, player, name, ms, moves: [[from, to], ...] }
        -> 200 { rank, best, top }                                rank: this player's best, overall
        -> 4xx { error, field? }                                  error is safe to show to the player

   Trust model: the server replays every move from the puzzle's opening board (rules.js), so only
   a real solve gets in. The time is reported by the browser and can't be proven; impossible ones
   are refused. Each player id keeps one row: its best finish. Each network may post at most
   POSTS_PER_HOUR scores an hour, so nobody can flood the board with made-up players.
   Allowed websites are listed in ORIGINS; requests from elsewhere get no CORS headers.
   Schema: schema.sql. */

import "../themes.js"; // the same puzzles the game uses (sets globalThis.UW_THEMES)
import { TOP, checkSubmission } from "./rules.js";

const ORIGINS = ["https://unpuzzlingwords.com", "https://www.unpuzzlingwords.com", "https://comitoja-cell.github.io"];
const POSTS_PER_HOUR = 30;
const MAX_BODY = 400_000; // bytes; a 20,000-move game is about half that

const allowed = (origin) => ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
function reply(origin, body, status = 200) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    vary: "Origin"
  };
  if (allowed(origin)) Object.assign(headers, {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400"
  });
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

async function top(env, puzzle, player) {
  const { results } = await env.DB.prepare(
    "SELECT player, name, ms, moves, at FROM scores WHERE puzzle = ?1 ORDER BY ms, moves, at LIMIT ?2"
  ).bind(puzzle, TOP).all();
  return results.map((r, i) => ({ rank: i + 1, name: r.name, ms: r.ms, moves: r.moves, at: r.at, you: !!player && r.player === player }));
}

// Counts this network's posts in the current hour. The address is stored only as a one-way hash.
async function overLimit(env, req) {
  const ip = req.headers.get("cf-connecting-ip") || "unknown", hour = Math.floor(Date.now() / 36e5);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`uw:${ip}:${hour}`));
  const key = [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
  const row = await env.DB.prepare(
    "INSERT INTO throttle (key, hour, count) VALUES (?1, ?2, 1) ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count"
  ).bind(key, hour).first();
  if (row.count === 1) await env.DB.prepare("DELETE FROM throttle WHERE hour < ?1").bind(hour - 1).run(); // tidy old hours
  return row.count > POSTS_PER_HOUR;
}

async function addScore(req, env, origin) {
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_BODY) return reply(origin, { error: "Too large" }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY) return reply(origin, { error: "Too large" }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return reply(origin, { error: "Bad request" }, 400); }

  const check = checkSubmission(body, globalThis.UW_THEMES);
  if (!check.ok) return reply(origin, { error: check.error, ...(check.field && { field: check.field }) }, check.status);
  if (await overLimit(env, req)) return reply(origin, { error: "Too many scores from this connection. Try again in an hour." }, 429);

  const { puzzle, player, name, ms, moves } = check.entry, now = Date.now();
  // Keep each player's best finish (fastest, then fewest moves). A slower finish only updates the name.
  await env.DB.prepare(
    `INSERT INTO scores (puzzle, player, name, ms, moves, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (puzzle, player) DO UPDATE SET
       name  = ?3,
       at    = CASE WHEN (?4, ?5) < (ms, moves) THEN ?6 ELSE at END,
       moves = CASE WHEN (?4, ?5) < (ms, moves) THEN ?5 ELSE moves END,
       ms    = MIN(ms, ?4)`
  ).bind(puzzle, player, name, ms, moves, now).run();
  const best = await env.DB.prepare("SELECT ms, moves, at FROM scores WHERE puzzle = ?1 AND player = ?2").bind(puzzle, player).first();
  const { ahead } = await env.DB.prepare(
    "SELECT COUNT(*) AS ahead FROM scores WHERE puzzle = ?1 AND (ms, moves, at) < (?2, ?3, ?4)"
  ).bind(puzzle, best.ms, best.moves, best.at).first();
  return reply(origin, { rank: ahead + 1, best: best.ms === ms && best.moves === moves, top: await top(env, puzzle, player) });
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("origin") || "", url = new URL(req.url);
    if (req.method === "OPTIONS") return reply(origin, null, 204);
    if (url.pathname !== "/scores") return reply(origin, { error: "Not found" }, 404);
    try {
      if (req.method === "GET") {
        const p = globalThis.UW_THEMES.find((t) => t.id === url.searchParams.get("puzzle") && t.available);
        if (!p) return reply(origin, { error: "Unknown puzzle" }, 404);
        return reply(origin, { top: await top(env, p.id, url.searchParams.get("player")) });
      }
      if (req.method === "POST") return await addScore(req, env, origin);
      return reply(origin, { error: "Not allowed" }, 405);
    } catch (e) {
      console.error(e);
      return reply(origin, { error: "Something went wrong. Try again." }, 500);
    }
  }
};
