// Writing and sending the email about an unpuzzle, with a stand-in for Resend. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../server/worker.js";

function site(t, key = "re_test") {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  const num = (sql, a) => (a.length ? [Object.fromEntries(a.map((v, i) => [`?${i + 1}`, v]).filter(([k]) => sql.includes(k)))] : []);
  const wrap = (sql, args = []) => ({ bind: (...a) => wrap(sql, a), all: async () => ({ results: db.prepare(sql).all(...num(sql, args)) }), first: async () => db.prepare(sql).get(...num(sql, args)) ?? null, run: async () => db.prepare(sql).run(...num(sql, args)) });
  const env = { DB: { prepare: (sql) => wrap(sql), batch: async (l) => { const out = []; for (const q of l) out.push(await q.all()); return out; } }, STATS_PASSWORD: "test-only", ...(key && { RESEND_API_KEY: key }) };
  const real = globalThis.fetch, resend = { calls: [], seen: new Set(), inbox: [], fail: null }; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails/batch"); assert.equal(init.headers.authorization, "Bearer " + key);
    const list = JSON.parse(init.body), idem = init.headers["idempotency-key"]; resend.calls.push({ n: list.length, idem });
    const f = resend.fail?.(resend.calls.length); if (f) return new Response(JSON.stringify(f[1]), { status: f[0] });
    if (!idem || !resend.seen.has(idem)) resend.inbox.push(...list); if (idem) resend.seen.add(idem);
    return new Response(JSON.stringify({ data: list.map((_, i) => ({ id: String(i) })) }));
  };
  const call = async (path, init) => { const r = await worker.fetch(new Request("https://x" + path, init), env); return { status: r.status, body: await r.json() }; };
  let auth;
  const mail = async (body) => { auth ||= "Bearer " + (await call("/stats/login", { method: "POST", body: JSON.stringify({ password: "test-only" }) })).body.token; return call("/mail", { headers: { authorization: auth }, ...(body && { method: "POST", body: JSON.stringify(body) }) }); };
  const join = (n, from = 0, at = 1000) => { for (let i = from; i < from + n; i++) db.prepare("INSERT INTO subscribers (email, token, joined) VALUES (?, ?, ?)").run(`p${i}@example.com`, String(i).padStart(48, "0"), at); };
  const body = JSON.stringify({ name: "Time <Off>", words: ["NAP"], board: { start: "" }, primary: "#e2d6fb", secondary: "#10244f" });
  db.prepare("INSERT INTO puzzles (id, slug, updated, released, body) VALUES ('off', 'time-off', 1, 2, ?), ('nye', NULL, 1, NULL, ?)").run(body, body);
  const click = async (code) => (await worker.fetch(new Request("https://x/click", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ code }) }), env)).status;
  return { db, call, mail, join, resend, click };
}
const M = { id: "off", subject: "New unpuzzle: Time Off", message: "Hey!\n\n<b>Play</b> & relax.", address: "PO Box 1, Jersey City, NJ" };

test("only the signed-in admin can see, write or send", async (t) => {
  const s = site(t); s.join(2);
  assert.equal((await s.call("/mail")).status, 401);
  for (const action of ["preview", "save", "send"]) assert.equal((await s.call("/mail", { method: "POST", body: JSON.stringify({ ...M, action, to: "a@example.com" }) })).status, 401);
  assert.equal(s.resend.calls.length, 0);
});

test("a draft can be written and previewed, but not sent", async (t) => {
  const s = site(t); s.join(5);
  assert.equal((await s.mail({ ...M, id: "nye", action: "save" })).status, 200);
  const { html } = (await s.mail({ ...M, id: "nye", action: "preview" })).body;
  assert.ok(html.includes("Time &lt;Off&gt;") && html.includes("&lt;b&gt;Play&lt;/b&gt; &amp; relax.") && !html.includes("<b>Play")); assert.ok(html.includes("PO Box 1") && html.includes('href="https://unpuzzlingwords.com/"'));
  for (const action of ["send", "test", "x"]) assert.ok((await s.mail({ ...M, id: "nye", action, to: "a@example.com" })).status >= 400);
  assert.equal(s.resend.calls.length, 0); assert.equal((await s.mail()).body.puzzles.find((p) => p.id === "nye").message, M.message);
});

