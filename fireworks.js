/* Unpuzzling Words — the fireworks after New Year's Eve is finished. game.js loads this file for that puzzle only.

   UW_FIREWORKS({ text, bang }) draws over the finished board and resolves when it's over: rockets, then one last burst that
   spells `text`. A tap or a key ends it early. bang(kind, delay) plays "whistle", "boom" or "finale", `delay` seconds from now. */
(() => {
  "use strict";
  const COLORS = [["#ffffff", "#c6cbd2"], ["#ffd76a", "#fff3c4"], ["#f2b8c6", "#ffffff"], ["#9fc3ff", "#ffffff"]], TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a), pick = (list) => list[Math.floor(Math.random() * list.length)];
  // When each rocket goes up (seconds), and where it bursts: across, down, size.
  const ROCKETS = [[0, 0.3, 0.3, 1], [0.35, 0.72, 0.22, 1.1], [0.8, 0.5, 0.4, 0.8], [1.15, 0.18, 0.2, 0.9], [1.4, 0.84, 0.36, 1], [1.75, 0.38, 0.18, 1.2], [1.95, 0.64, 0.32, 0.9],
    [2.6, 0.14, 0.62, 0.8], [2.85, 0.86, 0.58, 0.8], [3.15, 0.5, 0.74, 0.9], [3.5, 0.24, 0.12, 0.7], [3.7, 0.78, 0.1, 0.7]]; // the last five go off around the text
  const RISE = 0.65, LAST = 2.75, OVER = 6.1;

  // Points that draw the text, taken from the pixels of the real letters.
  function pointsOf(text, W, H) {
    const c = document.createElement("canvas"), w = (c.width = Math.round(Math.min(W * 0.88, 640))), h = (c.height = Math.round(w * 0.42)), g = c.getContext("2d", { willReadFrequently: true });
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff";
    let size = h; g.font = `900 ${size}px Cinzel, Georgia, serif`; size *= Math.min(1, (w * 0.96) / g.measureText(text).width); g.font = `900 ${size}px Cinzel, Georgia, serif`;
    g.fillText(text, w / 2, h / 2);
    const px = g.getImageData(0, 0, w, h).data, step = Math.max(4.4, w / 96), out = [];
    for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) if (px[(Math.floor(y) * w + Math.floor(x)) * 4 + 3] > 130) out.push([(W - w) / 2 + x, H * 0.36 - h / 2 + y]);
    return out;
  }

  globalThis.UW_FIREWORKS = ({ text, bang }) => new Promise((resolve) => {
    const cv = document.createElement("canvas"), ctx = cv.getContext("2d"), scale = Math.min(2, devicePixelRatio || 1);
    cv.setAttribute("aria-hidden", "true");
    cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:40;cursor:pointer;touch-action:none";
    document.body.append(cv);
    let W, H, sparks = [], next = 0, spelled = false, last = 0, begun = 0, done = false;
    const size = () => { W = innerWidth; H = innerHeight; cv.width = W * scale; cv.height = H * scale; ctx.setTransform(scale, 0, 0, scale, 0, 0); };
    size(); addEventListener("resize", size);
    ROCKETS.forEach(([at], i) => { if (i % 2 === 0 && at < 2) bang("whistle", at); bang("boom", at + RISE); }); bang("finale", LAST);

    const spark = (x, y, vx, vy, life, color, more) => sparks.push({ x, y, vx, vy, age: 0, life, color, size: 2, drag: 1.7, pull: 95, ...more });
    function burst(x, y, big, [main, tip]) {
      const reach = Math.min(W, H) * 0.82 * big, ring = Math.random() < 0.25, count = ring ? 84 : 132;
      sparks.push({ flash: true, x, y, vx: 0, vy: 0, age: 0, life: 0.28, color: main, size: reach * 0.55, drag: 0, pull: 0 });
      for (let i = 0; i < count; i++) { const a = (i / count) * TAU + rand(-0.05, 0.05), v = reach * (ring ? rand(0.92, 1) : Math.sqrt(rand(0.06, 1))); spark(x, y, Math.cos(a) * v, Math.sin(a) * v, rand(1, 1.9), i % 4 ? main : tip, { size: rand(1.8, 3.1) }); }
    }
    function spell() {
      const cx = W / 2, cy = H * 0.36;
      sparks.push({ flash: true, x: cx, y: cy, vx: 0, vy: 0, age: 0, life: 0.45, color: "#fff3c4", size: Math.min(W, H) * 0.5, drag: 0, pull: 0 });
      for (const [tx, ty] of pointsOf(text, W, H)) sparks.push({ x: cx, y: cy, keep: true, fx: cx, fy: cy, tx: tx + rand(-0.8, 0.8), ty: ty + rand(-0.8, 0.8), vx: 0, vy: 0, age: 0, life: rand(2.7, 3.3), hold: rand(2.05, 2.35), color: Math.random() < 0.72 ? "#ffd76a" : "#ffffff", size: Math.max(2.1, Math.min(W, 640) / 190), drag: 0.8, pull: 150 });
    }
    function end() {
      if (done) return; done = true;
      removeEventListener("resize", size); removeEventListener("keydown", skip, true); clearTimeout(rescue);
      cv.style.pointerEvents = "none"; cv.style.transition = "opacity 0.3s"; cv.style.opacity = "0"; setTimeout(() => cv.remove(), 320); resolve();
    }
    // A double tap on the last move shouldn't skip the whole thing.
    const skip = (e) => { if (e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.stopPropagation(); if (performance.now() - begun > 600) end(); };
    cv.addEventListener("click", skip); addEventListener("keydown", skip, true);
    const rescue = setTimeout(end, OVER * 1000 + 2500); // a tab in the background draws nothing, so the pop-up can't wait for the last frame

    function frame(now) {
      if (done) return;
      if (!begun) begun = last = now;
      const t = (now - begun) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
      ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = `rgba(4, 6, 18, ${0.9 * Math.min(1, t / 0.4)})`; ctx.fillRect(0, 0, W, H); // night falls over the board
      ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
      ROCKETS.forEach(([at, across, down, big], i) => {
        const k = (t - at) / RISE; if (k < 0 || i < next) return;
        const x = W * (0.5 + (across - 0.5) * (0.7 + 0.3 * Math.min(1, k))), up = 1 - (1 - Math.min(1, k)) ** 2, y = H + (H * down - H) * up;
        if (k >= 1) { next = i + 1; burst(W * across, H * down, big, COLORS[i % COLORS.length]); return; }
        ctx.globalAlpha = 0.9; ctx.strokeStyle = "#ffe9b0"; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - (across - 0.5) * 6, y + 26 * (1 - k) + 6); ctx.stroke();
      });
      if (!spelled && t >= LAST) { spelled = true; spell(); }
      sparks = sparks.filter((p) => (p.age += dt) < p.life);
      if (spelled && t < LAST + 2.4) { const g = ctx.createRadialGradient(W / 2, H * 0.36, 0, W / 2, H * 0.36, Math.min(W * 0.62, 460)); g.addColorStop(0, "#8a5a10"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.globalAlpha = 0.42 * Math.min(1, (LAST + 2.4 - t) / 0.4); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); } // a warm glow behind the text
      for (const p of sparks) {
        const left = 1 - p.age / p.life;
        if (p.flash) { const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size); g.addColorStop(0, p.color); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.globalAlpha = 0.5 * left; ctx.fillStyle = g; ctx.fillRect(p.x - p.size, p.y - p.size, p.size * 2, p.size * 2); continue; }
        const ox = p.x, oy = p.y;
        if (p.hold && p.age < p.hold) { const k = 1 - (1 - Math.min(1, p.age / 0.55)) ** 3; p.x = p.fx + (p.tx - p.fx) * k; p.y = p.fy + (p.ty - p.fy) * k; } // flies to its place in the text, and stays
        else { const slow = Math.exp(-p.drag * dt); p.vx *= slow; p.vy = p.vy * slow + p.pull * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
        ctx.globalAlpha = p.hold ? (p.age < p.hold ? rand(0.8, 1) : Math.max(0, left * 3.4)) : Math.min(1, left * 1.7) * (left < 0.4 ? rand(0.35, 1) : 1); // the last of it crackles
        if (ctx.globalAlpha > 1) ctx.globalAlpha = 1;
        const vx = p.keep ? (p.x - ox) / Math.max(dt, 0.001) : p.vx, vy = p.keep ? (p.y - oy) / Math.max(dt, 0.001) : p.vy, tail = 0.085;
        if (vx * vx + vy * vy > 900) { // a glowing tail, then a bright head
          const a = ctx.globalAlpha; ctx.strokeStyle = p.color; ctx.globalAlpha = a * 0.38; ctx.lineWidth = p.size * 0.9; ctx.beginPath(); ctx.moveTo(p.x - vx * tail, p.y - vy * tail); ctx.lineTo(p.x, p.y); ctx.stroke();
          ctx.globalAlpha = a; ctx.lineWidth = p.size; ctx.beginPath(); ctx.moveTo(p.x - vx * 0.02, p.y - vy * 0.02); ctx.lineTo(p.x, p.y); ctx.stroke();
        } else { ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 0.75, 0, TAU); ctx.fill(); }
      }
      if (t < OVER) requestAnimationFrame(frame); else end();
    }
    requestAnimationFrame(frame);
  });
})();
