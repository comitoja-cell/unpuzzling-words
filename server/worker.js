/* Unpuzzling Words — shared leaderboard (Cloudflare Worker + D1 database)

   GET  /scores?puzzle=<id>[&player=<id>]
        -> 200 { top: [{ rank, name, ms, moves, at, you }], average }   the top 20, fastest first
   POST /finishes { puzzle, player, ms, moves: [[from, to], ...] }
        -> 200 { rank, best, name, top, average }                 every finished game goes on the leaderboard, as "No name" at first
   POST /scores { puzzle, player, name, ms, moves: [[from, to], ...] }
        -> the same                                                the finish again, now with the player's name
   rank: this player's best, overall. name: null until they give one.
   average = { count, ms, moves }: the mean of the leaderboard, which has each player's best finish.
        -> 4xx { error, field? }                                  error is safe to show to the player

   Trust model: the server replays every move from the puzzle's opening board (rules.js), so only
   a real solve gets in. The time is reported by the browser and can't be proven; impossible ones
   are refused. Each player id keeps one row: its best finish. Each network may post at most
   POSTS_PER_HOUR scores (and FINISHES_PER_HOUR finishes) an hour, so nobody can flood the board
   with made-up players.
   Visitor counts and the private stats page: stats.js. Drafts and releasing puzzles: workshop.js.
   Allowed websites are listed in ORIGINS; requests from elsewhere get no CORS headers.
   Schema: schema.sql. */

import "../themes.js"; // the same puzzles the game uses (sets globalThis.UW_THEMES)
import { TOP, checkSubmission, checkFinish } from "./rules.js";
import { addEvent, login, stats } from "./stats.js";
import { released, script, workshop } from "./workshop.js";

const ORIGINS = ["https://unpuzzlingwords.com", "https://www.unpuzzlingwords.com", "https://comitoja-cell.github.io"];
const POSTS_PER_HOUR = 30;
const FINISHES_PER_HOUR = 60;
const NO_NAME = "No name";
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
    "access-control-allow-headers": "content-type, authorization",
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

// Over the leaderboard itself: everyone's best finish, past the top 20 too, so it always matches the list.
async function average(env, puzzle) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n, AVG(ms) AS ms, AVG(moves) AS moves FROM scores WHERE puzzle = ?1").bind(puzzle).first();
  return r && r.n ? { count: r.n, ms: Math.round(r.ms), moves: Math.round(r.moves) } : { count: 0 };
}
const recordFinish = (env, e, now) => env.DB.prepare(
  "INSERT OR IGNORE INTO finishes (puzzle, player, ms, moves, at) VALUES (?1, ?2, ?3, ?4, ?5)"
).bind(e.puzzle, e.player, e.ms, e.moves, now).run();

// Counts this network's posts of one kind in the current hour. The address is stored only as a one-way hash.
async function overLimit(env, req, kind, limit) {
  const ip = req.headers.get("cf-connecting-ip") || "unknown", hour = Math.floor(Date.now() / 36e5);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(kind === "score" ? `uw:${ip}:${hour}` : `uw:${kind}:${ip}:${hour}`));
  const key = [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
  const row = await env.DB.prepare(
    "INSERT INTO throttle (key, hour, count) VALUES (?1, ?2, 1) ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count"
  ).bind(key, hour).first();
  if (row.count === 1) await env.DB.prepare("DELETE FROM throttle WHERE hour < ?1").bind(hour - 1).run(); // tidy old hours
  return row.count > limit;
}

// The request body as JSON, or a Response to send back when it's too large or not JSON.
async function readBody(req, origin) {
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_BODY) return reply(origin, { error: "Too large" }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY) return reply(origin, { error: "Too large" }, 413);
  try { return { body: JSON.parse(text) }; } catch { return reply(origin, { error: "Bad request" }, 400); }
}

