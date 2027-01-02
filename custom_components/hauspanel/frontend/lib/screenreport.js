// Tells Home Assistant whether this screen's screensaver is shown, once the screen has a name
// (Settings → Screen & effects → In Home Assistant): a binary sensor per screen, for automations such as dimming
// the tablet through Fully Kiosk. While the page is open it holds a subscription; closed, the sensor is unavailable.
import { saverLayout } from "./screensaver.js";

/** A random id for this screen, kept in its device settings. Works on plain http too (randomUUID doesn't). */
export const newScreenId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

/** "id|name" when this screen should report, "" when not (no name, or a layout without a screensaver). */
export function reportKey(dev, layout) {
  const name = String(dev?.screenName ?? "").trim();
  return name && dev?.screenId && saverLayout(layout) ? `${dev.screenId}|${name}` : "";
}

/** The panel element is its ctx (hass, settings.device, layout, isConnected). Call tick(shown) every second and stop() when it leaves. */
export function screenReport(ctx) {
  let key = "";
  let unsub = null;
  let sent = null; // what Home Assistant was last told; null = tell it again
  let readyOn = null;

  const stop = () => {
    key = "";
    sent = null;
    const u = unsub;
    unsub = null;
    u?.().catch?.(() => {});
  };

  const start = (k) => {
    const [screen_id, name] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
    const conn = ctx.hass.connection;
    // After a lost connection the subscription comes back by itself; the state is sent again.
    if (readyOn !== conn) {
      readyOn = conn;
      conn.addEventListener?.("ready", () => { sent = null; });
    }
    conn.subscribeMessage(() => {}, { type: "hauspanel/screen/subscribe", screen_id, name })
      .then((u) => {
        if (key !== k) return u();
        unsub = u;
        sent = null;
      })
      .catch((e) => console.warn("HausPanel: screen not reported to Home Assistant", e));
  };

  return {
    tick(shown) {
      // A tab switch is still heard after another dashboard took over: don't sign the screen in again.
      if (!ctx.isConnected) return;
      const k = reportKey(ctx.settings.device, ctx.layout);
      if (k !== key) {
        stop();
        key = k;
        if (k) start(k);
      }
      if (!unsub || shown === sent) return;
      sent = shown;
      ctx.hass.callWS({ type: "hauspanel/screen/state", screen_id: key.slice(0, key.indexOf("|")), saver: shown })
        .catch(() => { sent = null; });
    },
    stop,
  };
}
