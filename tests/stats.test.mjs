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
