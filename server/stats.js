/* Unpuzzling Words — visitor counts for the private stats page (stats/index.html).

   POST /events { kind, player, device, puzzle?, source?, words? } -> 204   sent by the game (track() in game.js)
   POST /stats/login { password }  -> 200 { token }                   good for TOKEN_DAYS
   GET  /stats?days=7|30|90|0[&device=phone|tablet|desktop]           needs Authorization: Bearer <token>; 0 = all time

   "People" are distinct random browser ids: one person on a phone and a laptop counts as two.
   The password is the Worker secret STATS_PASSWORD. Until it's set, nobody can sign in. */

import { DEVICES, checkEvent } from "./rules.js";

const ZONE = "America/New_York", DAY = 864e5, TOKEN_DAYS = 30, RANGES = [7, 30, 90, 0];
const COUNTED = ["visit", "start", "finish", "share"]; // the four headline numbers
const EVENTS_PER_HOUR = 300, LOGINS_PER_HOUR = 10;
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

export const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
export const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

export async function addEvent(body, req, env, overLimit, now = Date.now()) {
  const check = checkEvent(body, globalThis.UW_THEMES);
  if (!check.ok) return { status: 400, body: { error: "Bad request" } };
  if (BOTS.test(req.headers.get("user-agent") || "")) return { status: 204 };
  if (await overLimit(env, req, "event", EVENTS_PER_HOUR)) return { status: 429, body: { error: "Too many" } };
  const e = check.entry;
  await env.DB.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(now, dayOf(now), e.kind, e.player, e.device, e.puzzle, e.source, e.words).run();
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
export async function stats(url, req, env, now = Date.now()) {
  if (!(await signedIn(req, env, now))) return { status: 401, body: { error: "Sign in again." } };
  const days = Number(url.searchParams.get("days") ?? 7), device = url.searchParams.get("device") || "";
  if (!RANGES.includes(days) || (device && !DEVICES.includes(device))) return { status: 400, body: { error: "Bad request" } };
  const today = dayOf(now), from = days ? addDays(today, 1 - days) : "0000-00-00";
  const count = "COUNT(*) AS total, COUNT(DISTINCT player) AS people";
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const only = "(?2 = '' OR device = ?2)";
  const [totals, before, daily, devices, puzzles, sources, returning, recent, first, averages, stops] = (await env.DB.batch([
    q(`SELECT kind, ${count} FROM events WHERE day >= ?1 AND ${only} GROUP BY kind`, from, device),
    // The same stretch one range earlier, up to the same time of day, so a morning isn't compared with a full day.
    q(`SELECT kind, ${count} FROM events WHERE day >= ?1 AND ${only} AND at < ?3 GROUP BY kind`, days ? addDays(from, -days) : "9999", device, now - days * DAY),
    q(`SELECT day, kind, ${count} FROM events WHERE day >= ?1 AND ${only} GROUP BY day, kind`, from, device),
    q(`SELECT device, kind, ${count} FROM events WHERE day >= ?1 GROUP BY device, kind`, from),
    q(`SELECT puzzle, kind, ${count} FROM events WHERE day >= ?1 AND ${only} AND kind <> 'visit' GROUP BY puzzle, kind`, from, device),
    q(`SELECT source, ${count} FROM events WHERE day >= ?1 AND ${only} AND kind = 'visit' GROUP BY source ORDER BY people DESC, total DESC LIMIT 8`, from, device),
    q(`SELECT COUNT(*) AS people FROM (SELECT player FROM events WHERE kind = 'visit' AND ${only} GROUP BY player HAVING MAX(day) >= ?1 AND COUNT(DISTINCT day) > 1)`, from, device),
    q(`SELECT day, kind, ${count} FROM events WHERE day >= ?1 AND ${only} GROUP BY day, kind`, addDays(today, -1), device),
    q("SELECT MIN(day) AS day FROM events"),
    q("SELECT puzzle, COUNT(*) AS count, AVG(ms) AS ms, AVG(moves) AS moves FROM finishes GROUP BY puzzle"),
    // People who played but haven't finished, by the most words they've had at once. Skips anyone active in the last hour.
    q(`SELECT puzzle, words, COUNT(*) AS people FROM (SELECT puzzle, player, MAX(words) AS words FROM events
         WHERE day >= ?1 AND ${only} AND kind IN ('start', 'progress', 'finish')
         GROUP BY puzzle, player HAVING SUM(kind = 'finish') = 0 AND MAX(at) < ?3) GROUP BY puzzle, words`, from, device, now - 36e5)
  ])).map((r) => r.results);
  const pick = (rows) => Object.fromEntries(COUNTED.map((k) => {
    const r = rows.find((x) => x.kind === k); return [k, { total: r ? r.total : 0, people: r ? r.people : 0 }];
  }));
  const start = [from, first[0].day || today].sort().at(-1), list = [];
  for (let d = start; d <= today; d = addDays(d, 1)) list.push({ day: d, ...pick(daily.filter((r) => r.day === d)) });
  return { status: 200, body: {
    now, today, since: first[0].day, days: list, totals: pick(totals), before: days && first[0].day && first[0].day <= addDays(from, -days) ? pick(before) : null, // only against a full earlier stretch
    returning: returning[0].people,
    recent: { today: pick(recent.filter((r) => r.day === today)), yesterday: pick(recent.filter((r) => r.day !== today)) },
    devices: DEVICES.map((d) => ({ device: d, ...pick(devices.filter((r) => r.device === d)) })),
    puzzles: globalThis.UW_THEMES.filter((t) => t.available).map((t, i) => {
      const a = averages.find((r) => r.puzzle === t.id);
      const stopped = Array(t.words.length + 1).fill(0);
      stops.forEach((r) => { if (r.puzzle === t.id && r.words <= t.words.length) stopped[r.words] = r.people; });
      return { number: i + 1, name: t.name, stopped, level: globalThis.UW_LEVEL(t), ...pick(puzzles.filter((r) => r.puzzle === t.id)), average: a ? { ms: Math.round(a.ms), moves: Math.round(a.moves) } : null };
    }).reverse(),
    sources
  } };
}
