// The Workshop: building boards, saving drafts, releasing, and what players see. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import "../themes.js";
import "../palette.js";
import "../admin/builder.js";
import worker from "../server/worker.js";
import { solved } from "../server/rules.js";
import { MIN_LETTERS, forget } from "../server/workshop.js";

const B = globalThis.UW_BUILDER, P = globalThis.UW_PALETTE;
const FARM = "BARN CHICKEN COW DONKEY DUCK FARMER GOAT HAY HORSE PIG SHEEP TRACTOR".split(" ");
const LISTS = [FARM,
  "BEAN BREW CUP DRIP FOAM ICE LATTE MILK MOCHA MUG POT ROAST SIP".split(" "),
  "BEANS BREW COFFEE CREAM ESPRESSO FILTER ICE LATTE MILK MOCHA MUG ROAST SUGAR".split(" "),
  "BEANS BREW CAFFEINE COFFEE ESPRESSO FILTER ICE LATTE MILK MOCHA MUG ROAST SUGAR".split(" ")];

test("every board has 60 tiles, matches its level, starts with no word spelled, and can be solved", async () => {
  const levels = [];
  for (const words of LISTS) {
    const b = await B.build(words, { seconds: 60 }), puzzle = { size: 8, words, tiles: b.tiles, start: b.start };
    assert.equal(b.tiles.length, 60); assert.equal(b.start.length, 64);
    assert.equal(globalThis.UW_LEVEL(puzzle), B.levelOf(words)); levels.push(B.levelOf(words));
    assert.deepEqual(B.spelled([...b.start], words), []);
    assert.ok(solved(puzzle, b.solution));
  }
  assert.deepEqual(levels, ["Medium", "Easy", "Hard", "Extra hard"]);
});

test("levels and word rules follow the guide", () => {
  const level = (n) => B.levelOf(["A".repeat(n)]);
  assert.deepEqual([44, 45, 50, 51, 59, 60, 64, 65].map(level), ["", "Easy", "Easy", "Medium", "Medium", "Hard", "Hard", "Extra hard"]);
  assert.equal(MIN_LETTERS, B.MIN_LETTERS);
  assert.equal(B.levelOf(globalThis.UW_THEMES[0].words), "Medium");
  assert.equal(B.readWord("tractors", []).word, "TRACTORS"); assert.equal(B.readWord("tractors", []).error, undefined);
  for (const w of ["pepperoni", "ox", "c4t"]) assert.ok(B.readWord(w, []).error, w);
  assert.ok(B.readWord("cow", ["COW"]).error);
});

test("50 colors, each with something it works with, and every suggested fix works", () => {
  assert.equal(P.COLORS.length, 50); assert.equal(new Set(P.COLORS.map((c) => c.name)).size, 50);
  for (const a of P.COLORS) { assert.ok(P.COLORS.some((b) => P.works(a.code, b.code)), a.name); for (const b of P.COLORS) assert.ok(P.works(a.code, P.fix(a.code, b.code))); }
});

function site() {
  forget();
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  const prepare = (sql, args = []) => ({ bind: (...a) => prepare(sql, a), all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }), first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; }, run: async () => db.prepare(sql).run(...args) });
  const env = { STATS_PASSWORD: "test-only", DB: { prepare, batch: (l) => Promise.all(l.map((s) => s.all())) } };
  const raw = (path, init) => worker.fetch(new Request("https://x" + path, init), env);
  const call = async (path, init) => { const r = await raw(path, init); return { status: r.status, body: r.status === 204 ? null : await r.json() }; };
  let auth;
  const admin = async (body) => {
    auth ||= "Bearer " + (await call("/stats/login", { method: "POST", body: JSON.stringify({ password: "test-only" }) })).body.token;
    return call("/workshop", { method: body ? "POST" : "GET", headers: { authorization: auth }, ...(body && { body: JSON.stringify(body) }) });
  };
  const latest = async () => JSON.parse((await (await raw("/puzzles.js")).text()).replace(/^globalThis\.UW_LATEST=|;$/g, ""));
  return { db, env, raw, call, admin, latest, stats: async () => (await call("/stats?days=0", { headers: { authorization: auth } })).body };
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draft = async (n, more = {}) => ({ id: id(n), name: "Farm Animals", words: FARM, primary: "#f7dc83", secondary: "#1d4428", board: await B.build(FARM, { seconds: 60 }), ...more });

