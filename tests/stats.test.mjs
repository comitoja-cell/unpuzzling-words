// The stats page's sign-in and day math. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../themes.js";
import { login, signedIn, dayOf, addDays } from "../server/stats.js";

const env = { STATS_PASSWORD: "test-only" }, free = async () => false;
const ask = (token) => new Request("https://x/stats", { headers: token ? { authorization: `Bearer ${token}` } : {} });

test("days follow New York, including the clock changes", () => {
  assert.equal(dayOf(Date.parse("2026-12-22T04:59:00Z")), "2026-12-21");
  assert.equal(dayOf(Date.parse("2026-12-22T05:00:00Z")), "2026-12-22");
  assert.equal(dayOf(Date.parse("2026-07-04T04:00:00Z")), "2026-07-04");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("only the right password signs in, and only until the token runs out", async () => {
  for (const password of ["", "wrong", "test-onl", "test-only ", undefined, 5]) assert.equal((await login({ password }, ask(), env, free)).status, 401);
  assert.equal((await login({ password: "x" }, ask(), {}, free)).status, 503);
  assert.equal((await login({ password: "test-only" }, ask(), env, async () => true)).status, 429);
  const now = 1.8e12, { token } = (await login({ password: "test-only" }, ask(), env, free, now)).body;
  assert.equal(await signedIn(ask(token), env, now), true);
  assert.equal(await signedIn(ask(token), env, now + 31 * 864e5), false);
  assert.equal(await signedIn(ask(token), { STATS_PASSWORD: "changed" }, now), false);
  assert.equal(await signedIn(ask(token), {}, now), false);
  assert.equal(await signedIn(ask(token.replace(/^./, "2")), env, now), false);
  assert.equal(await signedIn(ask(), env, now), false);
});

/* ---------- the numbers, checked by hand against the real SQL ----------
   A tiny stand-in for D1 on Node's own SQLite, loaded with server/schema.sql. */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../server/worker.js";

function site() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
    run: async () => db.prepare(sql).run(...args)
  });
  const env = { STATS_PASSWORD: "test-only", DB: { prepare, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  const call = async (path, init = {}) => { const res = await worker.fetch(new Request("https://x" + path, init), env); return { status: res.status, body: res.status === 204 ? null : await res.json() }; };
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const send = (kind, who, device, more = {}) => call("/events", { method: "POST", body: JSON.stringify({ kind, player: id(who), device, ...(kind === "visit" ? {} : { puzzle: "coffee" }), ...more }) });
  // An event as it would have been saved some days ago.
  const past = (daysAgo, kind, who, device, words = 0) => { if (kind !== "visit") db.prepare("INSERT OR IGNORE INTO players (player) VALUES (?)").run(id(who)); const at = Date.now() - daysAgo * 864e5; db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(at, dayOf(at), kind, id(who), device, kind === "visit" ? "" : "coffee", "", words); };
  const read = async (query = "days=0") => {
    const { token } = (await call("/stats/login", { method: "POST", body: JSON.stringify({ password: "test-only" }) })).body;
    return (await call("/stats?" + query, { headers: { authorization: "Bearer " + token } })).body;
  };
  return { db, env, call, send, past, read };
}
const n = (people, total) => ({ people, total });

test("an empty site reads as zeros, not errors", async () => {
  const d = await site().read();
  assert.deepEqual(d.totals, { visit: n(0, 0), start: n(0, 0), finish: n(0, 0), share: n(0, 0) });
  assert.deepEqual(d.time, { ms: 0, people: 0 });
  assert.equal(d.days.length, 1);
  assert.deepEqual([d.puzzles[0].plays, d.puzzles[0].completed, d.puzzles[0].moves, d.puzzles[0].ms, d.puzzles[0].doneMs], [n(0, 0), n(0, 0), null, null, null]);
});

test("people and totals add up, by device, puzzle and source", async () => {
  const s = site();
  // Ann (phone) visits twice, plays twice, finishes once, shares twice. Bo (desktop) comes from a shared link and stops. Cy (tablet) only looks.
  for (const [kind, who, device, more] of [["visit", 1, "phone"], ["visit", 1, "phone"], ["start", 1, "phone"], ["start", 1, "phone"], ["finish", 1, "phone"], ["share", 1, "phone"], ["share", 1, "phone"],
    ["visit", 2, "desktop", { source: "share" }], ["start", 2, "desktop"], ["progress", 2, "desktop", { words: 4 }], ["visit", 3, "tablet", { source: "www.reddit.com" }]]) assert.equal((await s.send(kind, who, device, more)).status, 204);
  const d = await s.read();
  assert.deepEqual(d.totals, { visit: n(3, 4), start: n(2, 3), finish: n(1, 1), share: n(1, 2) });
  assert.deepEqual(d.days.at(-1).start, n(2, 3));
  assert.deepEqual(d.devices.map((x) => [x.device, x.visit, x.start]), [["phone", n(1, 2), n(1, 2)], ["tablet", n(1, 1), n(0, 0)], ["desktop", n(1, 1), n(1, 1)]]);
  assert.deepEqual(d.puzzles.find((p) => p.name === "Coffee").start, n(2, 3));
  assert.deepEqual(d.devices.map((x) => [x.device, x.plays, x.completed]), [["phone", n(1, 2), n(1, 1)], ["tablet", n(0, 0), n(0, 0)], ["desktop", n(1, 1), n(0, 0)]]);
  // For a player, "people" is how many different puzzles: Ann played one puzzle twice, finished once and shared it twice.
  assert.deepEqual(d.top.map((x) => [x.number, x.plays, x.completed, x.share]), [[1, n(1, 2), n(1, 1), n(1, 2)], [2, n(1, 1), n(0, 0), n(0, 0)]]);
  assert.equal(d.topEntries, 2);
  assert.deepEqual((await s.read("days=0&device=desktop")).top.map((x) => x.number), [2]);
  assert.deepEqual(d.sources.map((x) => [x.source, x.people, x.total]).sort(), [["", 1, 2], ["share", 1, 1], ["www.reddit.com", 1, 1]]);
  assert.deepEqual((await s.read("days=7&device=phone")).totals, { visit: n(1, 2), start: n(1, 2), finish: n(1, 1), share: n(1, 2) });
});

test("a play whose start never arrived still counts, the same everywhere", async () => {
  const s = site();
  await s.send("start", 1, "phone"); await s.send("progress", 2, "phone", { words: 5 }); await s.send("start", 2, "phone");
  const d = await s.read(), c = d.puzzles.find((p) => p.name === "Coffee");
  for (const x of [d.totals.start, d.days.at(-1).start, c.start, c.plays, d.devices[0].start, d.devices[0].plays]) assert.deepEqual(x, n(2, 3));
  assert.equal(d.entries, 3);
});

test("ranges, comparisons and returning visitors", async () => {
  const s = site();
  s.past(20, "visit", 1, "phone"); s.past(9, "visit", 2, "phone"); s.past(2, "visit", 1, "phone"); s.past(1, "visit", 3, "phone"); s.past(1, "visit", 3, "phone");
  const week = await s.read("days=7");
  assert.deepEqual(week.totals.visit, n(2, 3));
  assert.deepEqual(week.before.visit, n(1, 1));
  assert.equal(week.returning, 1); // only person 1 has come on two different days
  assert.equal(week.days.length, 7);
  assert.equal((await s.read("days=30")).before, null); // tracking is younger than the 30 days before
  assert.deepEqual((await s.read("days=0")).totals.visit, n(3, 5));
});

test("where people stop: every play, at its furthest or as finished", async () => {
  const s = site();
  s.past(2, "start", 1, "phone"); s.past(2, "progress", 1, "phone", 3); s.past(1, "progress", 1, "phone", 7); // got to 7
  s.past(1, "start", 2, "phone"); // never spelled a word
  s.past(1, "start", 3, "phone"); s.past(1, "progress", 3, "phone", 9); s.past(1, "finish", 3, "phone"); // finished
  await s.send("start", 4, "phone"); await s.send("progress", 4, "phone", { words: 5 }); // playing right now
  await s.send("start", 3, "phone"); await s.send("progress", 3, "phone", { words: 2 }); // a finisher plays again: that's another play
  await s.send("visit", 5, "phone"); // only looked
  const d = await s.read(), { stopped } = d.puzzles.find((p) => p.name === "Coffee");
  assert.deepEqual(stopped, [1, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(d.stopped, stopped); // one puzzle so far, so overall is the same
  assert.equal(stopped.reduce((a, b) => a + b), d.entries); // the chart adds up to the rows in Individual plays
});

test("the stats stay private, and junk or bots aren't counted", async () => {
  const s = site();
  assert.equal((await s.call("/stats?days=0")).status, 401);
  assert.equal((await s.call("/stats?days=0", { headers: { authorization: "Bearer 1999999999999." + "0".repeat(64) } })).status, 401);
  assert.equal((await s.call("/events")).status, 405);
  assert.equal((await s.call("/events", { method: "POST", body: "not json" })).status, 400);
  assert.equal((await s.send("start", 1, "toaster")).status, 400);
  await s.call("/events", { method: "POST", headers: { "user-agent": "Googlebot/2.1" }, body: JSON.stringify({ kind: "visit", player: "00000000-0000-4000-8000-000000000001", device: "desktop" }) });
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
});

test("every game is its own row, with its own moves and time, finished or not", async () => {
  const s = site();
  await s.send("visit", 1, "phone"); await s.send("visit", 2, "desktop"); await s.send("visit", 3, "phone"); // person 3 only looks
  await s.send("start", 1, "phone"); await s.send("progress", 1, "phone", { words: 2, moves: 120, ms: 60000 }); await s.send("progress", 1, "phone", { words: 5, moves: 80, ms: 40000 }); // quits after 200
  await s.send("start", 2, "desktop"); await s.send("progress", 2, "desktop", { words: 8, moves: 300, ms: 200000 }); await s.send("finish", 2, "desktop", { moves: 100, ms: 50000 }); // wins in 400
  await s.send("start", 2, "desktop"); await s.send("progress", 2, "desktop", { words: 0, moves: 10, ms: 5000 }); // and plays again
  const d = await s.read(), who = (n) => d.players.filter((p) => p.number === n).map(({ last, ...r }) => r);
  assert.deepEqual([d.players.length, d.entries], [3, 3]);
  assert.deepEqual(who(1), [{ number: 1, name: "No name 1", puzzle: "Coffee", place: "", device: "phone", moves: 200, ms: 100000, words: 5, finished: 0, of: 11 }]);
  const two = { number: 2, name: "No name 2", puzzle: "Coffee", place: "", device: "desktop", of: 11 };
  assert.deepEqual(who(2), [{ ...two, moves: 10, ms: 5000, words: 0, finished: 0 }, { ...two, moves: 400, ms: 250000, words: 8, finished: 1 }]); // newest first
  const { plays, completed, moves, ms, doneMs } = d.puzzles.find((p) => p.name === "Coffee");
  assert.equal(d.days.at(-1).ms, 355000); // time played by day
  assert.deepEqual(d.time, { ms: 355000, people: 2 }); // 100 + 250 + 5 seconds, by two people
  assert.deepEqual((await s.read("days=0&device=tablet")).time, { ms: 0, people: 0 });
  assert.deepEqual({ plays, completed, moves, ms, doneMs }, { plays: n(2, 3), completed: n(1, 1), moves: 203, ms: 118333, doneMs: 250000 }); // (200 + 400 + 10) / 3 and (100 + 250 + 5) / 3 seconds
  assert.ok(!JSON.stringify(d).includes("00000000-0000-4000")); // browser ids never leave the server
  assert.deepEqual((await s.read("days=7&device=phone")).players.map((p) => p.number), [1]);
  await s.send("start", 4, "phone"); // moves not in yet: a play, but not part of the averages
  const c = (await s.read()).puzzles.find((p) => p.name === "Coffee");
  assert.deepEqual([c.plays, c.moves, c.ms], [n(3, 4), 203, 118333]);
});

test("a game played over several days is one whole row, and one from before counting began still shows", async () => {
  const s = site(), add = (daysAgo, kind, who, moves, words) => { s.db.prepare("INSERT OR IGNORE INTO players (player) VALUES (?)").run(`00000000-0000-4000-8000-${String(who).padStart(12, "0")}`); const at = Date.now() - daysAgo * 864e5; s.db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words, moves, ms) VALUES (?, ?, ?, ?, 'phone', 'coffee', '', ?, ?, ?)").run(at, dayOf(at), kind, `00000000-0000-4000-8000-${String(who).padStart(12, "0")}`, words, moves, moves * 1000); };
  add(20, "start", 1, 0, 0); add(20, "progress", 1, 50, 3); add(1, "progress", 1, 30, 6); // began before this week, still going
  add(20, "start", 2, 0, 0); add(19, "finish", 2, 90, 0); add(1, "start", 2, 0, 0); add(1, "progress", 2, 7, 1); // an old game and a new one
  add(1, "progress", 3, 12, 2); // no start on record
  const rows = (d) => d.players.map((p) => [p.number, p.moves, p.words, p.finished]).sort();
  assert.deepEqual(rows(await s.read("days=7")), [[1, 80, 6, 0], [2, 7, 1, 0], [3, 12, 2, 0]]);
  assert.deepEqual(rows(await s.read()), [[1, 80, 6, 0], [2, 7, 1, 0], [2, 90, 0, 1], [3, 12, 2, 0]]);
});

test("the full list pages through every player exactly once", async () => {
  const s = site();
  for (let i = 1; i <= 130; i++) s.past(i % 5, "start", i, i % 2 ? "phone" : "desktop");
  const overview = await s.read(), one = await s.read("days=0&view=players"), two = await s.read("days=0&view=players&skip=100");
  assert.deepEqual([overview.players.length, overview.entries], [10, 130]);
  assert.deepEqual([one.players.length, two.players.length, two.entries], [100, 30, 130]);
  assert.equal(new Set([...one.players, ...two.players].map((p) => p.number)).size, 130);
  assert.deepEqual(one.players.slice(0, 10), overview.players);
  assert.equal((await s.read("days=0&view=players&device=phone")).entries, 65);
  assert.deepEqual((await site().read("days=0&view=players")).players, []);
  assert.equal((await s.read("days=0&view=players&skip=-1")).error, "Bad request");
});

test("each play shows the latest place it was played from, and nothing finer than a city", async () => {
  const s = site();
  const from = async (who, kind, cf) => { const r = new Request("https://x/events", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.9" }, body: JSON.stringify({ kind, player: `00000000-0000-4000-8000-00000000000${who}`, device: "phone", puzzle: "coffee", ...(kind === "progress" && { words: 1, moves: 5, ms: 5000 }) }) }); Object.defineProperty(r, "cf", { value: cf }); assert.equal((await worker.fetch(r, s.env)).status, 204); await new Promise((ok) => setTimeout(ok, 3)); };
  const JC = { city: "Jersey City", region: "New Jersey", regionCode: "NJ", country: "US", latitude: "40.7", postalCode: "07302" };
  await from(1, "start", JC); await from(1, "progress", { ...JC, city: "Boston", regionCode: "MA" }); await from(1, "progress", undefined); // moved, then unknown: keeps the last known
  await from(2, "start", { city: "Paris", region: "Ile-de-France", regionCode: "IDF", country: "FR" });
  await from(3, "start", { region: "Texas", regionCode: "TX", country: "US" }); // no city
  await from(4, "start", { country: "T1" }); // hidden by Tor
  await from(5, "start", { country: "JP" });
  const d = await s.read();
  assert.deepEqual(d.players.map((p) => [p.number, p.place]).sort(), [[1, "Boston, MA"], [2, "Paris, France"], [3, "Texas"], [4, ""], [5, "Japan"]]);
  assert.deepEqual(d.places, [{ place: "", people: 1, total: 1 }, { place: "Boston, MA", people: 1, total: 1 }, { place: "Japan", people: 1, total: 1 }, { place: "Paris, France", people: 1, total: 1 }, { place: "Texas", people: 1, total: 1 }]); // for the pie
  const area = (area, people, total) => ({ area, people, total }); // the same plays, by state in the US and country elsewhere
  assert.deepEqual(d.areas, [area("", 1, 1), area("France", 1, 1), area("Japan", 1, 1), area("Massachusetts", 1, 1), area("Texas", 1, 1)]);
  assert.ok(!/40\.7|07302|203\.0/.test(JSON.stringify([d, s.db.prepare("SELECT * FROM events").all()])));
});

test("Players and Locations: every one, added up by hand, in each order", async () => {
  const s = site(), id = (who) => `00000000-0000-4000-8000-${String(who).padStart(12, "0")}`; let at = Date.now() - 1e6;
  const add = (who, kind, puzzle, place, ms = 0, device = "phone", when = at++) => { s.db.prepare("INSERT OR IGNORE INTO players (player) VALUES (?)").run(id(who)); s.db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words, moves, ms, place) VALUES (?, ?, ?, ?, ?, ?, '', 1, ?, ?, ?)").run(when, dayOf(when), kind, id(who), device, puzzle, ms / 1000, ms, place); };
  // 1: longest, one puzzle, no finish. 2: two puzzles, one play each, one finish. 3: three quick plays, two finishes, two shares. 4: only looked.
  add(1, "start", "coffee", "Paris, France"); add(1, "progress", "coffee", "Paris, France", 900000);
  add(2, "start", "coffee", "Austin, TX"); add(2, "finish", "coffee", "Austin, TX", 200000); add(2, "start", "other", "Paris, France"); add(2, "progress", "other", "Paris, France", 100000);
  for (const done of [1, 1, 0]) { add(3, "start", "coffee", "Austin, TX", 0, "desktop"); add(3, done ? "finish" : "progress", "coffee", "Austin, TX", 50000, "desktop"); }
  add(3, "share", "coffee", "Austin, TX", 0, "desktop"); add(3, "share", "coffee", "Austin, TX", 0, "desktop"); add(4, "visit", "", "Rome, Italy");
  add(5, "start", "coffee", ""); add(5, "progress", "coffee", "", 5000000); // from before places were kept
  const get = (q) => { s.db.exec("DELETE FROM throttle"); return s.read(`days=0&${q}`); }, order = async (sort) => (await get(`view=people&sort=${sort}`)).rows.map((r) => r.number);
  assert.deepEqual([await order("time"), await order("puzzles"), await order("plays"), await order("finishes")], [[5, 1, 2, 3], [2, 5, 1, 3], [3, 2, 5, 1], [3, 2, 5, 1]]);
  const p = await get("view=people"), three = p.rows.find((r) => r.number === 3); assert.equal(p.entries, 4);
  assert.deepEqual(three, { number: 3, name: "No name 3", plays: n(1, 3), completed: n(1, 2), moves: 50, ms: 50000, doneMs: 50000, time: 150000, share: n(1, 2) });
  const places = async (sort) => (await get(`view=places&sort=${sort}`)).rows.map((r) => [r.place, r.time / 1000, r.plays.people, r.plays.total, r.completed.total, r.share.total]);
  const paris = ["Paris, France", 1000, 2, 2, 0, 0], austin = ["Austin, TX", 350, 2, 4, 3, 2], none = ["", 5000, 1, 1, 0, 0]; // "not recorded" is always last
  assert.deepEqual(await places("time"), [paris, austin, none]); assert.deepEqual(await places("plays"), [austin, paris, none]); assert.deepEqual(await places("finishes"), [austin, paris, none]);
  assert.deepEqual((await get("view=people&device=desktop")).rows.map((r) => r.number), [3]);
  // Puzzles: the same sums, for every released puzzle, with its number and level.
  const boards = async (q) => (await get(`view=puzzles${q}`)), all = await boards(""), sum = await get("");
  assert.equal(all.entries, sum.puzzles.length); assert.equal(all.rows[0].name, "Coffee"); assert.equal(all.rows.reduce((t, r) => t + r.time, 0) + 100000, sum.time.ms); // "other" was never released
  for (const r of all.rows) { const { stopped, start, finish, visit, plays, ...same } = sum.puzzles.find((x) => x.number === r.number), { time, fresh, onward, released, ...row } = r; assert.match(released, /^\d{4}-\d\d-\d\d$/); assert.deepEqual(row, { ...same, plays }); }
  for (const [sort, of] of [["time", (r) => r.time], ["puzzles", (r) => r.plays.people], ["plays", (r) => r.plays.total], ["finishes", (r) => r.completed.total]]) { const v = (await boards("&sort=" + sort)).rows.map(of); assert.deepEqual(v, v.slice().sort((x, y) => y - x), sort); }
  // Everyone starts somewhere once. 2 went on to "other"; 3 starting Coffee again is not another puzzle.
  const coffee = all.rows[0]; assert.deepEqual([coffee.fresh, coffee.onward], [4, 1]); assert.equal((await boards("&device=desktop")).rows[0].fresh, 1);
  { const v = (await boards("&sort=released")).rows.map((r) => r.number); assert.deepEqual(v, v.slice().sort((x, y) => y - x)); }
  for (const sort of ["fresh", "onward"]) { assert.equal((await boards("&sort=" + sort)).rows[0].name, "Coffee"); assert.equal((await get(`view=people&sort=${sort}`)).error, "Bad request"); }
  assert.equal((await boards("&skip=100")).rows.length, 0); assert.equal((await boards("&device=tablet")).rows[0].plays.total, 0); assert.equal((await boards("&sort=name")).error, "Bad request");
  // One person playing from two towns in a state is one person there. Georgia the state and Georgia the country stay apart.
  { const t = site(), at = (i, place) => t.db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words, moves, ms, place) VALUES (?, '2026-12-20', 'start', ?, 'phone', ?, '', 0, 1, 0, ?)").run(1e12 + i, `00000000-0000-4000-8000-00000000000${i % 3}`, "p" + i, place);
    ["Hoboken, NJ", "Atlanta, GA", "Tbilisi, Georgia", "Nutley, NJ"].forEach((x, i) => at(i, x));
    assert.deepEqual((await t.read("days=0")).areas, [{ area: "New Jersey", people: 1, total: 2 }, { area: "Georgia", people: 1, total: 1 }, { area: "Georgia (country)", people: 1, total: 1 }]); }
  const o = await get(""); assert.deepEqual(o.top, p.rows); assert.equal(o.topEntries, 4); assert.equal(p.rows.reduce((t, r) => t + r.time, 0), o.time.ms);
  assert.ok(!JSON.stringify([p, await get("view=places")]).includes("00000000-0000-4000"));
  for (const bad of ["view=people&sort=name", "view=places&sort=constructor", "view=people&skip=-1"]) assert.equal((await get(bad)).error, "Bad request");
  assert.equal((await s.call("/stats?view=people")).status, 401);
  const empty = await site().read("days=0&view=places"); assert.deepEqual([empty.entries, empty.rows], [0, []]);
  const big = site(); for (let i = 1; i <= 130; i++) big.past(1, "start", i, "phone"); const a = await big.read("days=0&view=people"), b = await big.read("days=0&view=people&skip=100");
  assert.equal(new Set([...a.rows, ...b.rows].map((r) => r.number)).size, 130); assert.equal(b.entries, 130); assert.equal((await big.read()).top.length, 10);
});

test("Instagram's and Facebook's many addresses each count as one source", async () => {
  const s = site();
  for (const [who, source] of [[1, "l.instagram.com"], [1, "instagram.com"], [2, "l.facebook.com"], [3, "m.facebook.com"], [4, "notfacebook.com"], [5, "www.google.com"]]) await s.send("visit", who, "phone", { source });
  assert.deepEqual((await s.read()).sources.map((x) => [x.source, x.people, x.total]).sort(), [["Facebook", 2, 2], ["Google", 1, 1], ["Instagram", 1, 2], ["notfacebook.com", 1, 1]]);
});

test("the QR code: scans, and only what people did after their first one", async () => {
  const s = site(), id = (w) => `00000000-0000-4000-8000-${String(w).padStart(12, "0")}`; let at = Date.now() - 1e6;
  const add = (who, kind, { ms = 0, source = "", device = "phone", when = at++ } = {}) => s.db.prepare("INSERT INTO events (at, day, kind, player, device, puzzle, source, words, moves, ms) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)").run(when, dayOf(when), kind, id(who), device, kind === "visit" ? "" : "coffee", source, ms / 1000, ms);
  assert.deepEqual((await s.read()).qr, { scans: n(0, 0), plays: n(0, 0), completed: n(0, 0), time: 0, last: null });
  add(1, "start"); add(1, "finish", { ms: 90000 }); // 1 finished a game before ever scanning
  add(1, "visit", { source: "card" }); add(1, "start"); add(1, "progress", { ms: 20000 }); add(1, "visit", { source: "card" });
  add(2, "visit", { source: "card", device: "desktop" }); add(2, "start", { device: "desktop" }); add(2, "finish", { ms: 60000, device: "desktop" }); // 2 finished
  add(3, "visit", { source: "card" }); const last = at - 1; // 3 only looked
  add(4, "visit", { source: "share" }); add(4, "start"); add(4, "finish", { ms: 5000 }); // 4 came another way
  assert.deepEqual((await s.read()).qr, { scans: n(3, 4), plays: n(2, 2), completed: n(1, 1), time: 80000, last });
  assert.deepEqual((await s.read("days=7&device=desktop")).qr.scans, n(1, 1));
  assert.deepEqual((await s.read()).sources.find((x) => x.source === "card"), { source: "card", people: 3, total: 4 });
});
