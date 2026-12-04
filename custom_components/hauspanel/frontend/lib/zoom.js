// Digital zoom for a camera picture (#134): pinch between 1x and 5x, drag to move only while zoomed, double-tap
// toggles 1x and 2.5x, the mouse wheel zooms on a computer. The maths are plain functions so they can be tested
// without a browser; attachZoom() wires them to pointer events and a CSS transform.

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
export const TAP_ZOOM = 2.5;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;

/** The zoom factor kept between 1 and 5. */
export function clampScale(s) {
  if (!Number.isFinite(s)) return MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));
}

/**
 * The shift kept inside the picture: with the origin in the middle, a picture of width w at factor s may move
 * at most w * (s - 1) / 2 either way, so no empty edge ever shows. At 1x there is no shift at all.
 */
export function clampPan(x, y, s, w, h) {
  const mx = Math.max(0, (w * (s - 1)) / 2);
  const my = Math.max(0, (h * (s - 1)) / 2);
  const c = (v, m) => (m ? Math.min(m, Math.max(-m, v)) : 0);
  return { x: c(x, mx), y: c(y, my) };
}

/**
 * Zoom to factor `ns` around a point (px, py), measured from the middle of the box, so the spot under the
 * fingers or the mouse stays where it is. Returns the new { s, x, y }, already kept inside.
 */
export function zoomAbout({ s, x, y }, ns, px, py, w, h) {
  const n = clampScale(ns);
  const k = n / s;
  const p = clampPan(px - (px - x) * k, py - (py - y) * k, n, w, h);
  return { s: n, x: p.x, y: p.y };
}

/** Double tap: zoomed in goes back to 1x, at 1x it goes to 2.5x. */
export function toggleScale(s) {
  return s > MIN_ZOOM + 0.01 ? MIN_ZOOM : TAP_ZOOM;
}

/** One step of the mouse wheel: up zooms in, down zooms out, smooth for trackpads. */
export function wheelScale(s, deltaY) {
  return clampScale(s * Math.exp(-deltaY * 0.0015));
}

/**
 * Makes `box` zoomable; the transform goes on `target` (inside the box). Taps on buttons and the control pad
 * pass through untouched. Returns { scale(), reset() }.
 */
export function attachZoom(box, target, { ignore = "button, .hp-cam-pad, .hp-camfull-ctl, .hp-camfull-actions" } = {}) {
  let st = { s: 1, x: 0, y: 0 };
  const pts = new Map();
  let pinch = null;
  let drag = null;
  let lastTap = 0;
  let moved = false;
  let pinched = false;
  box.style.touchAction = "none";
  target.style.transformOrigin = "50% 50%";

  const apply = () => {
    target.style.transform = st.s > 1 ? `translate(${st.x}px, ${st.y}px) scale(${st.s})` : "";
    box.classList.toggle("zoomed", st.s > 1);
  };
  const rect = () => box.getBoundingClientRect();
  const rel = (cx, cy) => {
    const r = rect();
    return { px: cx - r.left - r.width / 2, py: cy - r.top - r.height / 2, w: r.width, h: r.height };
  };
  const dist = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const mid = () => {
    const [a, b] = [...pts.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  box.addEventListener("pointerdown", (e) => {
    if (e.target.closest?.(ignore)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    if (pts.size === 1) moved = pinched = false;
    if (pts.size === 2) {
      pinched = true;
      const m = mid();
      pinch = { d: dist(), s: st.s, x: st.x, y: st.y, ...m };
      drag = null;
      moved = true;
    } else if (pts.size === 1 && st.s > 1) {
      drag = { x: e.clientX, y: e.clientY, ox: st.x, oy: st.y };
    }
  });
  box.addEventListener("pointermove", (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) > TAP_SLOP) moved = true;
    if (pinch && pts.size >= 2) {
      const m = mid();
      const { px, py, w, h } = rel(pinch.cx, pinch.cy);
      const z = zoomAbout({ s: pinch.s, x: pinch.x, y: pinch.y }, (pinch.s * dist()) / (pinch.d || 1), px, py, w, h);
      // The pair may move as well while pinching.
      const pan = clampPan(z.x + m.cx - pinch.cx, z.y + m.cy - pinch.cy, z.s, w, h);
      st = { s: z.s, ...pan };
      apply();
      e.stopPropagation();
    } else if (drag) {
      const r = rect();
      st = { s: st.s, ...clampPan(drag.ox + e.clientX - drag.x, drag.oy + e.clientY - drag.y, st.s, r.width, r.height) };
      apply();
      e.stopPropagation();
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 1 && st.s > 1) {
      const [p] = pts.values();
      drag = { x: p.x, y: p.y, ox: st.x, oy: st.y };
    }
    if (pts.size) return;
    drag = null;
    if (st.s < 1.02) { st = { s: 1, x: 0, y: 0 }; apply(); }
    if (e.type !== "pointerup" || moved) { lastTap = 0; return; }
    const now = Date.now();
    if (now - lastTap < DOUBLE_TAP_MS) {
      lastTap = 0;
      const { px, py, w, h } = rel(e.clientX, e.clientY);
      const ns = toggleScale(st.s);
      st = ns === 1 ? { s: 1, x: 0, y: 0 } : zoomAbout(st, ns, px, py, w, h);
      apply();
    } else lastTap = now;
  };
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
  box.addEventListener("wheel", (e) => {
    if (e.target.closest?.(ignore)) return;
    e.preventDefault();
    const { px, py, w, h } = rel(e.clientX, e.clientY);
    st = zoomAbout(st, wheelScale(st.s, e.deltaY), px, py, w, h);
    if (st.s < 1.02) st = { s: 1, x: 0, y: 0 };
    apply();
  }, { passive: false });

  return {
    scale: () => st.s,
    // This touch was a pinch: when it ends it must not count as a swipe as well.
    pinched: () => pinched,
    reset() {
      st = { s: 1, x: 0, y: 0 };
      pts.clear();
      pinch = drag = null;
      apply();
    },
  };
}