test("nobody gets in without signing in", async () => {
  const s = site();
  for (const init of [{}, { headers: { authorization: "Bearer 1.2" } }, { method: "POST", body: JSON.stringify({ action: "release", id: id(1) }) }]) assert.equal((await s.call("/workshop", init)).status, 401);
});

test("a new Workshop holds only Coffee, drafts save and come back, and drafts stay private", async () => {
  const s = site(), d = await draft(1);
  assert.deepEqual((await s.admin()).body.puzzles.map((p) => p.name), ["Coffee"]);
  assert.equal((await s.admin({ action: "save", puzzle: { ...d, name: "Fa", words: ["COW"], board: null } })).status, 200);
  assert.equal((await s.admin({ action: "save", puzzle: d })).status, 200);
  const back = (await s.admin()).body.puzzles.find((p) => p.id === id(1));
  assert.deepEqual([back.name, back.words, back.primary, back.board.start, back.released], ["Farm Animals", FARM, "#f7dc83", d.board.start, null]);
  assert.deepEqual(await s.latest(), []);
  assert.equal((await s.call("/scores?puzzle=farm-animals")).status, 404);
  assert.equal((await s.admin({ action: "delete", id: id(1) })).status, 200);
  assert.equal((await s.admin()).body.puzzles.length, 1);
});

test("bad drafts are refused", async () => {
  const s = site(), d = await draft(1);
  for (const more of [{ id: "x" }, { name: 5 }, { name: "x".repeat(25) }, { words: ["PEPPERONI"] }, { words: ["COW", "COW"] }, { words: ["c<w"] }, { primary: "red" }, { board: { start: "ABC", solution: [] } }]) assert.equal((await s.admin({ action: "save", puzzle: { ...d, ...more } })).status, 400, JSON.stringify(more).slice(0, 40));
});

test("only a finished, solvable draft can be released", async () => {
  const s = site(), d = await draft(1);
  for (const [n, more] of [{ name: " " }, { words: FARM.slice(0, 5) }, { secondary: d.primary }, { board: null }, { board: { ...d.board, solution: d.board.solution.slice(1) } }].entries()) {
    await s.admin({ action: "save", puzzle: { ...d, id: id(n + 10), ...more } });
    assert.equal((await s.admin({ action: "release", id: id(n + 10) })).status, 422, Object.keys(more)[0]);
  }
  assert.equal((await s.admin({ action: "release", id: id(99) })).status, 404);
  assert.deepEqual(await s.latest(), []);
});

test("a released puzzle reaches players without its solution, takes scores, and is locked for good", async () => {
  const s = site(), d = await draft(1);
  await s.admin({ action: "save", puzzle: d });
  const out = await s.admin({ action: "release", id: id(1) });
  assert.equal(out.status, 200); assert.ok(out.body.puzzle.released);
  const [p] = await s.latest();
  assert.deepEqual([p.id, p.name, p.primary, p.secondary, p.start, p.tiles.length, p.available], ["farm-animals", "Farm Animals", "#f7dc83", "#1d4428", d.board.start, 60, true]);
  assert.ok(!JSON.stringify([p, out.body, (await s.admin()).body]).includes("solution"));
  const game = { puzzle: p.id, player: id(5), name: "Ann", ms: 6e5, moves: d.board.solution };
  for (const kind of ["visit", "start", "finish"]) assert.equal((await s.call("/events", { method: "POST", body: JSON.stringify({ kind, player: id(5), device: "phone", puzzle: p.id }) })).status, 204);
  assert.equal((await s.call("/finishes", { method: "POST", body: JSON.stringify(game) })).body.average.count, 1);
  assert.equal((await s.call("/scores", { method: "POST", body: JSON.stringify(game) })).body.rank, 1);
  assert.equal((await s.call("/scores?puzzle=farm-animals")).body.top[0].name, "Ann");
  assert.deepEqual((await s.stats()).puzzles.map((x) => [x.number, x.name, x.start.people]), [[2, "Farm Animals", 1], [1, "Coffee", 0]]);
  assert.equal((await s.admin({ action: "save", puzzle: { ...d, words: d.words.slice(1) } })).status, 409);
  assert.equal((await s.admin({ action: "release", id: id(1) })).status, 409);
  await s.admin({ action: "delete", id: id(1) });
  assert.equal((await s.latest()).length, 1);
});

