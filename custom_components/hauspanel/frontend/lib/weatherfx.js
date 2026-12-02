// Weather effects behind the dashboard (#92, Settings → Look, off by default): light rain, snow, or a flash
// now and then with a thunderstorm, following the weather. Plain CSS animation with a few elements, no canvas.
// Never in Lite mode, and the styles switch it off for prefers-reduced-motion.
import { h } from "./util.js";

/** The effect for a weather condition (Home Assistant's condition names, also Open-Meteo's mapped ones). */
export function fxKind(condition) {
  const c = String(condition || "");
  if (c === "lightning" || c === "lightning-rainy") return "storm";
  if (c === "snowy" || c === "snowy-rainy" || c === "hail") return "snow";
  if (c === "rainy" || c === "pouring") return "rain";
  return null;
}

/** How many drops or flakes: few, so an old tablet keeps up. */
export const FX_COUNT = { rain: 36, snow: 28, storm: 36 };

/** Whether the effect runs: switched on, not Lite. */
export const fxOn = (look, lite) => !!look?.weatherFx && !lite;

/** The layer: update(kind) builds the drops once per kind, null empties it. */
export function weatherLayer() {
  const el = h("div", { class: "hp-wfx", "aria-hidden": "true" });
  let cur = null;
  el.set = (kind) => {
    if (kind === cur) return;
    cur = kind;
    el.className = `hp-wfx ${kind || ""}`;
    if (!kind) { el.replaceChildren(); return; }
    const n = FX_COUNT[kind] || 0;
    const parts = [];
    for (let i = 0; i < n; i++) {
      const d = h("i", {});
      // Spread over the width, each with its own speed and delay, so it never looks like a pattern.
      d.style.left = `${(i * 97) % 100 + (i % 3) * 0.7}%`;
      d.style.animationDelay = `${-((i * 0.37) % 3).toFixed(2)}s`;
      d.style.animationDuration = `${kind === "snow" ? 7 + (i % 5) * 1.3 : 0.8 + (i % 4) * 0.18}s`;
      d.style.opacity = String(0.25 + (i % 5) * 0.08);
      parts.push(d);
    }
    if (kind === "storm") parts.push(h("b", { class: "flash" }));
    el.replaceChildren(...parts);
  };
  return el;
}
