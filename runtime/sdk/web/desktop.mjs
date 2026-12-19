import { surface, column, row, lcd, keys, keyboard, trackpad } from "../src/surface.mjs";

/** The supported older desktop packet, expressed with the same hardware as game surfaces. */
export function desktopSurface(view) {
  const textInput = view.textInput !== false;
  return surface({ id: "desktop/" + (textInput ? "text" : "pointer"), root: column([
    lcd({ id: "desktop-display", size: 116, title: view.title || "Your computer", entry: textInput,
      text: textInput ? "" : "Trackpad", sub: textInput ? "Type here, then SEND" : "Drag to move. Tap to click." }),
    row([
      column([
        trackpad({ id: "desktop-trackpad" }),
        keys([
          { id: "left-click", label: "LEFT", event: "desktop-click", payload: { button: 0 } },
          { id: "right-click", label: "RIGHT", event: "desktop-click", payload: { button: 1 } },
          ...[["Enter","ENTER"],["Escape","ESC"],["MediaPrevious","PREV"],["MediaPlayPause","PLAY"],["MediaNext","NEXT"],["VolumeMute","MUTE"]].map(([key,label]) => ({ id: "key-"+key, label, event: "desktop-key", payload: { key } })),
        ], { shape: "tile", columns: 4, size: 112 }),
      ], { weight: 1.2 }),
      ...(textInput ? [keyboard({ charset: "text", maxLength: 64, weight: 2.2, submit: { event: "desktop-text", label: "SEND" } })] : []),
    ]),
    keys([
      { id: "desktop-gamepad", label: "GAMEPAD", event: "desktop-gamepad" },
      { id: "desktop-exit", label: "DISCONNECT", event: "desktop-exit", color: "#c93439" },
    ], { shape: "tile", columns: 2, size: 76 }),
  ]) });
}

/** Keep the older computer's public `system` event contract. */
export function desktopEvent(name, payload, send) {
  const pair = value => { send("system", { ...value, down: true }); send("system", { ...value, down: false }); };
  if (name === "pointer") send("system", { action: "move", x: payload.dx, y: payload.dy });
  else if (name === "click") send("system", { action: "click", ...payload, button: payload.button === 2 ? 1 : payload.button });
  else if (name === "scroll") send("system", { action: "scroll", x: payload.dx, y: payload.dy });
  else if (name === "desktop-click") pair({ action: "click", button: payload.button });
  else if (name === "desktop-key") pair({ action: "key", key: payload.key });
  else if (name === "desktop-text") send("system", { action: "text", text: payload.text });
  else if (name === "desktop-gamepad") send("desktop-mode", { enabled: false });
}