test("new releases get a fresh board every game; ones already out keep theirs", async () => {
  const s = site(); await s.admin({ action: "save", puzzle: await draft(1) }); await s.admin({ action: "release", id: id(1) });
  s.db.prepare("INSERT INTO puzzles (id, slug, updated, released, body) SELECT ?, 'older', updated, released - 1, json_remove(json_set(body, '$.name', 'Older'), '$.mix') FROM puzzles").run(id(2)); forget();
  assert.deepEqual((await s.latest()).map((p) => [p.id, p.mix]), [["older", undefined], ["farm-animals", true]]);
  const old = (await s.latest())[0], other = globalThis.UW_BOARDS.deal({ ...old, mix: true });
  assert.equal(globalThis.UW_BOARDS.deal(old), old.start);
  assert.equal((await s.call("/finishes", { method: "POST", body: JSON.stringify({ puzzle: "older", player: id(5), ms: 6e5, start: other, moves: [[0, 1]] }) })).status, 422);
});

test("words spelled, over every puzzle together, counts every play", async () => {
  const s = site(); await s.admin({ action: "save", puzzle: await draft(1) }); await s.admin({ action: "release", id: id(1) });
  const ev = (who, puzzle, kind, words = 0) => s.call("/events", { method: "POST", body: JSON.stringify({ kind, player: id(who), device: "phone", puzzle, words, moves: 5, ms: 5000 }) });
  await ev(1, "coffee", "start"); await ev(1, "coffee", "progress", 4); await ev(1, "farm-animals", "start"); await ev(1, "farm-animals", "finish"); // finished one of two
  await ev(2, "coffee", "start"); await ev(2, "coffee", "progress", 2); await ev(2, "farm-animals", "start"); await ev(2, "farm-animals", "progress", 7); // two plays, neither finished
  await ev(3, "coffee", "start");
  const d = await s.stats(), at = (list) => Object.fromEntries(list.map((c, i) => [i, c]).filter((x) => x[1]));
  assert.deepEqual(at(d.stopped), { 0: 1, 2: 1, 4: 1, 7: 1, 12: 1 }); // the longer puzzle has 12 words, so 12 is finished
  assert.deepEqual(d.puzzles.map((p) => [p.name, at(p.stopped)]), [["Farm Animals", { 7: 1, 12: 1 }], ["Coffee", { 0: 1, 2: 1, 4: 1 }]]);
});

test("two puzzles with the same theme get their own links, in release order", async () => {
  const s = site();
  for (const [n, name] of [[1, "Farm Animals"], [2, "Farm animals!"], [3, "Coffee"]]) { await s.admin({ action: "save", puzzle: await draft(n, { name }) }); assert.equal((await s.admin({ action: "release", id: id(n) })).status, 200); }
  assert.deepEqual(new Set((await s.latest()).map((p) => p.id)), new Set(["farm-animals", "farm-animals-2", "coffee-2"]));
});

test("an apostrophe leaves no gap in a puzzle's link", async () => {
  const s = site(); let n = 1;
  for (const name of ["New Year's Eve", "Valentine\u2019s Day", "Caf\u00e9"]) { await s.admin({ action: "save", puzzle: await draft(n, { name }) }); assert.equal((await s.admin({ action: "release", id: id(n++) })).status, 200); }
  assert.deepEqual(new Set((await s.latest()).map((p) => p.id)), new Set(["new-years-eve", "valentines-day", "cafe"]));
});

