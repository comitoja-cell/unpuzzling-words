/* Unpuzzling Words — shared leaderboard (Cloudflare Worker + D1 database)

   GET  /scores?puzzle=<id>[&player=<id>][&skip=100]
        -> 200 { top: [{ rank, name, ms, moves, at }], count, average, me }   every finish, fastest first, 100 at a time
   POST /finishes { puzzle, player, ms, start, moves: [[from, to], ...] }
        -> 200 the same, with { rank, name } for this finish                  every finished game goes on the leaderboard
   POST /scores   the same plus { name }                                      a finish and a name together
   POST /name { player, name }  -> 200 { name }                               renames all of this player's finishes
        -> 4xx { error, field? }                                              error is safe to show to the player
   average = { count, ms, moves }: over every finish. me = { name, listed } if this player is on the board; name is null until they add one, listed is what the board shows ("No name 3").

   Trust model: the server replays every move from the board the game began with (rules.js, boards.js), so only
   a real solve gets in. The time is reported by the browser and can't be proven; impossible ones
   are refused. Every finish keeps its own row (leaderboard.js). Each network may post at most
   POSTS_PER_HOUR scores (and FINISHES_PER_HOUR finishes) an hour, so nobody can flood the board
   with made-up players.
   Visitor counts and the private stats page: stats.js. Drafts and releasing puzzles: workshop.js.
   The picture in link previews, GET /og.png: preview.js. Signing up for emails about new unpuzzles: emails.js; sending them: mail.js.
   Allowed websites are listed in ORIGINS; requests from elsewhere get no CORS headers.
   The http:// ones are there because some apps (Instagram) open links without the s.
   Schema: schema.sql. */

import "../themes.js"; // the same puzzles the game uses (sets globalThis.UW_THEMES)
import { ID_RE, checkSubmission, checkFinish, checkName } from "./rules.js";
import { board, finish, rename } from "./leaderboard.js";
import { emails } from "./emails.js";
import { clicked, mail, welcome } from "./mail.js";
import { addEvent, login, signedIn, stats } from "./stats.js";
import { preview } from "./preview.js";
import { released, script, workshop } from "./workshop.js";

const ORIGINS = ["https://unpuzzlingwords.com", "https://www.unpuzzlingwords.com", "http://unpuzzlingwords.com", "http://www.unpuzzlingwords.com", "https://comitoja-cell.github.io"];
const POSTS_PER_HOUR = 30;
const FINISHES_PER_HOUR = 60;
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

async function addFinish(req, env, origin) {
  const read = await readBody(req, origin);
  if (read instanceof Response) return read;
  const check = checkFinish(read.body, await released(env, read.body?.puzzle));
  if (!check.ok) return reply(origin, { error: check.error }, check.status);
  if (await overLimit(env, req, "finish", FINISHES_PER_HOUR)) return reply(origin, { error: "Too many games from this connection. Try again in an hour." }, 429);
  return reply(origin, await finish(env, check.entry));
}

async function addScore(req, env, origin) {
  const read = await readBody(req, origin);
  if (read instanceof Response) return read;
  const body = read.body;

  const check = checkSubmission(body, await released(env, body?.puzzle));
  if (!check.ok) return reply(origin, { error: check.error, ...(check.field && { field: check.field }) }, check.status);
  if (await overLimit(env, req, "score", POSTS_PER_HOUR)) return reply(origin, { error: "Too many scores from this connection. Try again in an hour." }, 429);

  return reply(origin, await finish(env, check.entry, check.entry.name));
}

async function setName(req, env, origin) {
  const read = await readBody(req, origin);
  if (read instanceof Response) return read;
  if (!read.body || typeof read.body.player !== "string" || !ID_RE.test(read.body.player)) return reply(origin, { error: "Bad request" }, 400);
  const check = checkName(read.body.name);
  if (!check.ok) return reply(origin, { error: check.error, field: check.field }, check.status);
  if (await overLimit(env, req, "name", POSTS_PER_HOUR)) return reply(origin, { error: "Too many changes from this connection. Try again in an hour." }, 429);
  await rename(env, read.body.player, check.name);
  return reply(origin, { name: check.name });
}

export default {
  // Finish what was asked even if the visitor leaves first: closing the page would otherwise cancel the write.
  fetch(req, env, ctx) {
    const done = handle(req, env, ctx);
    ctx?.waitUntil(done);
    return done;
  }
};

async function handle(req, env, ctx) {
  const origin = req.headers.get("origin") || "", url = new URL(req.url);
  if (req.method === "OPTIONS") return reply(origin, null, 204);
  if (url.pathname === "/finishes") {
    if (req.method !== "POST") return reply(origin, { error: "Not allowed" }, 405);
    try { return await addFinish(req, env, origin); }
    catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname === "/name") {
    if (req.method !== "POST") return reply(origin, { error: "Not allowed" }, 405);
    try { return await setName(req, env, origin); }
    catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname === "/puzzles.js" && req.method === "GET") {
    // Loaded by every page before it shows, so it always answers: on any trouble the page uses its saved copy.
    let js = "", ok = true;
    try { js = await script(env); } catch (e) { console.error(e); ok = false; }
    return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": ok ? "public, max-age=30" : "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "cross-origin" } });
  }
  if (url.pathname === "/og.png" && ["GET", "HEAD"].includes(req.method)) return preview(req.method, async () => (await released(env)).at(-1)); // the picture in link previews
  if (["/subscribe", "/unsubscribe", "/subscribers"].includes(url.pathname)) {
    try {
      return await emails({ req, url, env, reply: (body, status) => reply(origin, body, status), read: () => readBody(req, origin), overLimit: (kind, limit) => overLimit(env, req, kind, limit), signedIn: () => signedIn(req, env), puzzles: () => released(env),
        welcome: async (email, token) => { const sending = welcome(email, token, env, (await released(env)).at(-1), url.origin); if (ctx) ctx.waitUntil(sending); else await sending; } });
    } catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname === "/click" && req.method === "POST") {
    try {
      if (await overLimit(env, req, "click", 120)) return reply(origin, null, 204);
      const read = await readBody(req, origin);
      if (read instanceof Response) return read;
      await clicked(read.body?.code, env);
      return reply(origin, null, 204);
    } catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
  }
  if (url.pathname === "/mail") {
    if (!["GET", "POST"].includes(req.method)) return reply(origin, { error: "Not allowed" }, 405);
    try {
      if (!(await signedIn(req, env))) return reply(origin, { error: "Sign in again." }, 401);
      const read = req.method === "POST" ? await readBody(req, origin) : {};
      if (read instanceof Response) return read;
      const r = await mail({ req, body: read.body, env, origin: url.origin });
      return reply(origin, r.body, r.status);
    } catch (e) { console.error(e); return reply(origin, { error: "Something went wrong. Try again." }, 500); }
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
      const skip = Math.min(1e6, Math.max(0, Math.trunc(Number(url.searchParams.get("skip"))) || 0));
      return reply(origin, await board(env, p.id, url.searchParams.get("player"), skip));
    }
    if (req.method === "POST") return await addScore(req, env, origin);
    return reply(origin, { error: "Not allowed" }, 405);
  } catch (e) {
    console.error(e);
    return reply(origin, { error: "Something went wrong. Try again." }, 500);
  }
}
