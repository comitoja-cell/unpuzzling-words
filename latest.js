/* Unpuzzling Words — adds the puzzles released from the Workshop to the ones in themes.js, then paints the page
   in the newest one's colors before anything shows. Runs in <head>, after the score server's /puzzles.js.
   If the server can't be reached, it uses the list from the last visit; with neither, the site still has Coffee.
   Inside the Workshop's test window it loads only the draft being tested (passed in the window's name). */
(() => {
  "use strict";
  const KEY = "uw.puzzles", str = (x, re) => typeof x === "string" && re.test(x);
  const fine = (p) => p && str(p.id, /^[a-z0-9-]{1,60}$/) && str(p.name, /\S/) && str(p.primary, /^#[0-9a-f]{6}$/) && str(p.secondary, /^#[0-9a-f]{6}$/) &&
    str(p.start, /^[A-Z.]{64}$/) && str(p.tiles, /^[A-Z]{60}$/) && Array.isArray(p.words) && p.words.length > 0 && p.words.every((w) => str(w, /^[A-Z]{3,8}$/));
  const TEST = "uw-test:";
  let draft = null;
  if (window.parent !== window && window.name.startsWith(TEST)) { try { draft = JSON.parse(window.name.slice(TEST.length)); } catch (e) { /* not a draft */ } }
  if (fine(draft)) {
    globalThis.UW_TESTING = true; globalThis.UW_THEMES = [draft];
  } else {
    let list = globalThis.UW_LATEST;
    if (Array.isArray(list)) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* storage unavailable */ } }
    else { try { list = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* nothing saved */ } }
    if (Array.isArray(list)) for (const p of list) if (fine(p) && !globalThis.UW_THEMES.some((t) => t.id === p.id)) globalThis.UW_THEMES.push(p);
  }
  globalThis.UW_PALETTE.paint(globalThis.UW_THEMES.filter((t) => t.available).at(-1));
})();
