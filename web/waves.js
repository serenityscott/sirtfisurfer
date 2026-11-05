// ASCII ocean background.
//
// A full-window <canvas> sits behind the page and draws a grid of ASCII
// characters. Each character's shape and brightness come from a "water height"
// that combines slow rolling swells with ripples dropped by the mouse pointer.
// Behind the page's text blocks the water fades almost to nothing, so it never
// gets in the way of reading.
//
// Pauses when the tab is hidden, and holds still if the system asks for
// reduced motion.

(function () {
  const CELL = 14;                       // grid cell size in CSS pixels (font size)
  const CHARS = "  .-~~~^";              // calm -> crest
  const FPS = 24;                        // frame cap (plenty for gentle motion)
  const RIPPLE_LIFE = 3.2;               // seconds a ripple lasts
  const MAX_RIPPLES = 40;
  const TEXT_FADE = 0.12;                // water brightness kept behind text blocks
  const TEXT_SELECTORS = [               // blocks the water should stay out of
    ".site-title", ".status", ".search input", ".search .actions",
    ".results > *",
  ].join(",");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const canvas = document.createElement("canvas");
  canvas.id = "waves";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");

  let cols = 0, rows = 0, dpr = 1;
  let mask = new Float32Array(0);        // per-cell brightness multiplier (text fade)
  const ripples = [];                    // { x, y, t } in cell units / seconds
  let running = false, rafId = 0, lastFrame = 0, lastMaskUpdate = 0;
  let lastDrop = { x: -99, y: -99 };
  const start = performance.now();

  const now = () => (performance.now() - start) / 1000;

  // ---------------------------------------------------------------- sizing

  // The canvas size that matches the window right now.
  const wanted = () => [Math.round(window.innerWidth * (window.devicePixelRatio || 1)),
                        Math.round(window.innerHeight * (window.devicePixelRatio || 1))];

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;               // window not laid out yet (e.g. opened in the background)
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    cols = Math.ceil(w / CELL) + 1;
    rows = Math.ceil(h / CELL) + 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${CELL}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = "top";
    updateMask();
    if (!running) draw(0);              // still frame (reduced motion), redrawn at the new size
  }

  // Work out which cells sit behind text blocks (re-checked a few times a
  // second, since results change and the page scrolls).
  function updateMask() {
    mask = new Float32Array(cols * rows).fill(1);
    const pad = 6;
    for (const el of document.querySelectorAll(TEXT_SELECTORS)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.bottom < 0 || r.top > window.innerHeight) continue;
      const c0 = Math.max(0, Math.floor((r.left - pad) / CELL));
      const c1 = Math.min(cols - 1, Math.floor((r.right + pad) / CELL));
      const r0 = Math.max(0, Math.floor((r.top - pad) / CELL));
      const r1 = Math.min(rows - 1, Math.floor((r.bottom + pad) / CELL));
      for (let y = r0; y <= r1; y++) {
        for (let x = c0; x <= c1; x++) mask[y * cols + x] = TEXT_FADE;
      }
    }
    lastMaskUpdate = performance.now();
  }

  // ---------------------------------------------------------------- water

  // Rolling swells: two slow wave trains plus a gentle cross-wave.
  function swell(x, y, t) {
    return (
      0.55 * Math.sin(x * 0.16 - t * 0.9 + Math.sin(y * 0.11 + t * 0.25) * 1.8) +
      0.30 * Math.sin(x * 0.07 + y * 0.32 - t * 0.6) +
      0.15 * Math.sin((x + y) * 0.23 + t * 1.3)
    );
  }

  // Mouse ripples: rings that spread outward and fade.
  function ripple(x, y, t) {
    let h = 0;
    for (const r of ripples) {
      const age = t - r.t;
      const dx = x - r.x, dy = (y - r.y) * 1.6; // cells are taller than wide-ish
      const d = Math.sqrt(dx * dx + dy * dy);
      const front = age * 9;                     // ring speed, cells per second
      if (d > front + 2) continue;               // ring hasn't reached here yet
      h += Math.cos((d - front) * 0.9) * Math.exp(-age * 1.1) * Math.exp(-d * 0.07) * 1.4;
    }
    return h;
  }

  function draw(t) {
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    const n = CHARS.length - 1;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const rip = ripples.length ? ripple(x, y, t) : 0;
        const h = swell(x, y, t) * 1.3 + rip;    // swells roughly -1.3 .. 1.3, plus ripples
        const level = Math.max(0, Math.min(1, (h * 0.9 + 1) / 2));
        const ch = CHARS[Math.round(level * n)];
        if (ch === " ") continue;
        const fade = mask[y * cols + x];
        const glow = Math.min(1, Math.abs(rip) * 0.8);   // ripples shimmer a bit brighter
        const alpha = (0.08 + 0.34 * level * level + 0.35 * glow) * fade;
        if (alpha < 0.015) continue;
        // muted ocean colors: deep blue in troughs, teal on crests
        const r = Math.round(40 + 50 * level + 70 * glow);
        const g = Math.round(100 + 80 * level + 60 * glow);
        const b = Math.round(150 + 60 * level + 40 * glow);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.fillText(ch, x * CELL, y * CELL);
      }
    }
  }

  // ---------------------------------------------------------------- loop

  function frame(ms) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    if (ms - lastFrame < 1000 / FPS) return;
    lastFrame = ms;
    // Self-heal: if the page started before the window had a size (or the size
    // changed without a resize event), fit the canvas to the window again.
    const [ww, wh] = wanted();
    if (ww && wh && (canvas.width !== ww || canvas.height !== wh)) resize();
    const t = now();
    while (ripples.length && t - ripples[0].t > RIPPLE_LIFE) ripples.shift();
    if (ms - lastMaskUpdate > 300) updateMask();
    draw(t);
  }

  function startWaves() {
    canvas.style.display = "block";
    resize();
    if (reduceMotion.matches) {      // one still frame, no animation
      running = false;
      draw(0);
      return;
    }
    if (!running) {
      running = true;
      rafId = requestAnimationFrame(frame);
    }
  }


  // ---------------------------------------------------------------- events

  window.addEventListener("pointermove", (ev) => {
    if (!running) return;
    const x = ev.clientX / CELL, y = ev.clientY / CELL;
    // drop a new ripple every couple of cells of movement
    if (Math.hypot(x - lastDrop.x, y - lastDrop.y) < 2.2) return;
    lastDrop = { x, y };
    ripples.push({ x, y, t: now() });
    if (ripples.length > MAX_RIPPLES) ripples.shift();
  }, { passive: true });

  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resize(); });
  window.addEventListener("scroll", updateMask, { passive: true });
  reduceMotion.addEventListener?.("change", startWaves);

  startWaves();
})();
