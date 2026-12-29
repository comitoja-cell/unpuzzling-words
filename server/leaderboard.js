/* Unpuzzling Words — the leaderboard: every finish of every puzzle, by anyone, as many times as they like.

   A name belongs to a player (one browser), so adding or changing it renames all of their finishes, and their
   next ones start out under it. Until then they're "No name 1", "No name 2" and so on: everyone gets a number
   with their first play (the players table) and keeps it. The stats page shows the same names. Player ids never leave the server. */

export const PAGE = 100, NO_NAME = "No name";
const shown = (name) => (/^No name( \d+)?$/.test(name) ? null : name); // null: not named yet

// Times count in whole seconds, as everyone sees them, so finishes that show the same time are a tie. Fewest moves wins it (Jake).
/** One page of a puzzle's finishes, fastest first, then fewest moves, with the average over all of them. */
export async function board(env, puzzle, player, skip = 0) {
  const [rows, all, me] = (await env.DB.batch([
    env.DB.prepare("SELECT name, ms, moves, at FROM wins WHERE puzzle = ?1 ORDER BY ms / 1000, moves, ms, at, id LIMIT ?2 OFFSET ?3").bind(puzzle, PAGE, skip),
    env.DB.prepare("SELECT COUNT(*) AS n, AVG(ms) AS ms, AVG(moves) AS moves FROM wins WHERE puzzle = ?1").bind(puzzle),
    env.DB.prepare("SELECT name FROM wins WHERE puzzle = ?1 AND player = ?2 LIMIT 1").bind(puzzle, player || "")
  ])).map((r) => r.results);
  const a = all[0];
  return {
    top: rows.map((r, i) => ({ rank: skip + i + 1, ...r })), count: a.n,
    average: a.n ? { count: a.n, ms: Math.round(a.ms), moves: Math.round(a.moves) } : { count: 0 },
    me: me.length ? { name: shown(me[0].name), listed: me[0].name } : null // whether the player asking is on this board, and as whom
  };
}

/** Gives a player the next "No name" number, once. */
export const numbered = (env, player) => env.DB.prepare("INSERT OR IGNORE INTO players (player) VALUES (?1)").bind(player);

/** Adds a verified finish and says where it stands. The same finish sent twice counts once. */
export async function finish(env, { puzzle, player, ms, moves }, name, now = Date.now()) {
  await numbered(env, player).run();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO wins (puzzle, player, name, ms, moves, at) VALUES (?1, ?2,
       COALESCE((SELECT name FROM wins WHERE player = ?2 ORDER BY id DESC LIMIT 1),
         '${NO_NAME} ' || (SELECT number FROM players WHERE player = ?2)), ?3, ?4, ?5)`
  ).bind(puzzle, player, ms, moves, now).run();
  if (name) await rename(env, player, name);
  const mine = await env.DB.prepare("SELECT id, name, at FROM wins WHERE puzzle = ?1 AND player = ?2 AND ms = ?3 AND moves = ?4").bind(puzzle, player, ms, moves).first();
  const { ahead } = await env.DB.prepare("SELECT COUNT(*) AS ahead FROM wins WHERE puzzle = ?1 AND (ms / 1000, moves, ms, at, id) < (?6, ?3, ?2, ?4, ?5)").bind(puzzle, ms, moves, mine.at, mine.id, Math.floor(ms / 1000)).first();
  return { ...(await board(env, puzzle, player)), rank: ahead + 1, best: true, name: shown(mine.name), listed: mine.name }; // best: only pages opened before every finish counted look at it
}

/** Puts a player's name on all of their finishes. */
export const rename = (env, player, name) => env.DB.prepare("UPDATE wins SET name = ?2 WHERE player = ?1").bind(player, name).run();
