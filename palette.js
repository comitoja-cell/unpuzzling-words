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

  /** The CSS variables for a primary and a secondary color. */
  function palette(primary, secondary) {
    const text = mix(primary, light(primary) > light(secondary) ? "#ffffff" : "#000000", 0.67);
    return {
      "--gold": primary, "--brown": secondary, "--gold-rgb": parse(primary).join(", "), "--brown-rgb": parse(secondary).join(", "),
      "--tile": mix(secondary, primary, 0.16), "--tile-hover": mix(secondary, primary, 0.27), "--line": mix(secondary, primary, 0.33),
      "--text": text, "--text-dim": mix(mix(secondary, primary, 0.78), text, 0.35)
    };
  }
  // The 30 colors a puzzle can pick from: 15 bright, 15 deep. Released puzzles store the codes, so changing one here never repaints them.
  const COLORS = [
    ["Cream", "#f6ead0"], ["Butter", "#f7dc83"], ["Gold", "#d4a24c"], ["Marigold", "#f2a71b"], ["Tangerine", "#f58a3c"],
    ["Coral", "#f4796b"], ["Blush", "#f3b6b8"], ["Bubblegum", "#ee84b5"], ["Lilac", "#c4a5e6"], ["Periwinkle", "#97a9f0"],
    ["Sky", "#86c5ee"], ["Aqua", "#6fd3cf"], ["Mint", "#a3e0bd"], ["Lime", "#b5d84b"], ["Silver", "#c9ced6"],
    ["Cherry", "#9b1422"], ["Rust", "#7d3110"], ["Chestnut", "#55290f"], ["Espresso", "#2c1308"], ["Olive", "#474d14"],
    ["Forest", "#1d4428"], ["Pine", "#0f3a36"], ["Teal", "#0c5660"], ["Ocean", "#0f4c81"], ["Navy", "#142a55"],
    ["Midnight", "#12152b"], ["Indigo", "#33277a"], ["Plum", "#4f1d52"], ["Burgundy", "#5e1227"], ["Charcoal", "#2b2e33"]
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
