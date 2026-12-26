/* Unpuzzling Words — people who want an email when a new unpuzzle comes out.

   POST /subscribe { player, email }  -> 200 { ok: true }     always the same answer, so nobody can use it to check who's on the list
   GET  /unsubscribe?t=<token>        -> a page with one button (mail apps open links by themselves, so opening it changes nothing)
   POST /unsubscribe?t=<token>        -> takes them off
   GET  /subscribers  (signed in)     -> 200 { people: [{ email, name, plays, finishes, time, best: [{ puzzle, ms }], joined, stopped }] }

   An email belongs to one or more browsers (subscriber_players), which is how it's connected to plays and finishes.
   Emails are only ever sent to the signed-in admin page. */

const PER_HOUR = 20, PLAYER = /^[0-9a-f-]{36}$/i, EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
export const readEmail = (v) => { const e = typeof v === "string" ? v.trim().toLowerCase() : ""; return e.length <= 254 && EMAIL.test(e) && !/\.\.|^\.|\.@/.test(e) ? e : null; };

const page = (title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#d4a24c;color:#2c1308;font:20px/1.45 Georgia,serif;text-align:center}main{padding:32px 24px;max-width:460px}h1{margin:0;font-size:32px;line-height:1.15}p{margin:14px 0 0}button,a.b{display:inline-block;margin-top:26px;padding:14px 30px;border:0;border-radius:99px;background:#2c1308;color:#f3dfb8;font:inherit;font-weight:bold;text-decoration:none;cursor:pointer}</style>
<main><h1>${title}</h1>${body}</main></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
const HOME = '<a class="b" href="https://unpuzzlingwords.com/">Back to the game</a>';

async function subscribe(env, player, email, now) {
  const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const [had] = await env.DB.batch([
    env.DB.prepare("SELECT email FROM subscribers WHERE email = ?1").bind(email),
    // Signing up again after unsubscribing puts them back on; signing up twice changes nothing.
    env.DB.prepare("INSERT INTO subscribers (email, token, joined) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO UPDATE SET joined = CASE WHEN stopped IS NULL THEN joined ELSE excluded.joined END, stopped = NULL").bind(email, token, now),
    env.DB.prepare("INSERT INTO subscriber_players (player, email) VALUES (?1, ?2) ON CONFLICT (player) DO UPDATE SET email = excluded.email").bind(player, email)
  ]);
  return had.results.length ? null : token; // only someone new to the list gets the welcome email
}

async function people(env, puzzles) {
  const [list, plays, wins, names, times] = (await env.DB.batch([
    env.DB.prepare("SELECT email, joined, stopped FROM subscribers ORDER BY joined DESC, email"),
    // A play is a start; a game whose start never reached us still counts as one, as on the other tabs.
    env.DB.prepare(`SELECT email, COUNT(*) AS n FROM (SELECT DISTINCT p.email, p.player, p.puzzle, p.game FROM (SELECT s.email, e.player, e.puzzle, SUM(e.kind = 'start') OVER (PARTITION BY e.player, e.puzzle ORDER BY e.at, e.rowid) AS game
      FROM events e JOIN subscriber_players s ON s.player = e.player WHERE e.kind IN ('start', 'progress', 'finish')) p) GROUP BY email`),
    env.DB.prepare("SELECT s.email, w.puzzle, COUNT(*) AS n, MIN(w.ms) AS ms FROM wins w JOIN subscriber_players s ON s.player = w.player GROUP BY s.email, w.puzzle"),
    env.DB.prepare("SELECT s.email, COALESCE((SELECT name FROM wins WHERE player = s.player ORDER BY id DESC LIMIT 1), 'No name ' || p.number) AS name FROM subscriber_players s LEFT JOIN players p ON p.player = s.player ORDER BY p.number"),
    env.DB.prepare("SELECT s.email, SUM(e.ms) AS ms FROM events e JOIN subscriber_players s ON s.player = e.player GROUP BY s.email")
  ])).map((r) => r.results);
  const at = (id) => puzzles.findIndex((t) => t.id === id);
  return list.map((s) => {
    const won = wins.filter((w) => w.email === s.email).sort((a, b) => at(a.puzzle) - at(b.puzzle)), called = names.filter((n) => n.email === s.email && n.name).map((n) => n.name);
    return {
      ...s, name: called.find((n) => !/^No name \d+$/.test(n)) || called[0] || null, // a real name wins over a number
      plays: plays.find((p) => p.email === s.email)?.n || 0, finishes: won.reduce((n, w) => n + w.n, 0), time: times.find((t) => t.email === s.email)?.ms || 0,
      best: won.map((w) => ({ puzzle: puzzles[at(w.puzzle)]?.name || w.puzzle, ms: w.ms }))
    };
  });
}

/** Answers /subscribe, /unsubscribe and /subscribers. The rest of the server hands in what it needs. */
export async function emails({ req, url, env, reply, read, overLimit, signedIn, puzzles, welcome, now = Date.now() }) {
  const post = req.method === "POST";
  if (url.pathname === "/subscribers") {
    if (req.method !== "GET") return reply({ error: "Not allowed" }, 405);
    return (await signedIn()) ? reply({ people: await people(env, await puzzles()) }) : reply({ error: "Sign in again." }, 401);
  }
  if (url.pathname === "/subscribe") {
    if (!post) return reply({ error: "Not allowed" }, 405);
    const got = await read();
    if (got instanceof Response) return got;
    const { player } = got.body || {}, email = readEmail(got.body?.email);
    if (typeof player !== "string" || !PLAYER.test(player)) return reply({ error: "Bad request" }, 400);
    if (!email) return reply({ error: "That email doesn't look right. Check it and try again." }, 422);
    if (await overLimit("email", PER_HOUR)) return reply({ error: "Too many sign-ups from this connection. Try again in an hour." }, 429);
    const token = await subscribe(env, player, email, now);
    if (token) await welcome(email, token);
    return reply({ ok: true });
  }
  const token = url.searchParams.get("t") || "";
  const who = /^[0-9a-f]{48}$/.test(token) && await env.DB.prepare("SELECT stopped FROM subscribers WHERE token = ?1").bind(token).first();
  if (!who) return page("That link didn't work", "<p>Email hello@unpuzzlingwords.com and we'll take you off the list.</p>", 404);
  if (post) await env.DB.prepare("UPDATE subscribers SET stopped = ?2 WHERE token = ?1 AND stopped IS NULL").bind(token, now).run();
  if (post || who.stopped) return page("You're unsubscribed", `<p>You won't get any more emails about new unpuzzles.</p>${HOME}`);
  return page("Stop getting emails?", '<p>You won\'t hear from us when new unpuzzles come out.</p><form method="post"><button>Unsubscribe</button></form>');
}
