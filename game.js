/* Unpuzzling Words — game logic
   Model: an N×N board holding letter tiles and a few empty spaces. Every puzzle starts from the
   same fixed board (themes.js), so times can be compared on the shared leaderboard.
   Controls are letter-first: a cursor sits on a tile. Arrow keys move the cursor across tiles;
   pressing toward an empty space slides the cursor's tile into it. Typing a letter jumps the
   cursor to the next tile with that letter; Tab cycles through tiles that can move right now.
   Views are picked by the URL hash: home (none), #play, #play-<id>, #unpuzzles, #leaderboard.
   Nothing here trusts localStorage: anything read back is checked before it is used. */

(() => {
  "use strict";

  const THEMES = window.UW_THEMES;
  // Test play from the Workshop: one draft, nothing saved, counted or sent, no menu and no leaderboard.
  const TESTING = window.UW_TESTING === true;
  document.body.classList.toggle("testing", TESTING);
  const $ = (id) => document.getElementById(id);
  const boardEl = $("board");
  const DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
  const KEY_DIRS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

  // Puzzles that are out, oldest first. Play on the home screen opens the newest one.
  const RELEASED = THEMES.filter((t) => t.available), CURRENT = RELEASED[RELEASED.length - 1];
  const dayName = (d) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const releasedOn = (t) => `Released ${dayName(new Date(t.released + "T00:00:00Z"))}`;

  // The level pill: same look on the game and in the list, one color per level (styles.css, .level).
  const showLevel = (el, t) => { el.className = "level"; el.dataset.level = el.textContent = UW_LEVEL(t); };
  // "67 letters in 13 words": the letters in the word list, not the tiles on the board (always 60).
  const wordsText = (t) => `${t.words.join("").length} letters in ${t.words.length} words`;

  // Touch screens (phones, tablets) get touch instructions; anything with a mouse or trackpad gets keyboard ones.
  const touchScreen = matchMedia("(hover: none) and (pointer: coarse)");
  const applyDevice = () => document.body.classList.toggle("touch", touchScreen.matches);
  applyDevice();
  touchScreen.addEventListener?.("change", applyDevice);

  /* ---------- persistence (per-browser conveniences only) ---------- */
  const SETTINGS_KEY = "uw.settings";
  const settings = { hints: true, sound: true };
  { const s = readJSON(SETTINGS_KEY); if (s && typeof s === "object") for (const k in settings) if (typeof s[k] === "boolean") settings[k] = s[k]; }
  function readJSON(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }
  function writeJSON(key, val) { if (TESTING) return; try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage unavailable */ } }
  const saveSettings = () => writeJSON(SETTINGS_KEY, settings);

  /* ---------- leaderboard: every finish of every puzzle, by anyone ----------
     Kept on the score server (server/), which replays each game's moves before accepting it. A name belongs
     to the player (this browser), so it goes on all of their finishes; until then they're "No name 1" and so on. */
  const API = TESTING ? "" : globalThis.UW_API || "";
  // A random id for this browser, so the leaderboard keeps one row (its best time) per player.
  const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  let playerId = readJSON("uw.player");
  if (typeof playerId !== "string" || !ID_RE.test(playerId)) {
    playerId = "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
    writeJSON("uw.player", playerId);
  }
  const board = {
    // A dropped connection or a server hiccup gets two more tries. That's safe for finishes too: the server counts the same one once.
    async call(path, init, tries = 3) {
      try { return await board.once(path, init); }
      catch (e) {
        if (tries < 2 || e.name === "AbortError" || (e.status && e.status < 500)) throw e;
        await new Promise((ok) => setTimeout(ok, tries === 3 ? 600 : 2000));
        return board.call(path, init, tries - 1);
      }
    },
    async once(path, init) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
      try {
        const res = await fetch(API + path, { ...init, signal: ctl.signal });
        const body = await res.json(); // a non-JSON reply (e.g. an outage page) throws: shown as a connection problem
        if (!res.ok) throw Object.assign(new Error(body.error || "Something went wrong. Try again."), { shown: true, status: res.status });
        return body;
      } finally { clearTimeout(t); }
    },
    // One page of a puzzle's finishes: { top, count, average, me }. Without a server (test play) there's no leaderboard.
    async page(id, skip = 0) {
      return API ? board.call(`/scores?puzzle=${encodeURIComponent(id)}&player=${playerId}&skip=${skip}`) : { top: [], count: 0, average: null, me: null };
    },
    post: (path, body) => board.call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ player: playerId, ...body }) }),
    // Puts a finished game on the leaderboard, under the player's name if they've ever given one. Returns { rank, name, average, … }.
    finish: (id, entry) => (API ? board.post("/finishes", { puzzle: id, ...entry }) : Promise.resolve({ rank: 1, name: null, average: null })),
    add: (id, entry) => board.post("/scores", { puzzle: id, ...entry }),
    // Names all of this player's finishes, on every puzzle.
    async rename(name) { const r = await board.post("/name", { name }); writeJSON("uw.name", r.name); return r.name; }
  };

  // A finish is kept in this browser until the leaderboard has it. Any left over from last time are sent when the game opens.
  const unsent = {
    all: () => { const l = readJSON("uw.unsent"); return Array.isArray(l) ? l : []; },
    keep(f) { writeJSON("uw.unsent", [...unsent.all(), f].slice(-10)); },
    drop(f) { const l = unsent.all(); if (l.length) writeJSON("uw.unsent", l.filter((x) => !(x && x.puzzle === f.puzzle && x.ms === f.ms && x.moves?.length === f.moves.length))); },
    // Done with it once it's saved, or if the server will never take it (but not when it's only busy).
    send: (f) => board.finish(f.puzzle, { ms: f.ms, start: f.start, moves: f.moves }).then((r) => { unsent.drop(f); return r; }, (e) => { if (e.status >= 400 && e.status < 500 && e.status !== 429) unsent.drop(f); throw e; }),
    flush() { if (API) unsent.all().forEach((f) => { if (f && Array.isArray(f.moves)) unsent.send(f).catch(() => {}); }); }
  };
  unsent.flush(); addEventListener("online", unsent.flush);

  /* ---------- visitor counts (stats/index.html): visit, start, progress, finish, share ----------
     Sends the random browser id, the kind of device, the puzzle and the most words spelled so far. No names, nothing typed.
     Never gets in the way: failures are ignored. "Don't count this browser" on the stats page turns it off. */
  const VISIT_GAP = 30 * 60000; // back after this long away counts as a new visit
  const device = (() => {
    const ua = navigator.userAgent, side = Math.min(screen.width, screen.height);
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "tablet"; // iPads say they're Macs
    if (/iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua))) return "phone";
    if (/Android/.test(ua) || touchScreen.matches) return side >= 600 ? "tablet" : "phone";
    return "desktop";
  })();
  // Where this visit came from: a shared result's link (?from=share), an email of ours (?from=email&e=<code>), a business card (?from=card), or the site that linked here.
  let source = "";
  try { const h = new URL(document.referrer).hostname.toLowerCase(); if (h !== location.hostname) source = h; } catch (e) { /* no referrer */ }
  const asked = new URLSearchParams(location.search), via = asked.get("via"); // via: added when http moved to https (index.html)
  if (via && !source && /^[a-z0-9.-]{1,80}$/i.test(via)) source = via.toLowerCase();
  const from = asked.get("from"); if (["share", "email", "card"].includes(from)) source = from;
  if (from === "email" && asked.get("e") && API && !navigator.webdriver) // tells the admin page who opened which email
    fetch(API + "/click", { method: "POST", keepalive: true, headers: { "content-type": "text/plain" }, body: JSON.stringify({ code: asked.get("e") }) }).catch(() => {});
  // Our emails only go to people who have joined, so a browser that opens one is never asked for an email.
  if (from === "email" && /^[0-9a-f]{24}$/.test(asked.get("e") || "")) writeJSON("uw.mail", true);
  if (via || ["share", "email", "card"].includes(source)) {
    try { window.history.replaceState(null, "", location.pathname + location.hash); } catch (e) { /* the tag just stays in the address */ }
  }
  function track(kind, puzzle, { words, moves, ms } = {}) {
    if (!API || navigator.webdriver || readJSON("uw.nocount") === true) return;
    const url = API + "/events", body = JSON.stringify({ kind, puzzle, words, moves, ms, source, player: playerId, device });
    // Progress is often sent as the page closes, when only a beacon is sure to get out.
    if (kind === "progress" && navigator.sendBeacon?.(url, body)) return;
    fetch(url, { method: "POST", keepalive: true, headers: { "content-type": "text/plain" }, body }).catch(() => {}); // text/plain needs no permission check first
  }
  function noteVisit() {
    if (document.visibilityState === "hidden") return;
    const seen = readJSON("uw.seen"), now = Date.now();
    if (!(typeof seen === "number" && now - seen < VISIT_GAP)) track("visit");
    source = ""; // coming back to an open tab later is a visit of its own
    writeJSON("uw.seen", now);
  }
  noteVisit();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return noteVisit();
    writeJSON("uw.seen", Date.now()); reportProgress(); // the last chance to hear from a phone
  });

  /* ---------- state ---------- */
  let theme, N, tiles, gaps, tileAt, gapAt, cursor;
  let moves, history, won, found, foundCells;
  let opening; // the board this game began from: 64 letters, "." for a space
  let mostWords = 0, sentWords = 0, sentMoves = 0, sentMs = 0; // the most words spelled at once in this game, and what was last reported
  let counted = false; // this game already counts as started (its first move)
  let pendingRestart = 0, toastTimer = 0;
  // The clock runs only while the letters are showing: since = when it last started (0 = stopped).
  let view = "home";
  let elapsed = 0, since = 0, lastMoveAt = 0;
  const IDLE_MS = 60000; // timer pauses after this long without a move

  const rc = (idx) => [Math.floor(idx / N), idx % N];
  const idxOf = (r, c) => r * N + c;
  const inBounds = (r, c) => r >= 0 && r < N && c >= 0 && c < N;

  /* ---------- setup ---------- */
  // A new board for every game, if the puzzle was released that way (boards.js); the older ones always open the same.
  const deal = (t) => { try { return globalThis.UW_BOARDS.deal(t); } catch (e) { return t.start; } };
  function newGame(opts) {
    const restore = opts && opts.letters ? opts : null;
    reportProgress(); // of the game being replaced
    theme = (opts && RELEASED.find((t) => t.id === opts.theme)) || CURRENT;
    N = theme.size;
    const total = N * N;
    opening = (restore && restore.opening) || (restore ? theme.start : deal(theme));
    const letters = restore ? restore.letters.slice() : opening.split("").map((ch) => (ch === "." ? null : ch));

    tiles = []; gaps = []; tileAt = new Array(total).fill(null); gapAt = new Array(total).fill(null);
    boardEl.innerHTML = "";
    boardEl.style.setProperty("--n", N);

    letters.forEach((ch, idx) => {
      if (ch === null) {
        const gap = { idx, el: document.createElement("div") };
        gap.el.className = "cell gap";
        gap.el.innerHTML = `<div class="well"></div>`;
        gap.el.addEventListener("click", () => onGapClick(gap));
        gaps.push(gap); gapAt[idx] = gap; boardEl.appendChild(gap.el);
      } else {
        const tile = { letter: ch, idx, el: document.createElement("div") };
        tile.el.className = "cell tile";
        const face = document.createElement("div"); face.className = "face"; face.textContent = ch; tile.el.appendChild(face);
        tile.el.addEventListener("click", () => onTileClick(tile));
        tiles.push(tile); tileAt[idx] = tile; boardEl.appendChild(tile.el);
      }
    });

    moves = restore ? restore.moves : 0;
    counted = moves > 0;
    history = (restore && restore.history) || [];
    $("admire-bar").hidden = true;
    won = restore ? !!restore.won : false;
    elapsed = restore ? restore.elapsed || 0 : 0; since = 0; showPaused(); // stopped until resume()

    tiles.forEach(place); gaps.forEach(place);
    cursor = null;
    const startTile = (restore && restore.cursor != null && tileAt[restore.cursor]) || movableTiles()[0] || tiles[0];
    setCursor(startTile);
    buildWordList();
    renderHudAverage(); loadAverage(theme.id);
    showLevel($("puzzle-level"), theme); $("words-label").textContent = wordsText(theme);
    $("how-words").textContent = theme.words.length;
    $("puzzle-name").textContent = theme.name;
    $("puzzle-count").textContent = `Puzzle ${RELEASED.indexOf(theme) + 1} of ${RELEASED.length}.`;
    mostWords = 0; update(); sentWords = mostWords; sentMoves = moves; sentMs = Math.round(elapsed); // what was already there isn't news
    renderTime();
  }

  function place(obj) {
    const [r, c] = rc(obj.idx);
    obj.el.style.setProperty("--r", r);
    obj.el.style.setProperty("--c", c);
  }

  function buildWordList() {
    const ul = $("wordlist");
    ul.innerHTML = "";
    theme.words.forEach((w) => {
      const li = document.createElement("li");
      li.textContent = w; li.dataset.word = w; ul.appendChild(li);
    });
  }

  /* ---------- word detection ---------- */
  function lines(letters) {
    const out = [];
    for (let r = 0; r < N; r++) {
      let s = "", ix = [];
      for (let c = 0; c < N; c++) { const i = idxOf(r, c); s += letters[i] || "."; ix.push(i); }
      out.push({ s, ix });
    }
    for (let c = 0; c < N; c++) {
      let s = "", ix = [];
      for (let r = 0; r < N; r++) { const i = idxOf(r, c); s += letters[i] || "."; ix.push(i); }
      out.push({ s, ix });
    }
    return out;
  }
  function scan(letters) {
    const f = new Set(), cellsLit = new Set(), spans = new Map(); // spans: each spelled word's first and last cell
    // Words count in all four directions: each row and column is scanned forward and reversed.
    const L = lines(letters);
    const all = L.concat(L.map((ln) => ({ s: ln.s.split("").reverse().join(""), ix: ln.ix.slice().reverse() })));
    for (const w of theme.words) {
      for (const ln of all) {
        let p = ln.s.indexOf(w);
        while (p >= 0) {
          f.add(w);
          const a = Math.min(ln.ix[p], ln.ix[p + w.length - 1]), b = Math.max(ln.ix[p], ln.ix[p + w.length - 1]);
          spans.set(`${a}-${b}`, [a, b]);
          for (let i = 0; i < w.length; i++) cellsLit.add(ln.ix[p + i]);
          p = ln.s.indexOf(w, p + 1);
        }
      }
    }
    return { found: f, cells: cellsLit, spans };
  }
  const currentLetters = () => tileAt.map((t) => (t ? t.letter : null));

  /* ---------- neighbors ---------- */
  function neighborGaps(tile) {
    const [r, c] = rc(tile.idx), out = [];
    for (const [dr, dc] of Object.values(DIRS)) {
      if (inBounds(r + dr, c + dc)) { const g = gapAt[idxOf(r + dr, c + dc)]; if (g) out.push(g); }
    }
    return out;
  }
  const movableTiles = () => tiles.filter((t) => neighborGaps(t).length).sort((a, b) => a.idx - b.idx);

  /* ---------- cursor ---------- */
  function setCursor(tile) {
    if (!tile) return;
    if (cursor) cursor.el.classList.remove("cursor");
    cursor = tile;
    cursor.el.classList.add("cursor");
    markTargets();
  }
  function markTargets() {
    const targets = cursor ? neighborGaps(cursor) : [];
    gaps.forEach((g) => g.el.classList.toggle("target", targets.includes(g)));
  }

  /* Arrow: slide the cursor's tile if that way is empty, otherwise walk the cursor to the next tile. */
  function arrow(dir, walkOnly) {
    const [dr, dc] = DIRS[dir];
    let [r, c] = rc(cursor.idx);
    r += dr; c += dc;
    if (!inBounds(r, c)) { bump(cursor.el, dr, dc); return; }
    const gap = gapAt[idxOf(r, c)];
    if (gap && !walkOnly) { slide(cursor, gap); return; }
    // walk: skip over empty cells until a tile is found
    while (inBounds(r, c)) {
      const t = tileAt[idxOf(r, c)];
      if (t) { setCursor(t); sound.tick(); return; }
      r += dr; c += dc;
    }
    bump(cursor.el, dr, dc);
  }

  /* Tab: next tile that can move right now, in reading order. */
  function cycleMovable(step) {
    const list = movableTiles();
    if (!list.length) return;
    let i = list.indexOf(cursor);
    if (i < 0) { i = list.findIndex((t) => t.idx > cursor.idx); if (i < 0) i = 0; if (step < 0) i -= 1; }
    else i += step;
    setCursor(list[(i + list.length) % list.length]);
    sound.tick();
  }

  /* Letter key: next tile with that letter after the cursor, wrapping. */
  function jumpToLetter(ch) {
    const list = tiles.filter((t) => t.letter === ch).sort((a, b) => a.idx - b.idx);
    if (!list.length) { bump(cursor.el, 0, 0); return; }
    const next = list.find((t) => t.idx > cursor.idx) || list[0];
    setCursor(next);
    sound.tick();
  }

  /* ---------- moves ---------- */
  // A finished board is frozen, so admiring it can't change it. Start over begins a new game.
  function slide(tile, gap) {
    if (won) return;
    const from = tile.idx, to = gap.idx;
    tileAt[to] = tile; tileAt[from] = null;
    gapAt[from] = gap; gapAt[to] = null;
    tile.idx = to; gap.idx = from;
    place(tile); place(gap);
    history.push({ from, to });
    moves++;
    if (!counted) { counted = true; track("start", theme.id); }
    noteMove();
    sound.slide();
    setCursor(tile);
    update();
  }

  function undo() {
    if (won) return;
    const m = history.pop();
    if (!m) { toast("Nothing to undo"); return; }
    const tile = tileAt[m.to];
    const gap = gapAt[m.from];
    tileAt[m.from] = tile; tileAt[m.to] = null;
    gapAt[m.to] = gap; gapAt[m.from] = null;
    tile.idx = m.from; gap.idx = m.to;
    place(tile); place(gap);
    moves = Math.max(0, moves - 1);
    noteMove();
    sound.slide();
    setCursor(tile);
    update();
  }

  function onTileClick(tile) {
    if (won) return;
    const adjacent = neighborGaps(tile);
    // One open space beside it: slide in. Several: hold the letter and let the player choose (onGapClick).
    if (adjacent.length === 1) slide(tile, adjacent[0]);
    else { setCursor(tile); askWhere(adjacent); }
    focusBoard();
  }
  // Pulses the spaces the held letter can go to.
  function askWhere(spaces) {
    spaces.forEach(({ el }) => { el.classList.remove("ask"); void el.offsetWidth; el.classList.add("ask"); });
  }
  function onGapClick(gap) {
    if (won) return;
    // Clicking an empty space next to the cursor's tile slides the tile there.
    if (cursor && neighborGaps(cursor).includes(gap)) slide(cursor, gap);
    focusBoard();
  }

  function bump(el, dr, dc) {
    el.style.setProperty("--bx", `${dc * 10}%`);
    el.style.setProperty("--by", `${dr * 10}%`);
    el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
    sound.thud();
  }

  /* ---------- borders around spelled words, like a word search ---------- */
  // Two layers in board units (each cell is 10 wide): `under` fills the seams between a word's tiles, `over` draws
  // its border on top. Every word has its own border, so where two words share a letter, two borders cross.
  const svgEl = (tag, attrs) => { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
  function drawBorders(spans) {
    const board = $("board"), layer = (name) => {
      let s = board.querySelector(`.${name}`);
      if (!s) { s = svgEl("svg", { class: `borders ${name}`, viewBox: `0 0 ${N * 10} ${N * 10}`, "aria-hidden": "true" }); board.append(s); }
      return s;
    };
    const under = layer("under"), over = layer("over"), box = ([a, b]) => ({ r: Math.floor(a / N), c: a % N, r2: Math.floor(b / N), c2: b % N });
    for (const s of [under, over]) for (const n of [...s.children]) if (!spans.has(n.dataset.span)) n.remove();
    const all = [...spans].map(([key, ends]) => ({ key, ...box(ends) }));
    for (const w of all) {
      // A word inside a longer one (ICE in JUICE) gets a slightly smaller border, so both show.
      const inside = all.some((o) => o !== w && o.r <= w.r && o.r2 >= w.r2 && o.c <= w.c && o.c2 >= w.c2);
      const shape = (pad, rx) => ({ x: w.c * 10 + pad, y: w.r * 10 + pad, width: (w.c2 - w.c + 1) * 10 - pad * 2, height: (w.r2 - w.r + 1) * 10 - pad * 2, rx });
      const put = (s, attrs) => {
        let n = [...s.children].find((x) => x.dataset.span === w.key);
        if (!n) { n = svgEl("rect", {}); n.dataset.span = w.key; s.append(n); }
        for (const k in attrs) n.setAttribute(k, attrs[k]);
      };
      put(under, shape(0.4, 0.96)); put(over, inside ? shape(1.9, 2.6) : shape(1.1, 3));
    }
  }

  /* ---------- render ---------- */
  function update() {
    const letters = currentLetters();
    const prev = found || new Set();
    const res = scan(letters);
    found = res.found; foundCells = res.cells;

    tiles.forEach((t) => {
      t.el.classList.toggle("lit", foundCells.has(t.idx));
      t.el.classList.toggle("movable", neighborGaps(t).length > 0);
    });
    drawBorders(res.spans);
    markTargets();
    $("wordlist").querySelectorAll("li").forEach((li) => {
      const done = found.has(li.dataset.word);
      li.classList.toggle("done", done);
      li.setAttribute("aria-label", li.dataset.word + (done ? ", spelled" : ""));
    });
    $("stat-words").textContent = `${found.size} / ${theme.words.length}`;
    $("stat-moves").textContent = moves.toLocaleString("en-US"); $("stat-moves-word").textContent = moves === 1 ? "move" : "moves";

    const fresh = [...found].filter((w) => !prev.has(w));
    if (fresh.length && moves > 0) sound.word(fresh);

    if (!won && found.size === theme.words.length) win();
    else if (moves) saveGame();
    mostWords = Math.max(mostWords, found.size);
  }

  /* Timer: runs whenever the letters are visible. It stops, and the letters hide, after IDLE_MS
     without a move or while a window is open, so nobody can plan off the clock. */
  const clock = (now = Date.now()) => elapsed + (since ? now - since : 0);
  function resume() {
    if (won || since || view !== "play") return;
    since = lastMoveAt = Date.now(); showPaused();
  }
  // Reports how far this game got, and the moves and time since the last report. Sent when play stops (a minute without
  // a move, page left, another game), not as it happens, to keep database writes low.
  function sinceReport() {
    const now = Math.round(clock()), r = { moves: Math.max(0, moves - sentMoves), ms: Math.max(0, now - sentMs) };
    sentMoves = moves; sentMs = now;
    return r;
  }
  function reportProgress() {
    if (!theme || won || !counted || (mostWords <= sentWords && moves <= sentMoves)) return;
    sentWords = mostWords; track("progress", theme.id, { words: mostWords, ...sinceReport() });
  }
  function pauseNow(at = Date.now(), idle = false) {
    if (!since) return;
    elapsed = clock(at); since = 0;
    renderTime(); showPaused(); saveGame();
    if (idle) askOnPause();
  }
  function noteMove() { resume(); lastMoveAt = Date.now(); }
  function tick() {
    if (!since) return;
    if (Date.now() - lastMoveAt > IDLE_MS) { pauseNow(lastMoveAt + IDLE_MS, true); reportProgress(); }
    else { renderTime(); if (++ticks % 8 === 0) saveGame(); }
  }
  let ticks = 0;
  setInterval(tick, 250);
  function showPaused() {
    const hide = !won && !since;
    boardEl.classList.toggle("paused", hide);
    $("paused-note").hidden = !hide;
    if ($("pause-mail")) $("pause-mail").hidden = true;
    const label = hide && elapsed > 0;
    $("hud").classList.toggle("paused", label);
    $("stat-time-label").textContent = label ? "Paused" : "Current game";
  }

  // Most people never finish, so the email box is also on the pause screen: only when the clock stopped by itself, after
  // a few minutes on this puzzle, and at most once a day. Never for someone who has joined.
  const ASK_AFTER_MS = 3 * 60000;
  function askOnPause() {
    const box = $("pause-mail"), today = new Date().toDateString();
    if (!box || TESTING || joined() || elapsed < ASK_AFTER_MS || readJSON("uw.asked") === today) return;
    writeJSON("uw.asked", today); box.hidden = false;
  }

  // The game in progress survives a reload, clock included.
  const gameKey = () => "uw.game." + theme.id;
  function saveGame() {
    if (won) return;
    writeJSON(gameKey(), { theme: theme.id, opening, letters: currentLetters(), history, elapsed: clock(), cursor: cursor ? cursor.idx : null });
  }
  // A saved game is used only if its moves, replayed from the board it began with, give exactly
  // the saved board. That also guarantees the server will accept the finish.
  function savedGame(t) {
    const s = readJSON("uw.game." + t.id);
    if (!s || typeof s !== "object" || !Array.isArray(s.history) || !Array.isArray(s.letters)) return null;
    let start = t.start; try { if (globalThis.UW_BOARDS.fair(t, s.opening)) start = s.opening; } catch (e) { /* it began from the usual board */ }
    const cells = start.split("").map((c) => (c === "." ? null : c)), n = t.size;
    for (const m of s.history) {
      const ok = m && Number.isInteger(m.from) && Number.isInteger(m.to) && m.from >= 0 && m.to >= 0 && m.from < n * n && m.to < n * n &&
        Math.abs(Math.floor(m.from / n) - Math.floor(m.to / n)) + Math.abs((m.from % n) - (m.to % n)) === 1 &&
        cells[m.from] !== null && cells[m.to] === null;
      if (!ok) return null;
      cells[m.to] = cells[m.from]; cells[m.from] = null;
    }
    if (cells.length !== s.letters.length || cells.some((c, i) => c !== s.letters[i])) return null;
    const elapsed = Number.isFinite(s.elapsed) && s.elapsed >= 0 ? s.elapsed : 0;
    return { theme: t.id, letters: cells, history: s.history.map((m) => ({ from: m.from, to: m.to })), moves: s.history.length,
      elapsed, cursor: Number.isInteger(s.cursor) ? s.cursor : null, opening: start };
  }
  const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  function renderTime() { $("stat-time").textContent = fmt(clock()); }
  function toast(msg, ms = 2200) {
    const el = $("toast"); el.textContent = msg;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.textContent = ""; }, ms);
  }

  /* ---------- win ---------- */
  function win() {
    elapsed = clock(); since = 0;
    won = true;
    showPaused();
    try { localStorage.removeItem(gameKey()); } catch (e) { /* storage unavailable */ }
    renderTime();
    sound.win();
    finished = { puzzle: theme.id, name: theme.name, ms: Math.max(1, Math.round(elapsed)), start: opening, moves: history.map((m) => [m.from, m.to]), placed: null, failed: false, average: null };
    const known = readJSON("uw.name"), f = finished;
    $("name-input").value = typeof known === "string" ? known : "";
    track("finish", theme.id, sinceReport());
    writeJSON("uw.done", [...new Set([...doneIds(), theme.id])]);
    const popUp = () => { if (won && finished === f && view === "play") { showWin(true); confetti(hasFireworks(theme)); } };
    const show = hasFireworks(theme) && !matchMedia("(prefers-reduced-motion: reduce)").matches && globalThis.UW_FIREWORKS;
    if (show) show({ text: "2027", bang: (kind, delay) => sound.firework(kind, delay) }).finally(() => { sound.quiet(); popUp(); }); else popUp(); // over the finished board first, then the pop-up
    const kept = { puzzle: f.puzzle, ms: f.ms, start: f.start, moves: f.moves };
    unsent.keep(kept); unsent.send(kept)
      .then((r) => { if (!f.placed || !f.placed.name) placedAt(f, r); })
      .catch(() => { f.failed = true; if (finished === f) renderPlace(); }); // adding a name tries again
  }
  // New Year's Eve ends with fireworks. The file is only downloaded for that puzzle; without it the pop-up comes right away.
  const hasFireworks = (p) => p.name.toLowerCase().replace(/[^a-z]/g, "") === "newyearseve";
  let fetched = false;
  function loadFireworks(p) {
    if (fetched || !hasFireworks(p)) return;
    fetched = true; const s = document.createElement("script"); s.src = "fireworks.js?v=1"; s.onerror = () => { fetched = false; }; document.head.append(s);
  }
  // The leaderboard's answer for a finish: its rank, the name it's under and the new average.
  function placedAt(f, r) {
    f.placed = r; f.failed = false;
    if (r.average) { f.average = r.average; averages[f.puzzle] = { average: r.average, at: Date.now() }; if (theme.id === f.puzzle) renderHudAverage(); }
    if (finished !== f) return;
    renderAverage(); renderPlace();
    if (!$("admire-bar").hidden) admire();
  }
  // Under the time and moves: the rank, the name it's under, and the box to add or change the name.
  function renderPlace(renaming = false) {
    const p = finished.placed, line = $("win-added");
    if (p) line.textContent = `Woohoo! You're number ${p.rank.toLocaleString("en-US")} on this puzzle's leaderboard.`;
    else line.textContent = finished.failed ? "We couldn't reach the leaderboard. Add your name to try again." : "Adding you to the leaderboard…";
    $("win-listed").hidden = !p;
    $("win-listed-as").textContent = p && p.name ? `Good looks, ${p.name}.` : `You're listed as \u201c${(p && p.listed) || "No name"}\u201d for now.`;
    $("btn-rename").hidden = !(p && p.name) || renaming;
    $("name-form").hidden = !!(p && p.name) && !renaming;
    $("name-submit").textContent = renaming ? "Save name" : "Add my name";
    renderMail();
  }

  /* ---------- emails about new unpuzzles ----------
     The box is in the top bar (Sign up), the finish pop-up, under a finished board, and the top of All unpuzzles. After a finish it's in the pop-up, with or without a name;
     someone who skips adding a name gets it under the board too. It's also on the pause screen (askOnPause). Once they've joined, nobody asks again in this browser. */
  const joined = () => readJSON("uw.mail") === true;
  let mailSkipped = false; // left the pop-up without a name, so they haven't been asked about this finish yet
  function renderMail() {
    const on = joined();
    $("win-mail").hidden = on;
    $("board-mail").hidden = on || $("admire-bar").hidden || !mailSkipped;
    $("past-mail").hidden = on; $("btn-mail").hidden = on;
  }
  async function submitMail(e) {
    e.preventDefault();
    const form = e.currentTarget, input = form.querySelector("input"), btn = form.querySelector("button"), err = form.querySelector(".mail-error"), email = input.value.trim();
    if (btn.disabled) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(email)) { err.textContent = email ? "That email doesn't look right. Check it and try again." : "Type your email first."; input.focus(); return; }
    err.textContent = ""; btn.disabled = true; btn.textContent = "Saving…";
    try {
      await board.post("/subscribe", { email }); writeJSON("uw.mail", true);
      const done = document.createElement("p"); done.className = "mail-done"; done.setAttribute("role", "status"); done.textContent = "You're in! We'll email you when new unpuzzles come out.";
      form.replaceChildren(done);
      if (/@(gmail|googlemail)\.com$/i.test(email)) { // Gmail files our emails under Promotions until someone moves one
        const tip = document.createElement("p"); tip.className = "mail-tip"; tip.textContent = "Gmail may put it in Promotions.\nMove it to Primary so you don't miss it!"; form.append(tip);
      }
    } catch (x) { err.textContent = x.shown ? x.message : "We couldn't save your email. Check your connection and try again."; btn.disabled = false; btn.textContent = "Sign up"; }
  }
  document.querySelectorAll("[data-mail]").forEach((f) => f.addEventListener("submit", submitMail));

  // Each puzzle's average, for the Average row above the board. Fetched when a puzzle opens, at most every few minutes.
  const averages = {}; // id -> { average, at }
  function loadAverage(id) {
    const known = averages[id];
    if (!API || (known && Date.now() - known.at < 5 * 60000)) return;
    board.page(id).then((r) => { averages[id] = { average: r.average, at: Date.now() }; if (theme && theme.id === id) renderHudAverage(); })
      .catch(() => { /* no average row without the server */ });
  }
  function renderHudAverage() {
    const a = averages[theme.id] && averages[theme.id].average, show = !!(a && a.count);
    $("hud").classList.toggle("has-avg", show);
    $("avg-moves").textContent = show ? plural(a.moves, "move") : "";
    $("avg-time").textContent = show ? fmt(a.ms) : "";
  }
  // The latest average for a finished game: the one sent back with it, or the one loaded when the puzzle opened.
  const averageFor = (f) => f.average || (averages[f.puzzle] && averages[f.puzzle].average) || null;

  // "You were 3:17 faster than the average" and the average itself, once a few people have finished this puzzle.
  const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  const averageLine = (a) => `Average time: ${fmt(a.ms)}\nAverage move count: ${plural(a.moves, "move")}`;
  function renderAverage() {
    const a = finished && finished.average, el = $("win-avg");
    el.hidden = !(a && a.count >= 2);
    if (el.hidden) return;
    const diff = a.ms - finished.ms;
    $("win-verdict").textContent = Math.abs(diff) < 1000 ? "You were right on the average"
      : `You were ${fmt(Math.abs(diff))} ${diff > 0 ? "faster" : "slower"} than the average`;
    $("win-average").textContent = averageLine(a);
  }

  let finished = null; // the latest win: { puzzle, name, ms, moves, placed, failed, average }
  // Play another: the newest unpuzzle this browser hasn't finished yet, or none once they're all done. The list of finished ones
  // stays in this browser and is only used here.
  const doneIds = () => { const l = readJSON("uw.done"); return Array.isArray(l) ? l : []; };
  const nextUp = (id) => RELEASED.slice().reverse().find((t) => t.id !== id && !doneIds().includes(t.id));
  let straightIn = false; // they've just finished one, so the next opens without How to play
  function playNext() {
    const t = finished && nextUp(finished.puzzle);
    if (t) { straightIn = true; location.hash = playHash(t); }
  }
  // The win window. Admire my work closes it and leaves a bar under the board to come back.
  function showWin(fresh) {
    clearTimeout(shareTimer); $("share-label").textContent = "Share my result"; $("btn-share").classList.remove("done");
    $("win-name").textContent = finished.name;
    $("win-time").textContent = fmt(finished.ms);
    $("win-moves").textContent = `${finished.moves.length} move${finished.moves.length === 1 ? "" : "s"}`;
    renderAverage();
    renderPlace();
    if ($("btn-next")) $("btn-next").hidden = TESTING || !nextUp(finished.puzzle);
    $("name-error").textContent = ""; $("name-submit").disabled = false;
    $("admire-bar").hidden = true;
    $("win").hidden = false;
    fitWinName();
    // A second tap meant for the board mustn't press a button that has just appeared under the finger.
    if (fresh) { $("win").style.pointerEvents = "none"; setTimeout(() => { $("win").style.pointerEvents = ""; }, 500); }
    // Desktop: put the cursor in the name box once the last keystroke is over. Phones: don't pop the keyboard.
    if (matchMedia("(hover: hover)").matches) setTimeout(() => { if (!$("win").hidden && !$("name-form").hidden) $("name-input").focus(); }, fresh ? 500 : 0);
  }
  function admire() {
    $("win").hidden = true;
    if (!finished) return;
    $("admire-text").textContent = `Unpuzzled in ${fmt(finished.ms)}`;
    $("admire-add").textContent = finished.placed && finished.placed.name ? "See your result" : "Add my name";
    $("admire-bar").hidden = false;
    mailSkipped = !(finished.placed && finished.placed.name); renderMail();
    $("admire-add").focus({ preventScroll: true });
  }
  // Share my result: a short brag with the puzzle, time and moves, and a link straight to that puzzle.
  // Phones and tablets open the share sheet; computers copy it, ready to paste.
  const SITE = "https://unpuzzlingwords.com/";
  // Puzzle names go in lower case ("I unpuzzled coffee!"), except words that always take a capital.
  const CAPITALS = new Set(("christmas xmas santa hanukkah kwanzaa easter passover ramadan eid diwali halloween thanksgiving valentine's valentines juneteenth oktoberfest " +
    "january february april june july august september october november december monday tuesday wednesday thursday friday saturday sunday " +
    "america american usa italy italian france french mexico mexican japan japanese china chinese hawaii hollywood broadway disney olympics").split(" "));
  const inSentence = (name) => /^new (york|jersey|year|orleans|england|zealand|mexico)/i.test(name) ? name : name.split(" ").map((w) => (CAPITALS.has(w.toLowerCase().replace("’", "'")) ? w : w.toLowerCase())).join(" ");
  function shareText(f) {
    const t = RELEASED.find((x) => x.id === f.puzzle);
    const moves = plural(f.moves.length, "move");
    const a = averageFor(f), avg = a && a.count >= 2 ? `\n📊 Average time: ${fmt(a.ms)}, ${plural(a.moves, "move")}` : "";
    return `🧩 I unpuzzled ${inSentence(f.name)}!\n⏱️ My time: ${fmt(f.ms)}, ${moves}${avg}\n👉 Can you beat me? ${SITE}?from=share${t ? "#play-" + t.id : ""}`;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall back below */ }
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  let shareTimer = 0;
  async function shareResult() {
    const f = finished;
    if (!f) return;
    track("share", f.puzzle);
    const text = shareText(f);
    if (touchScreen.matches && typeof navigator.share === "function") {
      try { await navigator.share({ text }); return; }
      catch (e) { if (e && e.name === "AbortError") return; /* no share sheet: copy instead */ }
    }
    const ok = await copyText(text);
    const label = $("share-label");
    clearTimeout(shareTimer);
    if (ok) {
      label.textContent = "Copied. Paste it anywhere."; $("btn-share").classList.add("done");
      if ($("win").hidden) toast("Result copied. Paste it anywhere.");
      shareTimer = setTimeout(() => { label.textContent = "Share my result"; $("btn-share").classList.remove("done"); }, 2500);
    } else {
      toast("Couldn't copy. Try again.");
    }
  }
  async function submitName(e) {
    e.preventDefault();
    const input = $("name-input"), btn = $("name-submit"), err = $("name-error"), f = finished;
    const name = input.value.replace(/\s+/g, " ").trim();
    if (!name) { err.textContent = "Type a name first."; input.focus(); return; }
    if (!f || btn.disabled) return;
    err.textContent = ""; btn.disabled = true; btn.textContent = "Saving…";
    try {
      if (f.placed) { f.placed.name = await board.rename(name); placedAt(f, f.placed); }
      else { const r = await board.add(f.puzzle, { name, ms: f.ms, start: f.start, moves: f.moves }); writeJSON("uw.name", r.name); unsent.drop(f); placedAt(f, r); }
    } catch (x) {
      err.textContent = x.shown ? x.message : "Couldn't reach the leaderboard. Check your connection and try again.";
    } finally {
      btn.disabled = false; btn.textContent = "Add my name";
    }
  }

  function confetti(festive) { // festive: more of it, with some gold
    const cv = $("confetti");
    const ctx = cv.getContext("2d");
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const W = cv.width = cv.offsetWidth, H = cv.height = cv.offsetHeight;
    const mix = getComputedStyle(document.documentElement), colors = ["--gold", "--text", "--text-dim"].map((k) => mix.getPropertyValue(k).trim()).concat(festive ? ["#ffd76a", "#e8b93c"] : []);
    const ps = Array.from({ length: festive ? 300 : 170 }, () => ({
      x: Math.random() * W, y: -20 - Math.random() * H * 0.6,
      w: 6 + Math.random() * 8, h: 4 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 1.6, vy: 2 + Math.random() * 3.2,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, W, H);
      let alive = false;
      for (const p of ps) {
        p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.vx += Math.sin(t / 300 + p.y / 50) * 0.02;
        if (p.y < H + 20) alive = true;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      }
      if (alive && t - t0 < 6000 && !$("win").hidden) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W, H);
    })(t0);
  }

  /* ---------- sound (tiny synthesized cues) ----------
     A puzzle in VOICES says its words out loud instead of chiming: voices/<puzzle id>/<WORD>.mp3. A word with no clip,
     or one that didn't load, still chimes. Nothing is downloaded for any other puzzle.
     Browsers keep audio suspended until the page gets a real user gesture, so the engine is
     unlocked on the first pointer/key event (capture phase, before any game handler runs).
     Every cue waits for the context to be running, so nothing is scheduled into a dead engine. */
  const VOICES = { onomatopoeia: ["VROOM", "BUZZ", "KABOOM", "POOF", "KERPLUNK", "SPLASH", "WHOOSH", "ZAP", "THUD", "BEEP"] };
  // One sound for every word of a puzzle, in voices/<puzzle id>/, with the credit its license asks for (in the footer, on that puzzle only).
  const EFFECTS = { "global-currencies": { file: "cash-register", gap: 0.6, credit: ["Cash register sound", "https://freesound.org/people/kiddpark/sounds/201159/", "kiddpark", "https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0", "trimmed"] } };
  function creditSound(fx) {
    const line = $("sound-credit"); if (!line) return;
    line.hidden = !fx; line.textContent = ""; if (!fx) return;
    const [what, page, who, license, name, change] = fx.credit, link = (href, text) => Object.assign(document.createElement("a"), { href, textContent: text, target: "_blank", rel: "noopener" });
    line.append(what + " by ", link(page, who), " (", link(license, name), ", " + change + ")");
  }
  const sound = (() => {
    let ac = null, master = null, cast = "", busy = 0; // busy: when the last voice is done talking
    const clips = new Map(); // word -> { bytes } once downloaded, { buffer } once it can play
    function ready() { // turns downloads into something the engine can play
      if (ac) for (const c of clips.values()) if (c.bytes) { const b = c.bytes; c.bytes = null; try { ac.decodeAudioData(b, (x) => { c.buffer = x; }, () => {}); } catch (e) { /* it chimes */ } }
    }
    function ensure() {
      if (ac) return ac;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ac = new AC();
        master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
        ready();
      } catch (e) { ac = null; }
      return ac;
    }
    function unlock() {
      const a = ensure(); if (!a) return;
      ready();
      if (a.state !== "running") {
        a.resume().catch(() => {});
        // iOS needs an actual (silent) buffer played inside the gesture
        try { const b = a.createBuffer(1, 1, a.sampleRate), s = a.createBufferSource(); s.buffer = b; s.connect(a.destination); s.start(0); } catch (e) { /* ignore */ }
      }
    }
    ["pointerdown", "keydown", "touchend"].forEach((ev) => document.addEventListener(ev, unlock, { capture: true, passive: true }));

    // run fn with a live context; if the engine is still waking up, run it once it is
    function withCtx(fn) {
      if (!settings.sound) return;
      const a = ensure(); if (!a) return;
      if (a.state === "running") { fn(a); return; }
      a.resume().then(() => { if (a.state === "running") fn(a); }).catch(() => {});
    }
    const tone = (a, f, t0, dur, type = "sine", gain = 0.12) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(master); o.start(t0); o.stop(t0 + dur + 0.03);
    };
    let stage = null; // every firework goes through here, so skipping the show can hush what's left
    const show = () => { if (!stage) { stage = ac.createGain(); stage.connect(master); } return stage; };
    const chime = (a, t) => { tone(a, 659, t, 0.2, "sine", 0.14); tone(a, 988, t + 0.1, 0.3, "sine", 0.14); };
    return {
      /** Gets a puzzle's voices, if it has any. In the Workshop's test play the draft goes by its name. */
      cast(puzzle) {
        const key = TESTING ? puzzle.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : puzzle.id; if (key === cast) return;
        cast = key; clips.clear(); busy = 0;
        const fx = Object.hasOwn(EFFECTS, key) ? EFFECTS[key] : null; creditSound(fx);
        if (fx) {
          const c = { gap: fx.gap }; for (const w of puzzle.words) clips.set(w, c);
          fetch(`voices/${key}/${fx.file}.mp3?v=1`).then((res) => (res.ok ? res.arrayBuffer() : null)).then((b) => { c.bytes = b; ready(); }).catch(() => {});
        }
        for (const w of Object.hasOwn(VOICES, key) ? VOICES[key] : []) if (puzzle.words.includes(w)) {
          const c = {}; clips.set(w, c);
          fetch(`voices/${key}/${w}.mp3?v=1`).then((res) => (res.ok ? res.arrayBuffer() : null)).then((b) => { c.bytes = b; ready(); }).catch(() => {});
        }
      },
      state: () => (ac ? ac.state : "not created"),
      slide() { withCtx((a) => {
        // a short filtered noise burst: a tile sliding on wood
        const n = Math.floor(a.sampleRate * 0.07), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.2);
        const src = a.createBufferSource(), bp = a.createBiquadFilter(), g = a.createGain();
        src.buffer = buf; bp.type = "bandpass"; bp.frequency.value = 800; bp.Q.value = 0.7; g.gain.value = 0.6;
        src.connect(bp).connect(g).connect(master); src.start();
        tone(a, 180, a.currentTime, 0.05, "triangle", 0.08); // soft knock underneath
      }); },
      tick() { withCtx((a) => tone(a, 1300, a.currentTime, 0.035, "square", 0.025)); },
      thud() { withCtx((a) => tone(a, 100, a.currentTime, 0.09, "triangle", 0.08)); },
      // Two words in one move are said one after the other. More than a few seconds behind, a word is skipped.
      word(words) { withCtx((a) => {
        let chimed = false;
        for (const w of words) {
          const buffer = clips.get(w)?.buffer, t = Math.max(a.currentTime, busy);
          if (!buffer) { if (!chimed) chime(a, a.currentTime); chimed = true; continue; }
          if (t - a.currentTime > 3) continue;
          const src = a.createBufferSource(); src.buffer = buffer; src.connect(master); src.start(t); busy = t + (clips.get(w).gap || buffer.duration);
        }
      }); },
      // The tune waits for the last word to be said.
      win() { withCtx((a) => { const t = Math.max(a.currentTime, busy); [523, 659, 784, 1047, 1319].forEach((f, i) => tone(a, f, t + i * 0.11, 0.5, "sine", 0.12)); }); },
      // Fireworks: a whistle going up, a boom with some crackle, and a longer boom at the end. delay: seconds from now.
      firework(kind, delay) { withCtx((a) => {
        const t = a.currentTime + delay;
        if (kind === "whistle") {
          const o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(620, t); o.frequency.exponentialRampToValueAtTime(1500, t + 0.6);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.016, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62); o.connect(g).connect(show()); o.start(t); o.stop(t + 0.65); return;
        }
        const big = kind === "finale", long = big ? 2.2 : 1.1, n = Math.floor(a.sampleRate * long), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) { const s = i / a.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.exp(-s * (big ? 3 : 6)); }
        const src = a.createBufferSource(), low = a.createBiquadFilter(), g = a.createGain(); src.buffer = buf; low.type = "lowpass"; low.frequency.setValueAtTime(big ? 900 : 620, t); low.frequency.exponentialRampToValueAtTime(110, t + long * 0.7); g.gain.value = big ? 0.62 : 0.36;
        src.connect(low).connect(g).connect(show()); src.start(t);
        const pops = a.createBuffer(1, n, a.sampleRate), c = pops.getChannelData(0); // the crackle: a scatter of tiny clicks
        for (let k = 0; k < (big ? 90 : 26); k++) { const at = Math.floor(n * (0.2 + Math.random() * 0.75)); for (let i = 0; i < 90 && at + i < n; i++) c[at + i] += (Math.random() * 2 - 1) * (1 - i / 90) * (1 - at / n); }
        const cs = a.createBufferSource(), high = a.createBiquadFilter(), cg = a.createGain(); cs.buffer = pops; high.type = "highpass"; high.frequency.value = 2200; cg.gain.value = 0.1; cs.connect(high).connect(cg).connect(show()); cs.start(t);
      }); },
      quiet() { if (stage) { const g = stage; stage = null; g.gain.setTargetAtTime(0, ac.currentTime, 0.08); } }, // the show was skipped
      confirm() { withCtx((a) => { const t = a.currentTime; tone(a, 784, t, 0.12, "sine", 0.12); tone(a, 1175, t + 0.08, 0.18, "sine", 0.12); }); }
    };
  })();

  /* ---------- long puzzle names ---------- */
  // The name shares a line with the time box, so a long one shrinks to fit, then wraps.
  function fitName() {
    const name = $("puzzle-name"), box = $("hud"), s = name.style; if (!name.offsetParent) return;
    s.fontSize = s.whiteSpace = s.maxWidth = s.lineHeight = "";
    const a = name.getBoundingClientRect(), h = box.getBoundingClientRect(), beside = h.top < a.bottom && h.left > a.left;
    const room = (beside ? h.left - 16 : $("board-wrap").getBoundingClientRect().right) - a.left, full = parseFloat(getComputedStyle(name).fontSize);
    if (a.width <= room) return;
    const size = Math.floor(full * room / a.width);
    if (size >= 18) s.fontSize = size + "px"; else Object.assign(s, { fontSize: "18px", lineHeight: "1.05", whiteSpace: "normal", maxWidth: room + "px" });
  }
  // In the finish pop-up a name can wrap between words, but a word too long for the window shrinks instead of breaking.
  function fitWinName() {
    const s = $("win-name").style; s.fontSize = ""; s.overflowWrap = "normal";
    const el = $("win-name"), room = el.clientWidth, need = el.scrollWidth;
    if (need > room) s.fontSize = Math.max(20, Math.floor(parseFloat(getComputedStyle(el).fontSize) * room / need) - 1) + "px";
    s.overflowWrap = "";
  }
  { const watch = new ResizeObserver(fitName); watch.observe($("hud")); watch.observe($("board-wrap")); }
  document.fonts?.ready.then(fitName);
  addEventListener("resize", () => { if (!$("win").hidden) fitWinName(); });

  /* ---------- colors ---------- */
  // Every puzzle keeps its own two colors, on its board and its leaderboard. Everywhere else wears the newest puzzle's.
  function setColors(p) {
    UW_PALETTE.paint(p);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", view === "play" ? p.secondary : p.primary);
  }

  /* ---------- views: home, play, leaderboard ---------- */
  const playHash = (t) => (t === CURRENT ? "#play" : "#play-" + t.id);
  let nextShown = null; // which puzzle the leaderboard opens on
  function showLeaderboard(id) {
    nextShown = id;
    if (location.hash === "#leaderboard") route(); else location.hash = "leaderboard";
  }
  function route() {
    const hash = TESTING ? "play" : location.hash.slice(1), play = /^play(?:-(.+))?$/.exec(hash); // #play = newest, #play-<id> = that puzzle
    pauseNow();
    view = play ? "play" : hash === "leaderboard" || hash === "unpuzzles" ? hash : "home";
    ["help", "settings", "menu", "emails", "win"].forEach((o) => { $(o).hidden = true; });
    ["home", "play", "leaderboard", "unpuzzles"].forEach((v) => { $("view-" + v).hidden = v !== view; });
    if (view === "play") {
      const p = RELEASED.find((t) => t.id === play[1]) || CURRENT;
      setColors(p); requestAnimationFrame(fitName);
      if (p !== theme || won) newGame(savedGame(p) || { theme: p.id });
      sound.cast(theme); loadFireworks(theme);
      if (moves === 0 && clock() === 0 && !TESTING && !straightIn) openHelp(); // only a fresh game starts with the instructions
      else { resume(); focusBoard(); }
    } else {
      setColors(CURRENT); // the leaderboard then switches to its puzzle's
      if (view === "unpuzzles") renderPast();
      if (view === "leaderboard") { shownPuzzle = nextShown || CURRENT.id; nextShown = null; renderScores(); }
    }
    straightIn = false;
    renderMail();
    window.scrollTo(0, 0);
  }
  // Every puzzle, newest first. All of them can be played, any number of times.
  function renderPast() {
    const list = $("past-list"); list.textContent = "";
    const add = (parent, tag, text = "") => { const e = document.createElement(tag); e.textContent = text; parent.appendChild(e); return e; };
    RELEASED.slice().reverse().forEach((t) => {
      const a = add(add(list, "li"), "a"), left = add(a, "span");
      a.href = playHash(t); a.setAttribute("aria-label", `Play puzzle ${RELEASED.indexOf(t) + 1}: ${t.name}. ${UW_LEVEL(t)}, ${wordsText(t)}`);
      add(left, "strong", `Puzzle ${RELEASED.indexOf(t) + 1}: ${t.name}`);
      const facts = add(left, "span"); showLevel(add(facts, "i"), t); facts.append(wordsText(t));
      add(left, "span", releasedOn(t));
    });
  }

  let shownPuzzle = CURRENT.id, scoresCall = 0;
  const pick = $("scores-pick");
  RELEASED.slice().reverse().forEach((t) => { // newest first
    const o = document.createElement("option");
    o.value = t.id; o.textContent = `Puzzle ${RELEASED.indexOf(t) + 1}: ${t.name}`; pick.appendChild(o);
  });
  function stepPuzzle(by) {
    const t = RELEASED[RELEASED.findIndex((x) => x.id === shownPuzzle) + by];
    if (t) { shownPuzzle = t.id; renderScores(); }
  }
  pick.addEventListener("change", () => { shownPuzzle = pick.value; renderScores(); });
  $("scores-prev").addEventListener("click", () => stepPuzzle(-1));
  $("scores-next").addEventListener("click", () => stepPuzzle(1));

  const dateText = (at) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  function addRows(list) {
    list.forEach((s) => {
      const tr = document.createElement("tr"), when = s.at ? dateText(s.at) : "";
      [s.rank, s.name, fmt(s.ms), s.moves, when].forEach((v) => { const td = document.createElement("td"); td.textContent = v; tr.appendChild(td); });
      // phones have no room for a fifth column, so the date sits under the name there
      const small = document.createElement("small"); small.textContent = when; tr.children[1].appendChild(small);
      $("scores-body").appendChild(tr);
    });
  }
  async function renderScores() {
    const call = ++scoresCall, p = RELEASED.find((t) => t.id === shownPuzzle) || CURRENT, at = RELEASED.indexOf(p);
    shownPuzzle = p.id; setColors(p);
    const note = $("scores-note"), table = $("scores-table"), more = $("scores-more");
    pick.value = p.id;
    $("scores-prev").disabled = at === 0; $("scores-next").disabled = at === RELEASED.length - 1;
    table.classList.add("loading"); // the last puzzle's rows stay, dimmed, until the new ones arrive
    if (table.hidden) { note.textContent = "Loading…"; note.hidden = false; }
    more.hidden = true;
    let r;
    try { r = await board.page(p.id); }
    catch (e) { if (call === scoresCall) { table.hidden = $("scores-me").hidden = $("scores-form").hidden = true; note.hidden = false; note.textContent = "Couldn't load the leaderboard. Check your connection and try again."; } return; }
    if (call !== scoresCall) return;
    const avg = r.average;
    $("scores-avg").hidden = !(avg && avg.count);
    if (avg && avg.count) $("scores-avg").textContent = averageLine(avg);
    renderMe(r.me);
    $("scores-body").textContent = ""; addRows(r.top);
    table.hidden = false; table.classList.remove("loading"); note.hidden = true;
    let shown = r.top.length;
    more.hidden = shown >= r.count;
    more.onclick = async () => {
      more.disabled = true;
      try {
        const next = await board.page(p.id, shown);
        if (call !== scoresCall) return;
        addRows(next.top); shown += next.top.length; more.hidden = !next.top.length || shown >= next.count;
      } catch (e) { note.textContent = "Couldn't load more. Check your connection and try again."; note.hidden = false; }
      finally { more.disabled = false; }
    };
  }
  // For someone on this leaderboard: add or change the name on all of their finishes.
  function renderMe(me, editing = false) {
    $("scores-me").hidden = !me || editing; $("scores-form").hidden = !me || !editing;
    if (!me) return;
    $("scores-me-as").textContent = me.name ? `You're on here as ${me.name}.` : `You're on here as \u201c${me.listed || "No name"}.\u201d`;
    $("scores-rename").textContent = me.name ? "Change name" : "Add my name";
    $("scores-rename").onclick = () => { renderMe(me, true); $("scores-name").value = me.name || ""; $("scores-name").focus(); $("scores-name").select(); };
  }
  $("scores-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("scores-name").value.replace(/\s+/g, " ").trim(), err = $("scores-error"), btn = $("scores-save");
    if (!name) { err.textContent = "Type a name first."; return; }
    if (btn.disabled) return;
    err.textContent = ""; btn.disabled = true;
    try {
      const saved = await board.rename(name);
      if (finished && finished.placed) finished.placed.name = saved;
      await renderScores();
    } catch (x) { err.textContent = x.shown ? x.message : "Couldn't reach the leaderboard. Check your connection and try again."; }
    finally { btn.disabled = false; }
  });

  /* ---------- ui wiring ---------- */
  function focusBoard() { boardEl.focus({ preventScroll: true }); }
  // Start over and Play again: same puzzle, moves and clock at zero, and a fresh board if it has them.
  function playAgain() { closeOverlays(); newGame({ theme: theme.id }); resume(); saveGame(); focusBoard(); }
  // Asks twice once there are moves to lose.
  function requestRestart(viaKey) {
    const now = Date.now();
    if (won || !history.length || now - pendingRestart < 2500) {
      pendingRestart = 0; playAgain(); toast("Back to the start. Good luck.");
      return;
    }
    pendingRestart = now;
    toast(viaKey ? "Press Enter again to start over" : touchScreen.matches ? "Tap again to start over" : "Click again to start over", 2500);
  }
  function applyHints() {
    document.body.classList.toggle("hints", settings.hints);
    $("set-hints").checked = settings.hints;
  }
  function applySound() {
    $("set-sound").checked = settings.sound;
  }
  // How to play opens on the set that fits this device; the link at its bottom switches to the other.
  function openHelp() { $("help").dataset.controls = document.body.classList.contains("touch") ? "touch" : "keys"; pauseNow(); $("settings").hidden = true; $("menu").hidden = true; $("help").hidden = false; $("help-close").focus(); }
  function openSettings() { pauseNow(); $("settings").hidden = false; $("settings-close").focus(); }
  function openMenu() { pauseNow(); $("menu").hidden = false; $("menu-close").focus(); }
  function openEmails() { pauseNow(); $("emails").hidden = false; $("top-mail-input").focus(); }
  function closeOverlays() {
    ["help", "settings", "menu", "emails", "win"].forEach((o) => { $(o).hidden = true; });
    renderMail(); resume(); focusBoard();
  }

  $("btn-new").addEventListener("click", () => requestRestart(false));
  $("btn-help").addEventListener("click", openHelp);
  $("help-close").addEventListener("click", closeOverlays);
  document.querySelectorAll(".how-switch").forEach((b) => b.addEventListener("click", () => { $("help").dataset.controls = b.dataset.controls; $("help-close").focus(); }));
  $("btn-menu").addEventListener("click", openMenu);
  $("menu-close").addEventListener("click", closeOverlays);
  $("btn-settings").addEventListener("click", openSettings);
  $("settings-close").addEventListener("click", closeOverlays);
  $("btn-mail").addEventListener("click", openEmails);
  $("emails-close").addEventListener("click", closeOverlays);
  $("btn-admire").addEventListener("click", admire);
  $("btn-share").addEventListener("click", shareResult);
  // ?. : a phone can hold the last version's page for a while, without these two. The game must still start.
  $("btn-next")?.addEventListener("click", playNext);
  $("btn-ranks")?.addEventListener("click", () => showLeaderboard(finished.puzzle));
  $("admire-share").addEventListener("click", shareResult);
  $("admire-add").addEventListener("click", () => showWin());
  $("name-form").addEventListener("submit", submitName);
  $("btn-rename").addEventListener("click", () => { renderPlace(true); $("name-input").focus(); $("name-input").select(); });
  $("set-hints").addEventListener("change", (e) => { settings.hints = e.target.checked; saveSettings(); applyHints(); });
  $("btn-test-sound").addEventListener("click", () => {
    if (!settings.sound) { settings.sound = true; saveSettings(); applySound(); }
    sound.confirm();
    const status = $("audio-status");
    const report = () => {
      const s = sound.state();
      status.textContent = s === "running" ? "Audio engine running. If you heard two notes, sound works."
        : s === "suspended" ? "Audio engine is suspended by the browser. Click the board, then try again."
        : s === "not created" ? "No audio engine yet. Click the board, then try again."
        : "Audio unavailable in this browser (" + s + ").";
    };
    report(); setTimeout(report, 400);
  });
  $("set-sound").addEventListener("change", (e) => { settings.sound = e.target.checked; saveSettings(); applySound(); if (settings.sound) sound.confirm(); });
  [$("help"), $("settings"), $("menu"), $("emails"), $("win")].forEach((ov) => ov.addEventListener("click", (e) => { if (e.target === ov) (ov.id === "win" ? admire() : closeOverlays()); }));
  $("board-wrap").addEventListener("click", (e) => { if (!since && !won && !e.target.closest("#pause-mail")) { e.stopPropagation(); resume(); focusBoard(); } }, true);
  window.addEventListener("pagehide", () => { reportProgress(); if (since) saveGame(); });
  boardEl.addEventListener("focus", () => boardEl.classList.add("focused"));
  boardEl.addEventListener("blur", () => boardEl.classList.remove("focused"));

  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    if (view !== "play") {
      if (!$("win").hidden) { if (e.key === "Escape") admire(); return; }
      if (view === "leaderboard" && tag !== "select" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "ArrowLeft") stepPuzzle(-1); else if (e.key === "ArrowRight") stepPuzzle(1);
      }
      if (view === "home" && e.key === "Enter" && e.target === document.body) location.hash = "play";
      return;
    }
    const typing = tag === "input" || tag === "select" || tag === "textarea";
    const helpOpen = !$("help").hidden, winOpen = !$("win").hidden, settingsOpen = !$("settings").hidden || !$("menu").hidden || !$("emails").hidden;

    if (e.key === "Escape") { if (winOpen) admire(); else if (helpOpen || settingsOpen) closeOverlays(); else if (pendingRestart && Date.now() - pendingRestart < 2500) { pendingRestart = 0; toast(""); } else openSettings(); return; }
    if ((e.key === "?" || e.key === "F1") && !typing) { e.preventDefault(); helpOpen ? closeOverlays() : openHelp(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing && !helpOpen && !winOpen && !settingsOpen && since) { e.preventDefault(); undo(); return; }
    if (winOpen && e.key === "Tab") return;
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (helpOpen && e.key === "Tab") { e.preventDefault(); return; } // the close button is the only control
    if (helpOpen || settingsOpen) return;
    if (winOpen) return;

    const onBoard = e.target === document.body || e.target === boardEl || e.target === document.documentElement;
    const dir = KEY_DIRS[e.key];
    if (!since && !won) { // letters are hidden: the first key only brings them back
      if (onBoard && !["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) { e.preventDefault(); resume(); }
      return;
    }
    if (dir) { e.preventDefault(); arrow(dir, e.shiftKey); return; }
    if (e.key === "Tab" && onBoard) { e.preventDefault(); cycleMovable(e.shiftKey ? -1 : 1); return; }
    if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); undo(); return; }
    if (e.key === "Enter" && onBoard) { e.preventDefault(); requestRestart(true); return; }
    if (/^[a-zA-Z]$/.test(e.key)) { e.preventDefault(); jumpToLetter(e.key.toUpperCase()); return; }
  });

  // Test hook for automated browser tests, only on a local copy. It can't help anyone cheat: the
  // server replays every move from the board the game began with before accepting a score.
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.UW_DEBUG = {
    load(str) {
      const letters = str.split("").map((ch) => (ch === "." ? null : ch));
      newGame({ theme: theme.id, letters, moves: 0, history: [], elapsed: 0, won: false });
      resume();
    },
    state: () => ({ moves, found: [...found], won, cursor: cursor ? { idx: cursor.idx, letter: cursor.letter } : null, audio: sound.state(), soundOn: settings.sound })
  };

  // Hot reload (artifact viewer only): keep the board when the page is republished.
  const snapshot = () => ({
    theme: theme.id, letters: currentLetters(), opening, cursor: cursor ? cursor.idx : null,
    moves, history, elapsed: clock(), won
  });
  const start = (data) => {
    applyHints(); applySound();
    newGame(data && data.letters && data.letters.length === 64 ? data : savedGame(CURRENT) || undefined);
    route();
    window.addEventListener("hashchange", route);
  };
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(snapshot);
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || null);
})();
