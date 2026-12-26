// Signing up for emails, unsubscribing, and the private list. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../server/worker.js";
import { readEmail } from "../server/emails.js";

function site() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  const wrap = (sql, args = []) => ({ bind: (...a) => wrap(sql, a), all: async () => ({ results: db.prepare(sql).all(...num(sql, args)) }), first: async () => db.prepare(sql).get(...num(sql, args)) ?? null, run: async () => db.prepare(sql).run(...num(sql, args)) });
  const num = (sql, a) => (a.length ? [Object.fromEntries(a.map((v, i) => [`?${i + 1}`, v]).filter(([k]) => sql.includes(k)))] : []);
  const env = { DB: { prepare: (sql) => wrap(sql), batch: async (l) => { const out = []; for (const q of l) out.push(await q.all()); return out; } }, STATS_PASSWORD: "test-only", EVENT_LIMIT: { limit: async () => ({ success: true }) } };
  const raw = (path, init) => worker.fetch(new Request("https://x" + path, init), env);
  const post = async (path, body, ip = "1.1.1.1") => { const r = await raw(path, { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const list = async () => { const { body } = await post("/stats/login", { password: "test-only" }, "9.9.9.9"); return (await (await raw("/subscribers", { headers: { authorization: "Bearer " + body.token } })).json()).people; };
  return { db, raw, post, list };
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("emails are tidied, and typos and junk are refused", () => {
  assert.equal(readEmail("  Jake@Example.COM "), "jake@example.com"); assert.equal(readEmail("a.b+games@mail.co.uk"), "a.b+games@mail.co.uk");
  for (const bad of ["", "jake", "jake@", "@x.com", "jake@x", "a b@x.com", "a@x..com", "a..b@x.com", "a.@x.com", "<b>@x.com", 'a"@x.com', "a@x.com, b@x.com", "a@x.com\nbcc:b@x.com", `${"a".repeat(65)}@x.com`, null, 5, {}]) assert.equal(readEmail(bad), null, String(bad));
});

test("signing up saves an email once, whatever the browser, and tells nobody who's on the list", async () => {
  const s = site();
  const a = await s.post("/subscribe", { player: id(1), email: "Jake@example.com" }), b = await s.post("/subscribe", { player: id(2), email: "jake@example.com " });
  assert.deepEqual(a, { status: 200, body: { ok: true } }); assert.deepEqual(b, a);
  assert.equal((await s.list()).length, 1);
  assert.equal((await s.post("/subscribe", { player: id(1), email: "nope" })).status, 422);
  for (const player of [undefined, "me", 7]) assert.equal((await s.post("/subscribe", { player, email: "a@example.com" })).status, 400);
  assert.equal((await s.raw("/subscribe")).status, 405);
  assert.equal((await s.raw("/subscribers")).status, 401);
  assert.equal((await s.raw("/subscribers", { headers: { authorization: `Bearer 9999999999999.${"a".repeat(64)}` } })).status, 401);
  for (let i = 0; i < 20; i++) await s.post("/subscribe", { player: id(3), email: `p${i}@example.com` }, "2.2.2.2");
  assert.equal((await s.post("/subscribe", { player: id(3), email: "p21@example.com" }, "2.2.2.2")).status, 429);
});

test("the list connects each email to its plays, finishes and best times", async () => {
  const s = site(), ev = s.db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source) VALUES (?, '2026-12-26', ?, ?, 'phone', 'coffee', '')"), win = s.db.prepare("INSERT INTO wins (puzzle, player, name, ms, moves, at) VALUES ('coffee', ?, ?, ?, 400, 1)");
  s.db.exec(`INSERT INTO players (number, player) VALUES (1, '${id(1)}'), (2, '${id(2)}'), (3, '${id(3)}')`);
  [[1, "start", 1], [2, "progress", 1], [3, "start", 1], [4, "finish", 1], [5, "progress", 2], [6, "start", 3]].forEach(([at, kind, p]) => ev.run(at, kind, id(p))); // browser 2's start got lost
  s.db.exec("UPDATE events SET ms = at * 60000");
  win.run(id(1), "No name 1", 900000); win.run(id(1), "No name 1", 700000); win.run(id(2), "Kyle", 800000);
  await s.post("/subscribe", { player: id(1), email: "kyle@example.com" }); await s.post("/subscribe", { player: id(2), email: "kyle@example.com" });
  await s.post("/subscribe", { player: id(3), email: "new@example.com" }); await s.post("/subscribe", { player: id(4), email: "visitor@example.com" });
  const by = Object.fromEntries((await s.list()).map(({ joined, stopped, email, ...p }) => [email, p]));
  assert.deepEqual(by["kyle@example.com"], { name: "Kyle", plays: 3, finishes: 3, time: 900000, best: [{ puzzle: "Coffee", ms: 700000 }] });
  assert.deepEqual(by["new@example.com"], { name: "No name 3", plays: 1, finishes: 0, time: 360000, best: [] });
  assert.deepEqual(by["visitor@example.com"], { name: null, plays: 0, finishes: 0, time: 0, best: [] });
  assert.ok(!JSON.stringify(await (await s.raw("/scores?puzzle=coffee")).json()).includes("@")); // never on the leaderboard
});

test("unsubscribing takes one press, and signing up again puts them back", async () => {
  const s = site(); await s.post("/subscribe", { player: id(1), email: "a@example.com" }); await s.post("/subscribe", { player: id(2), email: "b@example.com" });
  const token = s.db.prepare("SELECT token FROM subscribers WHERE email = 'a@example.com'").get().token, on = async () => (await s.list()).filter((p) => !p.stopped).map((p) => p.email).sort();
  const open = await s.raw("/unsubscribe?t=" + token); assert.equal(open.status, 200); assert.match(await open.text(), /<form method="post">/);
  assert.deepEqual(await on(), ["a@example.com", "b@example.com"]); // only opening the link changes nothing
  const done = await s.raw("/unsubscribe?t=" + token, { method: "POST" }); assert.match(await done.text(), /You're unsubscribed/);
  assert.deepEqual(await on(), ["b@example.com"]);
  for (const t of ["", "x", "0".repeat(48)]) assert.equal((await s.raw("/unsubscribe?t=" + t, { method: "POST" })).status, 404);
  assert.deepEqual(await on(), ["b@example.com"]);
  await s.post("/subscribe", { player: id(1), email: "a@example.com" }); assert.deepEqual(await on(), ["a@example.com", "b@example.com"]);
});
