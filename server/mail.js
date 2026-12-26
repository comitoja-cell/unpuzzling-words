/* Unpuzzling Words — writing and sending the email about a new unpuzzle. For the signed-in admin page only; Resend delivers it.

   GET  /mail                                       -> 200 { connected, people, address, puzzles: [{ id, name, released, subject, message, sent, left, at,
                                                     to: [{ email, at, tracked, clicks, first, last }] }] }
   POST /mail { action, id, subject, message, address }
        action "save"     keeps the draft            -> { ok }
        action "preview"  what the email looks like  -> { html }
        action "send"     -> sends it to everyone on the list. Only for a released unpuzzle, and nobody gets the same one twice.

   POST /click { code } -> 204   sent by the game when someone arrives from an email (?from=email&e=<code>)

   The welcome email is in the list as "welcome": it can be edited and saved, and goes to each person by itself when they first sign up.

   Needs the secret RESEND_API_KEY. mailings holds the drafts, mailed who has been sent what,
   mail_links each person's own link, mail_clicks every time one was used. */

const FROM = "Unpuzzling Words <hello@unpuzzlingwords.com>", SITE = "https://unpuzzlingwords.com/", API = "https://api.resend.com/emails/batch", CHUNK = 25;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const fail = (error, status = 422) => ({ status, body: { error } });
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Someone opened the site from their email. The game sends the code in the link; made-up codes are ignored. */
export async function clicked(code, env, now = Date.now()) {
  if (typeof code === "string" && /^[0-9a-f]{24}$/.test(code)) await env.DB.prepare("INSERT INTO mail_clicks (code, at) SELECT code, ?2 FROM mail_links WHERE code = ?1").bind(code, now).run();
}

/** The email itself, in the unpuzzle's colors. */
export function compose(p, { subject, message, address }, stop, code) {
  const play = SITE + (code ? `?from=email&e=${code}` : "") + (p.welcome ? "#play" : p.slug ? `#play-${p.slug}` : ""), paras = message.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean), serif = "Georgia,'Times New Roman',serif";
  const top = p.welcome ? "Welcome to" : "There's a new unpuzzle", big = p.welcome ? "Unpuzzling Words" : p.name;
  const why = "You're getting this because you signed up at unpuzzlingwords.com.", from = address || "Your mailing address goes here";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1efec"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1efec"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff">
