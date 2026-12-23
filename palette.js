/* Unpuzzling Words — every color on the site, worked out from a puzzle's two. Used by the game and the Workshop. */
(() => {
  "use strict";
  const parse = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (c) => "#" + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, t) => { const A = parse(a), B = parse(b); return hex(A.map((x, i) => x + (B[i] - x) * t)); };
  const light = (h) => { const [r, g, b] = parse(h).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  /** How easily two colors read against each other, 1 to 21. Text needs 4.5. */
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const NEEDED = 4.5;

  // The level pills' own colors (.level in styles.css). One that would melt into the page behind it gets a thin outline.
  const LEVELS = { easy: "#3a7a3c", medium: "#b55400", hard: "#cb2c20", extra: "#86121a" };
  const outlines = (back, ink, name) => Object.fromEntries(Object.entries(LEVELS).map(([k, c]) => [`--${name}-${k}`, contrast(c, back) < 1.5 ? ink : "transparent"]));

  /** The CSS variables for a primary and a secondary color. */
  function palette(primary, secondary) {
    const text = mix(primary, light(primary) > light(secondary) ? "#ffffff" : "#000000", 0.67);
    return {
      "--gold": primary, "--brown": secondary, "--gold-rgb": parse(primary).join(", "), "--brown-rgb": parse(secondary).join(", "),
      "--tile": mix(secondary, primary, 0.16), "--tile-hover": mix(secondary, primary, 0.27), "--line": mix(secondary, primary, 0.33),
      "--text": text, "--text-dim": mix(mix(secondary, primary, 0.78), text, 0.35),
      ...outlines(secondary, primary, "edge"), ...outlines(primary, secondary, "rim") // on the board's background, and on the home page's
    };
  }
  // The 50 colors a puzzle can pick from. Each column is one family, so the Workshop shows them in rows of 10:
  // light, plain, dark, then more light and more deep. Released puzzles store the codes, so changing one here never repaints them.
  const COLORS = [
    ["Light red", "#ff9d96"], ["Light orange", "#ffbe85"], ["Light yellow", "#fff0a3"], ["Light green", "#a5dfa0"], ["Light teal", "#93dcd4"], ["Light blue", "#a3cdfa"], ["Light purple", "#cdb4f5"], ["Light pink", "#ffc7da"], ["Tan", "#d8b98f"], ["White", "#ffffff"],
    ["Red", "#c9181f"], ["Orange", "#f5811f"], ["Yellow", "#ffd429"], ["Green", "#18702f"], ["Teal", "#0a6a6c"], ["Blue", "#1c5fd4"], ["Purple", "#7434bd"], ["Pink", "#f26ba5"], ["Brown", "#7d4a22"], ["Gray", "#5a5f66"],
    ["Dark red", "#8f1218"], ["Dark orange", "#a84300"], ["Mustard", "#c99a12"], ["Dark green", "#11532a"], ["Dark teal", "#0a4b4e"], ["Dark blue", "#123a8c"], ["Dark purple", "#46207d"], ["Dark pink", "#b01f64"], ["Dark brown", "#4a2a12"], ["Black", "#000000"],
    ["Coral", "#f9766a"], ["Peach", "#ffd3b0"], ["Gold", "#d4a24c"], ["Lime", "#b3dc3c"], ["Mint", "#bff0d4"], ["Sky", "#63bdf2"], ["Lavender", "#e2d6fb"], ["Magenta", "#bd1f92"], ["Cream", "#f7ecd2"], ["Silver", "#c6cbd2"],
    ["Maroon", "#5c0f1c"], ["Rust", "#74300f"], ["Olive", "#4c5216"], ["Forest", "#0f3a20"], ["Aqua", "#4fd6d6"], ["Navy", "#10244f"], ["Indigo", "#2b2272"], ["Plum", "#4f1742"], ["Espresso", "#2c1308"], ["Charcoal", "#2b2e33"]
  ].map(([name, code]) => ({ name, code }));
  const works = (a, b) => contrast(a, b) >= NEEDED;
  const apart = (a, b) => { const A = parse(a), B = parse(b); return Math.hypot(...A.map((x, i) => x - B[i])); };
  const nearest = (code, list = COLORS) => list.slice().sort((a, b) => apart(a.code, code) - apart(b.code, code))[0];
  /** The color closest to `change` that reads well with `keep`. */
  const fix = (keep, change) => nearest(change, COLORS.filter((c) => works(keep, c.code))).code;
  /** Paints the page in a puzzle's colors. Coffee's are the ones already in styles.css. */
  function paint(p) {
    const root = document.documentElement.style, own = palette(p.primary, p.secondary), first = p.primary === "#d4a24c" && p.secondary === "#2c1308";
    for (const k in own) first ? root.removeProperty(k) : root.setProperty(k, own[k]);
  }
  globalThis.UW_PALETTE = { palette, paint, COLORS, works, nearest, fix };
})();
