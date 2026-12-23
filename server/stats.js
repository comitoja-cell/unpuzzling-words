/* Unpuzzling Words — visitor counts for the private stats page (admin/index.html).

   POST /events { kind, player, device, puzzle?, source?, words?, moves?, ms? } -> 204   sent by the game (track() in game.js)
   POST /stats/login { password }  -> 200 { token }                   good for TOKEN_DAYS
   GET  /stats?days=7|30|90|0[&device=phone|tablet|desktop]           needs Authorization: Bearer <token>; 0 = all time
        &view=players[&skip=100]                                   every game, PAGE at a time

   "People" are distinct random browser ids: one person on a phone and a laptop counts as two.
   The password is the Worker secret STATS_PASSWORD. Until it's set, nobody can sign in. */

import { DEVICES, checkEvent } from "./rules.js";

const ZONE = "America/New_York", DAY = 864e5, TOKEN_DAYS = 30, RANGES = [7, 30, 90, 0];
const COUNTED = ["visit", "start", "finish", "share"]; // the four headline numbers
const LOGINS_PER_HOUR = 10, RECENT = 50, TOP = 5, PAGE = 100; // rows on the overview; rows at a time in the full list
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

export const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
export const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

// Written to be cheap: the free plan allows 100,000 row writes a day for everything, leaderboard included.
// One event is two (the row and its index). The per-network limit (wrangler.toml) uses no database at all.
// Roughly where a request came from, as Cloudflare reads it from the network: "Jersey City, NJ" or "Paris, France".
// Only this text is saved, never the address.
function placeOf({ city, region, regionCode, country } = {}) {
  let last = country === "US" ? (city ? regionCode : region) : country;
  try { if (country && country !== "US") last = new Intl.DisplayNames(["en"], { type: "region" }).of(country); } catch (e) { /* keep the code */ }
  return [city, last].filter((x) => typeof x === "string" && x && x !== "XX" && x !== "T1").join(", ").slice(0, 80);
}
export async function addEvent(body, req, env, puzzles, now = Date.now()) {
  const check = checkEvent(body, puzzles);
  if (!check.ok) return { status: 400, body: { error: "Bad request" } };
  if (BOTS.test(req.headers.get("user-agent") || "")) return { status: 204 };
  if (env.EVENT_LIMIT && !(await env.EVENT_LIMIT.limit({ key: req.headers.get("cf-connecting-ip") || "unknown" })).success) return { status: 429, body: { error: "Too many" } };
  const e = check.entry;
  const save = env.DB.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words, moves, ms, place) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
    .bind(now, dayOf(now), e.kind, e.player, e.device, e.puzzle, e.source, e.words, e.moves, e.ms, placeOf(req.cf));
  // Anyone who plays gets a "No name" number the first time.
  await env.DB.batch(e.kind === "visit" ? [save] : [env.DB.prepare("INSERT OR IGNORE INTO players (player) VALUES (?1)").bind(e.player), save]);
  return { status: 204 };
}

/* ---------- sign in: a token is "<expiry>.<signature>", signed with the password itself ---------- */
const enc = new TextEncoder(), HMAC = { name: "HMAC", hash: "SHA-256" };
const key = (secret, use) => crypto.subtle.importKey("raw", enc.encode(secret), HMAC, false, [use]);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => new Uint8Array((s.match(/../g) || []).map((b) => parseInt(b, 16)));
const sign = async (secret, text) => crypto.subtle.sign(HMAC, await key(secret, "sign"), enc.encode(text));

export async function login(body, req, env, overLimit, now = Date.now()) {
  if (!env.STATS_PASSWORD) return { status: 503, body: { error: "The stats password isn't set up yet." } };
  if (await overLimit(env, req, "login", LOGINS_PER_HOUR)) return { status: 429, body: { error: "Too many tries. Wait an hour and try again." } };
  const given = body && typeof body.password === "string" ? body.password.slice(0, 200) : "";
  // Compares signatures, not text, so the time taken says nothing about the password.
  const good = given && await crypto.subtle.verify(HMAC, await key(given, "verify"), await sign(env.STATS_PASSWORD, "login"), enc.encode("login"));
  if (!good) return { status: 401, body: { error: "That password isn't right." } };
  const until = String(now + TOKEN_DAYS * DAY);
  return { status: 200, body: { token: `${until}.${hex(await sign(env.STATS_PASSWORD, until))}` } };
}
export async function signedIn(req, env, now = Date.now()) {
  const m = /^Bearer (\d{13})\.([0-9a-f]{64})$/.exec(req.headers.get("authorization") || "");
  if (!env.STATS_PASSWORD || !m || Number(m[1]) < now) return false;
  return crypto.subtle.verify(HMAC, await key(env.STATS_PASSWORD, "verify"), unhex(m[2]), enc.encode(m[1]));
}

/* ---------- the numbers ---------- */
// A person's game on a puzzle runs from one 'start' to the next, so starting over is a new game.
const PLAYED = `played AS (SELECT *, SUM(kind = 'start') OVER (PARTITION BY player, puzzle ORDER BY at, rowid) AS game
     FROM events WHERE kind IN ('start', 'progress', 'finish'))`;