<tr><td align="center" bgcolor="${p.secondary}" style="padding:40px 24px;background:${p.secondary};color:${p.primary};font-family:${serif}"><div style="font-size:19px;line-height:1.4">${top}</div><div style="margin-top:6px;font-size:40px;line-height:1.15;font-weight:bold">${esc(big)}</div>${p.welcome ? '<div style="margin-top:8px;font-size:19px;line-height:1.4">by Jake Comito</div>' : ""}
<a href="${esc(play)}" style="display:inline-block;margin-top:24px;padding:14px 38px;border-radius:99px;background:${p.primary};color:${p.secondary};font-size:20px;font-weight:bold;text-decoration:none">Play now</a></td></tr>
<tr><td style="padding:14px 28px 28px;color:#222222;font-family:${serif};font-size:18px;line-height:1.55">${paras.map((x) => `<p style="margin:16px 0 0">${esc(x).replace(/\n/g, "<br>")}</p>`).join("")}</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid #dddddd;color:#666666;font-family:${serif};font-size:14px;line-height:1.5">${why} <a href="${stop}" style="color:#666666">Unsubscribe</a><br>${esc(from)}</td></tr>
</table></td></tr></table></body></html>`;
  return { html, text: `${top}${p.welcome ? " " : ": "}${big}${p.welcome ? ", by Jake Comito" : ""}\nPlay now: ${play}\n\n${paras.join("\n\n")}\n\n${why}\nUnsubscribe: ${stop}\n${from}` };
}

// The welcome email isn't about one unpuzzle: it wears the newest one's colors, and its button always opens the newest.
const WELCOME = { id: "welcome", name: "Welcome email", welcome: true, subject: "Welcome to Unpuzzling Words, by Jake Comito", message: "Heya, it's Jake. Thank you for signing up to Unpuzzling Words. I love making games and this one is especially fun and special to me. You've made me a happy camper! Just kidding, I don't camp, my friends call me an indoor cat. Hence the software game.\n\nANYWAY SHARE THIS WITH YOUR FRIENDS I LOVE YOU" };
const withWelcome = (puzzles) => { const { primary, secondary } = puzzles.filter((p) => p.released).sort((a, b) => b.released - a.released)[0]; return [...puzzles, { ...WELCOME, slug: null, released: null, primary, secondary }]; };

/** Sent once, to someone who just signed up for the first time. A problem here never gets in the way of signing up. */
export async function welcome(email, token, env, newest, origin, now = Date.now()) {
  try {
    if (!env.RESEND_API_KEY) return;
    const { results: drafts } = await env.DB.prepare("SELECT puzzle, subject, message, address FROM mailings ORDER BY updated DESC").all();
    const d = drafts.find((x) => x.puzzle === "welcome"), address = drafts.find((x) => x.address)?.address;
    if (!address) return; // the law requires one
    const m = { subject: d?.subject || WELCOME.subject, message: d?.message || WELCOME.message, address }, stop = `${origin}/unsubscribe?t=${token}`, code = (await hex(`click\nwelcome\n${token}`)).slice(0, 24);
    await env.DB.prepare("INSERT OR IGNORE INTO mail_links (code, puzzle, email) VALUES (?1, 'welcome', ?2)").bind(code, email).run();
    const why = await deliver(env, [{ from: FROM, to: [email], subject: m.subject, ...compose({ ...WELCOME, primary: newest.primary, secondary: newest.secondary }, m, stop, code), headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }], "welcome-" + token);
    if (!why) await env.DB.prepare("INSERT OR IGNORE INTO mailed (puzzle, email, at) VALUES ('welcome', ?1, ?2)").bind(email, now).run();
  } catch (e) { console.error(e); }
}

async function deliver(env, emails, idem) {
  if (!env.RESEND_API_KEY) return "Resend isn't connected yet. Add RESEND_API_KEY in Cloudflare first.";
  let res;
  try { res = await fetch(API, { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY.trim(), "content-type": "application/json", ...(idem && { "idempotency-key": idem }) }, body: JSON.stringify(emails) }); }
  catch (e) { console.error(e); return "Couldn't reach Resend. Try again in a minute."; }
  if (res.ok) return "";
  const err = await res.json().catch(() => ({})); console.error("resend", res.status, err.name, err.message);
  if (err.name === "daily_quota_exceeded") return "You've hit Resend's limit for today. It resets at 7 PM New York time (8 PM in summer).";
  if (err.name === "monthly_quota_exceeded") return "You've hit Resend's limit for this month.";
  if (res.status === 401 || /api key/i.test(err.message || "")) return "Resend didn't accept the key. Check RESEND_API_KEY in Cloudflare.";
  return `Resend couldn't send it${err.message ? `: ${line(err.message, 200)}` : ". Try again in a minute."}`;
}

