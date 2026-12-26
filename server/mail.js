/* Unpuzzling Words — writing and sending the email about a new unpuzzle. For the signed-in admin page only; Resend delivers it.

   GET  /mail                                       -> 200 { connected, people, address, puzzles: [{ id, name, released, subject, message, sent, left, at }] }
   POST /mail { action, id, subject, message, address }
        action "save"     keeps the draft            -> { ok }
        action "preview"  what the email looks like  -> { html }
        action "test", to -> sends it to 1 to 3 addresses typed in, and nobody else
        action "send"     -> sends it to everyone on the list. Only for a released unpuzzle, and nobody gets the same one twice.

   Needs the secret RESEND_API_KEY. mailings holds the drafts, mailed who has been sent what. */

import { readEmail } from "./emails.js";

const FROM = "Unpuzzling Words <hello@unpuzzlingwords.com>", SITE = "https://unpuzzlingwords.com/", API = "https://api.resend.com/emails/batch", CHUNK = 25;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const fail = (error, status = 422) => ({ status, body: { error } });

/** The email itself, in the unpuzzle's colors. */
export function compose(p, { subject, message, address }, stop) {
  const play = p.slug ? `${SITE}#play-${p.slug}` : SITE, paras = message.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean), serif = "Georgia,'Times New Roman',serif";
  const why = "You're getting this because you signed up at unpuzzlingwords.com.", from = address || "Your mailing address goes here";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1efec"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1efec"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff">
<tr><td align="center" bgcolor="${p.secondary}" style="padding:40px 24px;background:${p.secondary};color:${p.primary};font-family:${serif}"><div style="font-size:19px;line-height:1.4">There's a new unpuzzle</div><div style="margin-top:6px;font-size:40px;line-height:1.15;font-weight:bold">${esc(p.name)}</div>
<a href="${play}" style="display:inline-block;margin-top:24px;padding:14px 38px;border-radius:99px;background:${p.primary};color:${p.secondary};font-size:20px;font-weight:bold;text-decoration:none">Play now</a></td></tr>
<tr><td style="padding:14px 28px 28px;color:#222222;font-family:${serif};font-size:18px;line-height:1.55">${paras.map((x) => `<p style="margin:16px 0 0">${esc(x).replace(/\n/g, "<br>")}</p>`).join("")}</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid #dddddd;color:#666666;font-family:${serif};font-size:14px;line-height:1.5">${why} <a href="${stop}" style="color:#666666">Unsubscribe</a><br>${esc(from)}</td></tr>
</table></td></tr></table></body></html>`;
  return { html, text: `There's a new unpuzzle: ${p.name}\nPlay now: ${play}\n\n${paras.join("\n\n")}\n\n${why}\nUnsubscribe: ${stop}\n${from}` };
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
    env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE stopped IS NULL")
  ])).map((r) => r.results);
  const [saved, drafts, done, left, [{ n: people }]] = rows;
  const puzzles = [...saved.map((r) => { const b = JSON.parse(r.body); return { id: r.id, slug: r.slug, released: r.released, name: b.name.trim() || "Untitled", primary: b.primary, secondary: b.secondary }; }),
    ...globalThis.UW_THEMES.filter((t) => t.available).map((t) => ({ id: t.id, slug: t.id, released: Date.parse(t.released + "T12:00:00Z"), name: t.name, primary: t.primary, secondary: t.secondary }))];
  if (req.method === "GET") return { status: 200, body: { connected: !!env.RESEND_API_KEY, people, address: drafts.find((d) => d.address)?.address || "", puzzles: puzzles.map((p) => {
    const d = drafts.find((x) => x.puzzle === p.id), s = done.find((x) => x.puzzle === p.id);
    return { id: p.id, name: p.name, released: p.released, subject: d?.subject || "", message: d?.message || "", sent: s?.n || 0, at: s?.at || null, left: d?.started ? left.find((x) => x.puzzle === p.id)?.n || 0 : people };
  }) } };

  const p = puzzles.find((x) => x.id === body?.id);
  if (!p) return fail("Bad request", 400);
  const m = { subject: line(body.subject, 150), message: (typeof body.message === "string" ? body.message : "").replace(/\r/g, "").slice(0, 5000).trim(), address: line(body.address, 200) };
  const keep = () => env.DB.prepare("INSERT INTO mailings (puzzle, subject, message, address, updated) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (puzzle) DO UPDATE SET subject = ?2, message = ?3, address = ?4, updated = ?5").bind(p.id, m.subject, m.message, m.address, now).run();
  if (body.action === "preview") return { status: 200, body: { html: compose(p, m, "#").html } };
  if (body.action === "save") { await keep(); return { status: 200, body: { ok: true } }; }
  if (!m.subject) return fail("Add a subject first.");
  if (!m.message) return fail("Write a message first.");
  const one = (to, stop) => ({ from: FROM, to: [to], subject: m.subject, ...compose(p, m, stop), headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });

  if (body.action === "test") {
    const to = String(body.to || "").split(/[\s,;]+/).filter(Boolean).map(readEmail);
    if (!to.length || to.includes(null)) return fail("Check the test email address.");
    if (to.length > 3) return fail("Send a test to 3 people at most.");
    await keep();
    const why = await deliver(env, [...new Set(to)].map((x) => one(x, `${origin}/unsubscribe?t=test`)));
    return why ? fail(why, 502) : { status: 200, body: { sent: new Set(to).size } };
  }
  if (body.action !== "send") return fail("Bad request", 400);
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
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p.id + "\n" + next.map((x) => x.email).join("\n")));
    const why = await deliver(env, next.map((x) => one(x.email, `${origin}/unsubscribe?t=${x.token}`)), "unpuzzle-" + [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join(""));
    if (why) return sent ? { status: 200, body: { sent, stopped: why } } : fail(why, 502);
    await env.DB.batch(next.map((x) => env.DB.prepare("INSERT OR IGNORE INTO mailed (puzzle, email, at) VALUES (?1, ?2, ?3)").bind(p.id, x.email, now)));
    sent += next.length;
  }
  return { status: 200, body: { sent } };
}