test("sending reaches everyone on the list once, each with their own unsubscribe link", async (t) => {
  const s = site(t); s.join(60); s.db.exec("UPDATE subscribers SET stopped = 5 WHERE email = 'p3@example.com'");
  assert.equal((await s.mail({ ...M, id: "nye", action: "send" })).status, 422); assert.equal((await s.mail({ ...M, address: " ", action: "send" })).status, 422); assert.equal(s.resend.inbox.length, 0);
  assert.deepEqual((await s.mail({ ...M, action: "send" })).body, { sent: 59 }); assert.equal(s.resend.inbox[0].from, "Unpuzzling Words <hello@unpuzzlingwords.com>"); assert.equal(s.resend.inbox[0].subject, M.subject);
  const to = s.resend.inbox.map((m) => m.to[0]); assert.equal(new Set(to).size, 59); assert.ok(!to.includes("p3@example.com")); assert.ok(s.resend.inbox.every((m) => m.to.length === 1));
  for (const m of s.resend.inbox) { const link = `https://x/unsubscribe?t=${m.to[0].match(/\d+/)[0].padStart(48, "0")}`; assert.ok(m.html.includes(link) && m.text.includes(link)); assert.equal(m.headers["List-Unsubscribe"], `<${link}>`); assert.ok(m.html.includes("#play-time-off")); }
  s.join(1, 100, Date.now() + 1e6); // joined after it went out
  assert.deepEqual((await s.mail({ ...M, action: "send" })).body, { sent: 0 }); assert.equal(s.resend.inbox.length, 59);
  const p = (await s.mail()).body.puzzles.find((x) => x.id === "off"); assert.equal(p.sent, 59); assert.equal(p.left, 0);
});

test("if Resend stops partway, trying again picks up where it left off and nobody gets two", async (t) => {
  const s = site(t); s.join(60);
  s.resend.fail = (n) => (n === 2 ? [429, { name: "daily_quota_exceeded", message: "x" }] : null);
  const r = await s.mail({ ...M, action: "send" }); assert.equal(r.body.sent, 25); assert.match(r.body.stopped, /limit for today/);
  const p = (await s.mail()).body.puzzles.find((x) => x.id === "off"); assert.deepEqual([p.sent, p.left], [25, 35]);
  assert.deepEqual((await s.mail({ ...M, action: "send" })).body, { sent: 35 }); assert.equal(new Set(s.resend.inbox.map((m) => m.to[0])).size, 60); assert.equal(s.resend.inbox.length, 60);
  // Resend took it but our record of it was lost: the same group has the same key, so it isn't sent again.
  s.db.exec("DELETE FROM mailed"); await s.mail({ ...M, action: "send" }); assert.ok(s.resend.inbox.length <= 85 && s.resend.calls.at(-1).idem);
});