test("if the database is down, the site still opens", async () => {
  const s = site(); s.env.DB.prepare = () => { throw new Error("down"); };
  const r = await s.raw("/puzzles.js");
  assert.equal(r.status, 200); assert.equal(await r.text(), ""); assert.equal(r.headers.get("cache-control"), "no-store");
});

async function withFarm() {
  const s = site(), d = await draft(1); await s.admin({ action: "save", puzzle: d }); await s.admin({ action: "release", id: id(1) });
  const post = async (path, who, ms, more, status = 200) => { const r = await s.call(path, { method: "POST", body: JSON.stringify({ puzzle: "farm-animals", player: id(who), ms, moves: d.board.solution, ...more }) }); assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
  const list = async (query = "") => (await s.call("/scores?puzzle=farm-animals" + query)).body;
  return { s, post, list, rows: async () => (await list()).top.map((x) => [x.rank, x.name, x.ms]) };
}
test("every finish is on the leaderboard, also by the same person, and the average matches the list", async () => {
  const { post, list, rows } = await withFarm(), brief = ({ rank, name, average }) => [rank, name, average.count, average.ms];
  assert.deepEqual(brief(await post("/finishes", 1, 600000)), [1, null, 1, 600000]);
  assert.deepEqual(brief(await post("/finishes", 2, 800000)), [2, null, 2, 700000]);
  assert.deepEqual(brief(await post("/finishes", 1, 700000)), [2, null, 3, 700000]); // the same person again, slower: another row
  assert.deepEqual(brief(await post("/finishes", 1, 700000)), [2, null, 3, 700000]); // the same finish sent twice: still one
  assert.deepEqual(await rows(), [[1, "No name 1", 600000], [2, "No name 1", 700000], [3, "No name 2", 800000]]);
  const { top, average, count } = await list();
  assert.equal(count, 3); assert.equal(average.ms, top.reduce((n, x) => n + x.ms, 0) / 3);
});
test("a name goes on all of a player's finishes, on every puzzle, and on the next ones", async () => {
  const { s, post, list, rows } = await withFarm();
  await post("/finishes", 1, 600000); await post("/finishes", 1, 700000); await post("/finishes", 2, 800000);
  s.db.prepare("INSERT INTO wins (puzzle, player, name, ms, moves, at) VALUES ('coffee', ?, 'No name 1', 5, 5, 5)").run(id(1));
  assert.deepEqual((await list("&player=" + id(1))).me, { name: null, listed: "No name 1" }); assert.equal((await list("&player=" + id(9))).me, null); assert.equal((await list()).me, null);
  assert.deepEqual(await post("/name", 1, 0, { name: "  Ann " }), { name: "Ann" });
  assert.deepEqual(await rows(), [[1, "Ann", 600000], [2, "Ann", 700000], [3, "No name 2", 800000]]);
  assert.equal((await s.call("/scores?puzzle=coffee")).body.top[0].name, "Ann");
  assert.equal((await post("/finishes", 1, 500000)).name, "Ann"); // already known
  assert.equal((await post("/scores", 2, 800000, { name: "Bo" })).name, "Bo"); // how pages opened before this update add a name
  assert.deepEqual((await rows()).map((r) => r[1]), ["Ann", "Ann", "Ann", "Bo"]);
  for (const name of ["", "x".repeat(21), "sh1t", "No name 7", "no name", "Player 2"]) await post("/name", 1, 0, { name }, 422);
  await post("/name", 1, 0, { name: "Al", player: "x" }, 400);
  assert.ok(!JSON.stringify(await list("&player=" + id(1))).includes(id(1))); // player ids stay on the server
});
test("unnamed players keep their own number, and the stats page shows the same names as the leaderboard", async () => {
  const { s, post, rows } = await withFarm(), names = async () => (await rows()).map((r) => r[1]);
  for (const who of [1, 2, 3, 4]) await s.call("/events", { method: "POST", body: JSON.stringify({ kind: "start", player: id(who), device: "phone", puzzle: "farm-animals" }) });
  assert.equal((await post("/finishes", 1, 600000)).listed, "No name 1");
  await post("/finishes", 2, 700000); await post("/finishes", 3, 800000);
  await post("/name", 1, 0, { name: "Ann" });
  assert.deepEqual(await names(), ["Ann", "No name 2", "No name 3"]); // nobody else's number moved
  assert.equal((await post("/finishes", 2, 900000)).listed, "No name 2"); // the same person again
  await s.admin(); const d = await s.stats(), label = (x) => x.name;
  assert.deepEqual(d.players.map(label).sort(), ["Ann", "No name 2", "No name 3", "No name 4"]); // 4 has played but not finished
  assert.deepEqual(d.top.map(label).sort(), ["Ann", "No name 2", "No name 3", "No name 4"]);
});
test("when two finishes show the same time, fewer moves ranks first", async () => {
  const { s, post, list } = await withFarm(), add = (who, ms, moves) => s.db.prepare("INSERT INTO wins (puzzle, player, name, ms, moves, at) VALUES ('farm-animals', ?, ?, ?, ?, 5)").run(id(who), "P" + who, ms, moves);
  add(1, 255004, 379); add(2, 255154, 293); add(3, 254999, 900); add(4, 256000, 10); // 4:15, 4:15, 4:14, 4:16
  assert.deepEqual((await list()).top.map((x) => x.name), ["P3", "P2", "P1", "P4"]);
  // The rank in the finish pop-up is the place on the list, also when tied on time.
  const moves = (await draft(1)).board.solution.length; add(5, 600000, moves + 1); add(6, 600900, moves - 1);
  const r = await post("/finishes", 7, 600500); assert.equal(r.rank, 6); assert.deepEqual(r.top.slice(4).map((x) => x.name), ["P6", r.listed, "P5"]);
});
test("a long leaderboard comes 100 at a time, each finish once", async () => {
  const { s, list } = await withFarm();
  for (let i = 0; i < 250; i++) s.db.prepare("INSERT INTO wins (puzzle, player, name, ms, moves, at) VALUES ('farm-animals', ?, 'No name', ?, 5, 5)").run(id(i % 7), 1000 + (i % 50));
  const n = (await list()).count, all = [...(await list()).top, ...(await list("&skip=100")).top, ...(await list("&skip=200")).top];
  assert.equal(all.length, n); assert.deepEqual(all.map((x) => x.rank), all.map((_, i) => i + 1)); assert.deepEqual((await list("&skip=-5")).top[0].rank, 1);
});

test("the picture in link previews wears the newest released puzzle's colors", async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => new Response("", { status: 404 });
  const s = site(), hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  // Reads the colors out of the file, checking every part's checksum on the way as picture readers do.
  const look = async () => {
    const r = await s.raw("/og.png"), png = Buffer.from(await r.arrayBuffer()); let colors;
    assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/png"); assert.equal(png.toString("latin1", 1, 4), "PNG");
    for (let at = 8; at < png.length;) { const n = png.readUInt32BE(at); assert.equal(png.readUInt32BE(at + 8 + n), crc32(png.subarray(at + 4, at + 8 + n))); if (png.toString("latin1", at + 4, at + 8) === "PLTE") colors = [...png.subarray(at + 8, at + 8 + n)]; at += 12 + n; }
    return [colors.slice(0, 3), colors.slice(-3)];
  };
  const sent = (await s.raw("/og.png")).status; // before the file can be reached
  globalThis.fetch = async (u) => { assert.equal(u, "https://unpuzzlingwords.com/og-base.png"); return new Response(readFileSync(new URL("../og-base.png", import.meta.url))); };
  assert.equal(sent, 302);
  assert.deepEqual(await look(), [hex("#d4a24c"), hex("#2c1308")]);
  await s.admin({ action: "save", puzzle: await draft(1, { primary: "#ffffff", secondary: "#18702f" }) });
  assert.deepEqual(await look(), [hex("#d4a24c"), hex("#2c1308")]); // a draft changes nothing
  await s.admin({ action: "release", id: id(1) });
  assert.deepEqual(await look(), [hex("#ffffff"), hex("#18702f")]);
  assert.equal((await s.raw("/og.png", { method: "HEAD" })).status, 200);
});

