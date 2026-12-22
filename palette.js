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
      "--gold": primary, "--brown": secondary,
      "--tile": mix(secondary, primary, 0.16), "--tile-hover": mix(secondary, primary, 0.27), "--line": mix(secondary, primary, 0.33),
      "--text": text, "--text-dim": mix(mix(secondary, primary, 0.78), text, 0.35)
    };
  }
  /** The nearest pair that reads well: pushes the two apart, the secondary color first. */
  function readable(primary, secondary) {
    const up = light(primary) >= light(secondary), ends = up ? ["#ffffff", "#000000"] : ["#000000", "#ffffff"];
    let p = primary, s = secondary;
    for (let t = 0; t <= 1 && contrast(p, s) < NEEDED + 0.1; t += 0.04) s = mix(secondary, ends[1], Math.min(t, 0.8));
    for (let t = 0; t <= 1 && contrast(p, s) < NEEDED + 0.1; t += 0.04) p = mix(primary, ends[0], t);
    return { primary: p, secondary: s };
  }
  globalThis.UW_PALETTE = { palette, contrast, readable, NEEDED };
})();