// Puts a verified finish on the leaderboard and says where it stands. With no name, a new player is "No name"
// and one who gave a name before keeps it. Each player's best finish stays (fastest, then fewest moves).
async function place(env, e, name) {
  const { puzzle, player, ms, moves } = e, now = Date.now();
  await recordFinish(env, e, now); // everyone's first finish, for the stats page
  await env.DB.prepare(
    `INSERT INTO scores (puzzle, player, name, ms, moves, at) VALUES (?1, ?2, COALESCE(?3, '${NO_NAME}'), ?4, ?5, ?6)
     ON CONFLICT (puzzle, player) DO UPDATE SET
       name  = COALESCE(?3, name),
       at    = CASE WHEN (?4, ?5) < (ms, moves) THEN ?6 ELSE at END,
       moves = CASE WHEN (?4, ?5) < (ms, moves) THEN ?5 ELSE moves END,
       ms    = MIN(ms, ?4)`
  ).bind(puzzle, player, name, ms, moves, now).run();
  const best = await env.DB.prepare("SELECT name, ms, moves, at FROM scores WHERE puzzle = ?1 AND player = ?2").bind(puzzle, player).first();
  const { ahead } = await env.DB.prepare(
    "SELECT COUNT(*) AS ahead FROM scores WHERE puzzle = ?1 AND (ms, moves, at) < (?2, ?3, ?4)"
  ).bind(puzzle, best.ms, best.moves, best.at).first();
  const [list, avg] = await Promise.all([top(env, puzzle, player), average(env, puzzle)]);
  return { rank: ahead + 1, best: best.ms === ms && best.moves === moves, name: best.name === NO_NAME ? null : best.name, top: list, average: avg };
}

async function addFinish(req, env, origin) {
  const read = await readBody(req, origin);
  if (read instanceof Response) return read;
  const check = checkFinish(read.body, await released(env, read.body?.puzzle));
  if (!check.ok) return reply(origin, { error: check.error }, check.status);
  if (await overLimit(env, req, "finish", FINISHES_PER_HOUR)) return reply(origin, { error: "Too many games from this connection. Try again in an hour." }, 429);
  return reply(origin, await place(env, check.entry, null)); // on the leaderboard as "No name" until they add one
}

async function addScore(req, env, origin) {
  const read = await readBody(req, origin);
  if (read instanceof Response) return read;
  const body = read.body;

  const check = checkSubmission(body, await released(env, body?.puzzle));
  if (!check.ok) return reply(origin, { error: check.error, ...(check.field && { field: check.field }) }, check.status);
  if (await overLimit(env, req, "score", POSTS_PER_HOUR)) return reply(origin, { error: "Too many scores from this connection. Try again in an hour." }, 429);

  return reply(origin, await place(env, check.entry, check.entry.name));
}

export default {
  // Finish what was asked even if the visitor leaves first: closing the page would otherwise cancel the write.
  fetch(req, env, ctx) {
    const done = handle(req, env);
    ctx?.waitUntil(done);
    return done;
  }
};

async function handle(req, env) {
  const origin = req.headers.get("origin") || "", url = new URL(req.url);
  if (req.method === "OPTIONS") return reply(origin, null, 204);
  if (url.pathname === "/finishes") {
    if (req.method !== "POST") return reply(origin, { error: "Not allowed" }, 405);
    try { return await addFinish(req, env, origin); }
    catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname === "/puzzles.js" && req.method === "GET") {
    // Loaded by every page before it shows, so it always answers: on any trouble the page uses its saved copy.
    let js = "", ok = true;
    try { js = await script(env); } catch (e) { console.error(e); ok = false; }
    return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": ok ? "public, max-age=30" : "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "cross-origin" } });
  }
  if (url.pathname === "/workshop") {
    if (!["GET", "POST"].includes(req.method)) return reply(origin, { error: "Not allowed" }, 405);
    try {
      const read = req.method === "POST" ? await readBody(req, origin) : {};
      if (read instanceof Response) return read;
      const r = await workshop(req, read.body, env);
      return reply(origin, r.body, r.status);
    } catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (["/events", "/stats", "/stats/login"].includes(url.pathname)) {
    if (req.method !== (url.pathname === "/stats" ? "GET" : "POST")) return reply(origin, { error: "Not allowed" }, 405);
    try {
      let r;
      if (url.pathname === "/stats") r = await stats(url, req, env, await released(env));
      else {
        const read = await readBody(req, origin);
        if (read instanceof Response) return read;
        r = url.pathname === "/events" ? await addEvent(read.body, req, env, await released(env, read.body?.puzzle)) : await login(read.body, req, env, overLimit);
      }
      return reply(origin, r.body, r.status);
    } catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname !== "/scores") return reply(origin, { error: "Not found" }, 404);
  try {
    if (req.method === "GET") {
      const id = url.searchParams.get("puzzle"), p = (await released(env, id)).find((t) => t.id === id);
      if (!p) return reply(origin, { error: "Unknown puzzle" }, 404);
      const [list, avg] = await Promise.all([top(env, p.id, url.searchParams.get("player")), average(env, p.id)]);
      return reply(origin, { top: list, average: avg });
    }
    if (req.method === "POST") return await addScore(req, env, origin);
    return reply(origin, { error: "Not allowed" }, 405);
  } catch (e) {
    console.error(e);
    return reply(origin, { error: "Something went wrong. Try again." }, 500);
  }
}