const NYE = "MIDNIGHT TOAST BUBBLY BALLOON SPARKLE KISS MUSIC PARTY".split(" ");
test("any shared letters the words allow can be chosen, and every board made can be won", async () => {
  const coffee = globalThis.UW_THEMES[0];
  assert.deepEqual(B.sharedLetters(coffee.words, coffee.start), ["E", "E", "C"]); assert.deepEqual(B.spareLetters(coffee.words, coffee.start).length, 60 - (58 - 3));
  assert.deepEqual(B.canShare(["BALL", "BALLOON", "SKY"]), { A: 1, B: 1, L: 2 });
  assert.deepEqual([NYE, FARM, LISTS[2], LISTS[3]].map((w) => B.sharedLimits(w)[0]), [0, 0, 4, 7]);
  assert.deepEqual([NYE, FARM, LISTS[2], LISTS[3]].map(B.adviceFor), [[0, 1], [2, 3], [4, 5], [6, Infinity]]);
  for (const [words, must, short] of [[NYE, [], 0], [NYE, ["B"], 1], [NYE, ["L", "L", "I"], 3], [NYE, ["S"], 4], [FARM, [], 0], [FARM, ["C", "K", "E", "R", "O"], 5], [LISTS[2], ["M"], 6]]) {
    const b = await B.build(words, { must, short, seconds: 60 }), puzzle = { size: 8, words, tiles: b.tiles, start: b.start }, got = B.sharedLetters(words, b.start);
    assert.equal(got.length, short); for (const c of must) { const i = got.indexOf(c); assert.ok(i >= 0, c); got.splice(i, 1); }
    assert.equal(B.spareLetters(words, b.start).length, 60 - B.letters(words) + short);
    assert.equal(globalThis.UW_LEVEL(puzzle), B.levelOf(words)); // sharing never changes the level
    assert.equal(b.tiles.length, 60); assert.equal(B.problem(words, b), ""); assert.ok(solved(puzzle, b.solution));
  }
});
test("a board that can't be won is caught in the Workshop, and the server won't release it", async () => {
  const good = await B.build(NYE, { short: 1, seconds: 60 }), s = site(), moves = good.solution;
  const wrong = [{ ...good, solution: [] }, { ...good, solution: moves.slice(0, moves.length >> 1) }, { ...good, solution: [[0, 63], ...moves] }, { ...good, start: good.start.replaceAll("D", "Q") }, { ...good, start: good.start.replace(".", "A") }];
  for (const [k, board] of [good, ...wrong].entries()) {
    assert.equal(!B.problem(NYE, board), k === 0, String(k));
    const n = k + 1; await s.admin({ action: "save", puzzle: await draft(n, { name: `New Year ${n}`, words: NYE, board: { start: board.start, solution: board.solution } }) });
    assert.equal((await s.admin({ action: "release", id: id(n) })).status, k ? 422 : 200, String(k));
  }
});