// Everything that happened, plus a start for any game whose own start never reached us, so a play means the same thing everywhere.
const SEEN = `WITH ${PLAYED}, seen AS (SELECT kind, player, device, puzzle, day, at, ms FROM events
     UNION ALL SELECT 'start', player, MAX(device), puzzle, MIN(day), MIN(at), 0 FROM played WHERE game = 0 GROUP BY player, puzzle)`;
// One row per game, latest first, with the latest place it was played from (the time in front only picks the latest). A person's game on a puzzle runs from one 'start' to the next, however many days or
// sittings it takes, and its row always covers the whole game. People go by the name they'd have on the leaderboard; their browser ids stay here.
const playersFrom = (env, from, device, skip, count) => env.DB.prepare(
  `WITH ${PLAYED}
   SELECT ids.number, COALESCE((SELECT name FROM wins WHERE player = e.player ORDER BY id DESC LIMIT 1), 'No name ' || ids.number, 'No name') AS name, e.puzzle, MAX(e.device) AS device, MAX(CASE WHEN e.place <> '' THEN printf('%015d', e.at) || e.place END) AS place, SUM(e.moves) AS moves, SUM(e.ms) AS ms,
     MAX(e.words) AS words, SUM(e.kind = 'finish') AS finished, MAX(e.at) AS last, COUNT(*) OVER () AS entries
   FROM played e LEFT JOIN players ids ON ids.player = e.player
   GROUP BY e.player, e.puzzle, e.game HAVING MAX(e.day) >= ?1 AND (?2 = '' OR MAX(e.device) = ?2)
   ORDER BY last DESC, ids.number, e.game DESC LIMIT ?3 OFFSET ?4`
).bind(from, device, count, skip);
const named = (rows, puzzles) => ({
  entries: rows.length ? rows[0].entries : 0, // how many there are in all
  players: rows.map(({ puzzle, entries, place, ...r }) => { const t = puzzles.find((x) => x.id === puzzle); return { ...r, place: place ? place.slice(15) : "", puzzle: t ? t.name : puzzle, of: t ? t.words.length : r.words }; })
});