test("clear messages when Resend isn't connected or says no", async (t) => {
  const off = site(t, null); off.join(1); assert.equal((await off.mail()).body.connected, false); assert.match((await off.mail({ ...M, action: "send" })).body.error, /isn't connected/);
  const s = site(t); s.join(1); s.resend.fail = () => [401, { name: "validation_error", message: "API key is invalid" }];
  const r = await s.mail({ ...M, action: "send" }); assert.equal(r.status, 502); assert.match(r.body.error, /didn't accept the key/); assert.ok(!JSON.stringify(r).includes("re_test"));
  assert.equal((await s.mail()).body.puzzles[0].sent, 0); assert.ok(!JSON.stringify((await s.mail()).body).includes("re_test"));
});

test("each person's own link counts their clicks, and nothing else does", async (t) => {
  const s = site(t); s.join(4); const click = (code) => s.click(code);
  // An email from before links were tracked says so, instead of 0%.
  s.db.exec("INSERT INTO mailed VALUES ('nye', 'p0@example.com', 5)");
  await s.mail({ ...M, action: "send" });
  const code = (i) => s.resend.inbox.find((m) => m.to[0] === `p${i}@example.com`).html.match(/\?from=email&amp;e=([0-9a-f]{24})#play-time-off"/)[1];
  assert.equal(new Set([0, 1, 2, 3].map(code)).size, 4); assert.ok(s.resend.inbox[0].text.includes(`?from=email&e=${s.resend.inbox[0].html.match(/e=([0-9a-f]{24})/)[1]}#play-time-off`));
  for (const c of [code(1), code(1), code(2), "f".repeat(24), "x", null, { a: 1 }]) assert.equal(await click(c), 204);
  const { puzzles } = (await s.mail()).body, to = puzzles.find((p) => p.id === "off").to;
  assert.deepEqual(Object.fromEntries(to.map((x) => [x.email.slice(0, 2), x.clicks])), { p0: 0, p1: 2, p2: 1, p3: 0 });
  assert.ok(to.every((x) => x.tracked) && to[0].first && to[0].last >= to[0].first && to.at(-1).first === null);
  assert.deepEqual(puzzles.find((p) => p.id === "nye").to.map((x) => [x.tracked, x.clicks]), [[false, 0]]);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM mail_clicks").get().n, 3);
});

test("each new person gets one welcome email, and only its saved version", async (t) => {
  const s = site(t), id = (n) => `00000000-0000-4000-8000-00000000000${n}`, sub = (n, email) => s.call("/subscribe", { method: "POST", body: JSON.stringify({ player: id(n), email }) });
  assert.equal((await sub(1, "early@example.com")).status, 200); assert.equal(s.resend.inbox.length, 0); // no mailing address yet, so nothing goes out
  await s.mail({ ...M, id: "nye", action: "save" });
  await sub(2, "New@Example.com"); await sub(3, "new@example.com"); await sub(1, "early@example.com");
  assert.deepEqual(s.resend.inbox.map((m) => [m.to[0], m.subject]), [["new@example.com", "Welcome to Unpuzzling Words, by Jake Comito"]]);
  const m = s.resend.inbox[0], code = m.html.match(/\?from=email&amp;e=([0-9a-f]{24})#play"/)[1], tok = s.db.prepare("SELECT token FROM subscribers WHERE email = 'new@example.com'").get().token;
  assert.ok(m.html.includes("happy camper") && m.html.includes(`/unsubscribe?t=${tok}`) && m.html.includes("PO Box 1") && m.html.includes("#10244f") && m.text.startsWith("Welcome to Unpuzzling Words, by Jake Comito\n"));
  await s.click(code);
  const w = (await s.mail()).body.puzzles.find((p) => p.id === "welcome"); assert.deepEqual([w.sent, w.to[0].clicks, w.welcome], [1, 1, true]);
  assert.equal((await s.mail({ ...M, id: "welcome", action: "send" })).status, 400); // never goes to the whole list
  await s.mail({ ...M, id: "welcome", subject: "Hi!", message: "New words", action: "save" }); await sub(4, "later@example.com");
  assert.equal(s.resend.inbox[1].subject, "Hi!"); assert.ok(s.resend.inbox[1].html.includes("New words")); assert.equal(s.resend.inbox.length, 2);
  // Leaving and coming back doesn't bring a second one; trouble at Resend doesn't stop the sign-up.
  s.db.exec("UPDATE subscribers SET stopped = 5 WHERE email = 'new@example.com'"); await sub(2, "new@example.com"); assert.equal(s.resend.inbox.length, 2);
  s.resend.fail = () => [500, {}]; assert.equal((await sub(5, "unlucky@example.com")).status, 200); assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM subscribers").get().n, 4);
  assert.equal((await s.mail()).body.puzzles.find((p) => p.id === "welcome").sent, 2);
});