test("a word hidden inside another, forward or backward, can't be added or released", async () => {
  for (const [w, list, no] of [["BALL", ["BALLOON"], 1], ["BALLOON", ["BALL"], 1], ["POTS", ["STOP"], 1], ["TAR", ["GUITARS", "RATS"], 1], ["LAB", ["BALLOON"], 1], ["BELL", ["BALLOON"], 0], ["TOAST", ["COAST"], 0]]) assert.equal(!!B.readWord(w, list).error, !!no, w);
  assert.match(B.readWord("ball", ["BALLOON"]).error, /BALL is inside BALLOON/); assert.match(B.readWord("lab", ["BALLOON"]).error, /inside BALLOON backward/);
  for (const t of globalThis.UW_THEMES) assert.equal(B.hidden(t.words), null);
  assert.equal(B.hidden("CAROL COOKIE SANTA ELF SLEIGH TREE GIFT JOY TOY WREATH".split(" ")), null);
  const s = site(), words = NYE.map((w) => (w === "TOAST" ? "BALL" : w)), board = await B.build(words, { seconds: 60 });
  assert.deepEqual(B.hidden(words), ["BALL", "BALLOON"]); assert.equal(B.problem(words, board), "");
  await s.admin({ action: "save", puzzle: await draft(1, { words, board: { start: board.start, solution: board.solution } }) });
  const r = await s.admin({ action: "release", id: id(1) }); assert.equal(r.status, 422); assert.match(r.body.error, /hidden inside another/);
});