export async function stats(url, req, env, out, now = Date.now()) {
  if (!(await signedIn(req, env, now))) return { status: 401, body: { error: "Sign in again." } };
  const days = Number(url.searchParams.get("days") ?? 7), device = url.searchParams.get("device") || "";
  if (!RANGES.includes(days) || (device && !DEVICES.includes(device))) return { status: 400, body: { error: "Bad request" } };
  const today = dayOf(now), from = days ? addDays(today, 1 - days) : "0000-00-00";
  if (url.searchParams.get("view") === "players") {
    const skip = Number(url.searchParams.get("skip") || 0);
    if (!Number.isInteger(skip) || skip < 0) return { status: 400, body: { error: "Bad request" } };
    return { status: 200, body: { now, ...named((await playersFrom(env, from, device, skip, PAGE).all()).results, out) } };
  }
  const count = "COUNT(*) AS total, COUNT(DISTINCT player) AS people";
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const only = "(?2 = '' OR device = ?2)";
  // The same games, added up for each puzzle, device, place or player ("people" then means different puzzles). A game whose moves haven't come in yet stays out of the averages.
  const sumOf = (by, each = "player") => `WITH ${PLAYED}
       SELECT ${by} AS id, COUNT(*) AS total, COUNT(DISTINCT ${each}) AS people, SUM(done) AS doneTotal, COUNT(DISTINCT CASE WHEN done THEN ${each} END) AS donePeople,
         AVG(CASE WHEN moves > 0 THEN moves END) AS moves, AVG(CASE WHEN moves > 0 THEN ms END) AS ms, AVG(CASE WHEN done AND moves > 0 THEN ms END) AS doneMs
       FROM (SELECT puzzle, player, MAX(device) AS device, COALESCE(SUBSTR(MAX(CASE WHEN place <> '' THEN printf('%015d', at) || place END), 16), '') AS place,
           SUM(moves) AS moves, SUM(ms) AS ms, SUM(kind = 'finish') > 0 AS done
         FROM played GROUP BY player, puzzle, game HAVING MAX(day) >= ?1 AND (?2 = '' OR MAX(device) = ?2)) GROUP BY id`;
  const [totals, before, daily, devices, puzzles, sources, returning, first, stops, plays, devicePlays, placePlays, overall, top, players] = (await env.DB.batch([
    q(`${SEEN} SELECT kind, ${count} FROM seen WHERE day >= ?1 AND ${only} GROUP BY kind`, from, device),
    // The same stretch one range earlier, up to the same time of day, so a morning isn't compared with a full day.
    q(`${SEEN} SELECT kind, ${count} FROM seen WHERE day >= ?1 AND ${only} AND at < ?3 GROUP BY kind`, days ? addDays(from, -days) : "9999", device, now - days * DAY),
    q(`${SEEN} SELECT day, kind, ${count}, SUM(ms) AS ms FROM seen WHERE day >= ?1 AND ${only} GROUP BY day, kind`, from, device),
    q(`${SEEN} SELECT device, kind, ${count} FROM seen WHERE day >= ?1 GROUP BY device, kind`, from),
    q(`${SEEN} SELECT puzzle, kind, ${count} FROM seen WHERE day >= ?1 AND ${only} AND kind <> 'visit' GROUP BY puzzle, kind`, from, device),
    q(`SELECT source, ${count} FROM events WHERE day >= ?1 AND ${only} AND kind = 'visit' GROUP BY source ORDER BY people DESC, total DESC LIMIT 8`, from, device),
    q(`SELECT COUNT(*) AS people, (SELECT SUM(ms) FROM events WHERE day >= ?1 AND ${only}) AS ms, (SELECT COUNT(DISTINCT player) FROM events WHERE day >= ?1 AND ${only} AND ms > 0) AS players
       FROM (SELECT player FROM events WHERE kind = 'visit' AND ${only} GROUP BY player HAVING MAX(day) >= ?1 AND COUNT(DISTINCT day) > 1)`, from, device),
    q("SELECT MIN(day) AS day FROM events"),
    // Every game, at its furthest: finished (-1), or the most words spelled at once.
    q(`WITH ${PLAYED}
       SELECT puzzle, words, COUNT(*) AS plays FROM (SELECT puzzle, CASE WHEN SUM(kind = 'finish') > 0 THEN -1 ELSE MAX(words) END AS words
         FROM played GROUP BY player, puzzle, game HAVING MAX(day) >= ?1 AND (?2 = '' OR MAX(device) = ?2)) GROUP BY puzzle, words`, from, device),
    q(sumOf("puzzle"), from, device), q(sumOf("device"), from, ""), q(sumOf("place"), from, device), q(sumOf("'all'"), from, device),
    q(`SELECT s.*, ids.number, COALESCE((SELECT name FROM wins WHERE player = s.id ORDER BY id DESC LIMIT 1), 'No name ' || ids.number, 'No name') AS name, (SELECT COUNT(*) FROM events WHERE player = s.id AND kind = 'share' AND day >= ?1 AND ${only}) AS shares,
         (SELECT COUNT(DISTINCT puzzle) FROM events WHERE player = s.id AND kind = 'share' AND day >= ?1 AND ${only}) AS shared
       FROM (${sumOf("player", "puzzle")}) s LEFT JOIN players ids ON ids.player = s.id
       ORDER BY s.total DESC, s.doneTotal DESC, s.moves DESC, ids.number LIMIT ${TOP}`, from, device),
    playersFrom(env, from, device, 0, RECENT)
  ])).map((r) => r.results);
  // How many games got to 0 words, 1 word and so on; the last one is finished games. No id means every puzzle together.
  const reached = (id, all) => {
    const list = Array(all + 1).fill(0);
    stops.forEach((r) => { if (!id || r.puzzle === id) list[r.words < 0 ? all : Math.min(r.words, all - 1)] += r.plays; });
    return list;
  };
  const pick = (rows) => Object.fromEntries(COUNTED.map((k) => {
    const r = rows.find((x) => x.kind === k); return [k, { total: r ? r.total : 0, people: r ? r.people : 0 }];
  }));
  const summed = (rows, id) => {
    const p = rows.find((r) => r.id === id) || {}, round = (n) => (n == null ? null : Math.round(n));
    return { plays: { people: p.people || 0, total: p.total || 0 }, completed: { people: p.donePeople || 0, total: p.doneTotal || 0 }, moves: round(p.moves), ms: round(p.ms), doneMs: round(p.doneMs) };
  };
  const start = [from, first[0].day || today].sort().at(-1), list = [];
  for (let d = start; d <= today; d = addDays(d, 1)) { const rows = daily.filter((r) => r.day === d); list.push({ day: d, ...pick(rows), ms: rows.reduce((n, r) => n + r.ms, 0) }); }
  return { status: 200, body: {
    now, today, since: first[0].day, days: list, totals: { ...pick(totals), start: summed(overall, "all").plays, finish: summed(overall, "all").completed }, before: days && first[0].day && first[0].day <= addDays(from, -days) ? pick(before) : null, // only against a full earlier stretch
    returning: returning[0].people,
    time: { ms: returning[0].ms || 0, people: returning[0].players },
    devices: DEVICES.map((d) => ({ device: d, ...pick(devices.filter((r) => r.device === d)), ...summed(devicePlays, d) })),
    stopped: reached("", Math.max(...out.map((t) => t.words.length))),
    puzzles: out.map((t, i) => ({ number: i + 1, name: t.name, level: globalThis.UW_LEVEL(t), stopped: reached(t.id, t.words.length), ...pick(puzzles.filter((r) => r.puzzle === t.id)), ...summed(plays, t.id) })).reverse(),
    places: placePlays.map((r) => ({ place: r.id, total: r.total })).sort((a, b) => b.total - a.total || (a.place < b.place ? -1 : 1)),
    top: top.map((r) => ({ number: r.number, name: r.name, ...summed(top, r.id), share: { people: r.shared, total: r.shares } })),
    ...named(players, out),
    sources
  } };
}