export async function mail({ req, body, env, origin, now = Date.now() }) {
  const rows = (await env.DB.batch([
    env.DB.prepare("SELECT id, slug, released, body FROM puzzles ORDER BY released IS NULL, released DESC, updated DESC"),
    env.DB.prepare("SELECT puzzle, subject, message, address, started FROM mailings ORDER BY updated DESC"),
    env.DB.prepare("SELECT puzzle, COUNT(*) AS n, MAX(at) AS at FROM mailed GROUP BY puzzle"),
    // Still to be sent: everyone on the list, or, once sending has begun, everyone who was on it by then.
    env.DB.prepare("SELECT m.puzzle, COUNT(*) AS n FROM mailings m JOIN subscribers s ON s.stopped IS NULL AND s.joined <= m.started LEFT JOIN mailed d ON d.puzzle = m.puzzle AND d.email = s.email WHERE m.started IS NOT NULL AND d.email IS NULL GROUP BY m.puzzle"),
    env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE stopped IS NULL"),
    env.DB.prepare("SELECT d.puzzle, d.email, d.at, l.code IS NOT NULL AS tracked, COUNT(c.at) AS clicks, MIN(c.at) AS first, MAX(c.at) AS last FROM mailed d LEFT JOIN mail_links l ON l.puzzle = d.puzzle AND l.email = d.email LEFT JOIN mail_clicks c ON c.code = l.code GROUP BY d.puzzle, d.email ORDER BY first IS NULL, first, d.email")
  ])).map((r) => r.results);
  const [saved, drafts, done, left, [{ n: people }], got] = rows;
  const puzzles = withWelcome([...saved.map((r) => { const b = JSON.parse(r.body); return { id: r.id, slug: r.slug, released: r.released, name: b.name.trim() || "Untitled", primary: b.primary, secondary: b.secondary }; }),
    ...globalThis.UW_THEMES.filter((t) => t.available).map((t) => ({ id: t.id, slug: t.id, released: Date.parse(t.released + "T12:00:00Z"), name: t.name, primary: t.primary, secondary: t.secondary }))]);
  if (req.method === "GET") return { status: 200, body: { connected: !!env.RESEND_API_KEY, people, address: drafts.find((d) => d.address)?.address || "", puzzles: puzzles.map((p) => {
    const d = drafts.find((x) => x.puzzle === p.id), s = done.find((x) => x.puzzle === p.id);
    return { id: p.id, name: p.name, released: p.released, welcome: p.welcome, subject: d?.subject || p.subject || "", message: d?.message || p.message || "", sent: s?.n || 0, at: s?.at || null, left: d?.started ? left.find((x) => x.puzzle === p.id)?.n || 0 : people,
      to: got.filter((x) => x.puzzle === p.id).map(({ puzzle, tracked, ...x }) => ({ ...x, tracked: !!tracked })) };
  }) } };

  const p = puzzles.find((x) => x.id === body?.id);
  if (!p) return fail("Bad request", 400);
  const m = { subject: line(body.subject, 150), message: (typeof body.message === "string" ? body.message : "").replace(/\r/g, "").slice(0, 5000).trim(), address: line(body.address, 200) };
  const keep = () => env.DB.prepare("INSERT INTO mailings (puzzle, subject, message, address, updated) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (puzzle) DO UPDATE SET subject = ?2, message = ?3, address = ?4, updated = ?5").bind(p.id, m.subject, m.message, m.address, now).run();
  if (body.action === "preview") return { status: 200, body: { html: compose(p, m, "#").html } };
  if (body.action === "save") { await keep(); return { status: 200, body: { ok: true } }; }
  if (!m.subject) return fail("Add a subject first.");
  if (!m.message) return fail("Write a message first.");
  const one = (to, stop, code) => ({ from: FROM, to: [to], subject: m.subject, ...compose(p, m, stop, code), headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });

  if (body.action !== "send" || p.welcome) return fail("Bad request", 400);
  if (!p.released) return fail("Release this unpuzzle first, so people can play it.");
  if (!m.address) return fail("Add a mailing address first. The law requires one in emails like this.");
  await keep();
  await env.DB.prepare("UPDATE mailings SET started = ?2 WHERE puzzle = ?1 AND started IS NULL").bind(p.id, now).run();
  let sent = 0;
  for (let round = 0; round < 8; round++) {
    const { results: next } = await env.DB.prepare(`SELECT s.email, s.token FROM subscribers s LEFT JOIN mailed d ON d.puzzle = ?1 AND d.email = s.email
      WHERE d.email IS NULL AND s.stopped IS NULL AND s.joined <= (SELECT started FROM mailings WHERE puzzle = ?1) ORDER BY s.joined, s.email LIMIT ${CHUNK}`).bind(p.id).all();
    if (!next.length) break;
    // The same group asked for twice (a retry, a double click) gets the same key, and Resend sends it once.
    const hash = await hex(p.id + "\n" + next.map((x) => x.email).join("\n"));
    for (const x of next) x.code = (await hex(`click\n${p.id}\n${x.token}`)).slice(0, 24);
    await env.DB.batch(next.map((x) => env.DB.prepare("INSERT OR IGNORE INTO mail_links (code, puzzle, email) VALUES (?1, ?2, ?3)").bind(x.code, p.id, x.email)));
    const why = await deliver(env, next.map((x) => one(x.email, `${origin}/unsubscribe?t=${x.token}`, x.code)), "unpuzzle-" + hash);
    if (why) return sent ? { status: 200, body: { sent, stopped: why } } : fail(why, 502);
    await env.DB.batch(next.map((x) => env.DB.prepare("INSERT OR IGNORE INTO mailed (puzzle, email, at) VALUES (?1, ?2, ?3)").bind(p.id, x.email, now)));
    sent += next.length;
  }
  return { status: 200, body: { sent } };
}