const NOISE = "BOOM BOING SPLOOSH WHOOSH ZOOM OINK HONK CROAK KNOCK GONG PLOP".split(" ");
const total = (tiles) => Object.values(tiles).reduce((a, b) => a + b, 0);
test("a board is made with exactly the letters asked for, and it can be won", async () => {
  assert.equal(B.levelOf(NOISE), "Medium");
  const some = await B.build(NOISE, { set: { O: 19 }, seconds: 60 });
  assert.equal(B.tilesOf(some.start).O, 19); assert.equal(B.problem(NOISE, some), "");
  const tiles = { ...B.tilesOf(some.start) }; // a Q in, and one of the letters there are most spare of out
  const spare = B.spareLetters(NOISE, some.start).find((c) => c !== "O"); tiles.Q = 1; tiles[spare]--; assert.equal(total(tiles), 60);
  const all = Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => [c, tiles[c] || 0])), exact = await B.build(NOISE, { set: all, seconds: 60 });
  assert.deepEqual(B.tilesOf(exact.start), Object.fromEntries(Object.entries(tiles))); assert.equal(B.problem(NOISE, exact), "");
  assert.ok(solved({ size: 8, words: NOISE, tiles: exact.tiles, start: exact.start }, exact.solution));
  assert.equal(B.fewest(NOISE, "K"), 2); // KNOCK needs both
  assert.equal(await B.build(NOISE, { set: { ...all, O: 1 }, seconds: 1 }), null); // SPLOOSH needs two
});

test("simulating tells an easy board from a hard one", async () => {
  const coffee = globalThis.UW_THEMES[0], easy = await B.build(NYE, { short: 0, seconds: 60 }), a = await B.simulate(NYE, easy.start), b = await B.simulate(coffee.words, coffee.start, { seconds: 30 });
  assert.equal(B.playsLike(a.effort), "Easy"); assert.equal(B.playsLike(b.effort), "Medium"); assert.ok(a.solved && b.solved);
  assert.equal(B.placeOf(0), 0); assert.equal(B.placeOf(99), 4); assert.ok(B.placeOf(a.effort) < 1 && B.placeOf(b.effort) > 1 && B.placeOf(b.effort) < 2);
  assert.equal(await B.simulate(NYE, easy.start, { stop: () => true }), null);
});

test("the letters chosen by hand are kept with the draft and never reach players", async () => {
  const s = site(), d = await draft(1);
  assert.equal((await s.admin({ action: "save", puzzle: { ...d, set: { O: 14, Q: 0 } } })).status, 200);
  assert.ok((await s.admin()).body.puzzles.some((p) => p.set?.O === 14));
  for (const set of [{ o: 1 }, { O: -1 }, { O: 1.5 }, { O: "1" }, { O: 61 }, { OO: 1 }]) assert.equal((await s.admin({ action: "save", puzzle: { ...d, set } })).status, 400);
  assert.equal((await s.admin({ action: "release", id: d.id })).status, 200);
  assert.ok(!("set" in (await s.latest())[0]));
});

test("no two parts of the admin page share a style name by accident", () => {
  const css = readFileSync(new URL("../admin/index.html", import.meta.url), "utf8").match(/<style>([\s\S]*?)<\/style>/)[1].replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""), seen = {};
  for (const [, name] of css.matchAll(/(?:^|[}\n])\s*(\.[\w-]+) \{/g)) seen[name] = (seen[name] || 0) + 1;
  assert.ok(seen[".w-totals"]); assert.deepEqual(Object.keys(seen).filter((n) => seen[n] > 1), []);
  assert.ok(!/(?:^|[}\n])\s*\.sums \{/.test(css)); // the tables stay tables
});
