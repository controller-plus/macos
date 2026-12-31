import { clamp } from "../src/controls.mjs";
import { padPoint } from "./gamepad-layout.mjs";
import { pairingLabel as translate } from "./pairing-language.mjs";
import { SHELF, PAUSED, RESULT } from "./practice.mjs";

export function picturePoint(x, y, rect, turn, w, h) {
  const [u, v] = padPoint(x, y, rect, { scale: 1, x: 0, y: 0 }, turn);
  return [clamp(Math.floor(u * w / (turn ? rect.height : rect.width)), 0, w - 1),
    clamp(Math.floor(v * h / (turn ? rect.width : rect.height)), 0, h - 1)];
}

// A separate bitmap lets the game run at 60 Hz without invalidating the controls or
// the finish. The layer rotates with the controller, including in portrait lock.
export function createPracticeDisplay(practice, turn, hasMotion) {
  const glass = document.createElement("div"), canvas = document.createElement("canvas");
  glass.className = "practice-glass";
  canvas.setAttribute("aria-hidden", "true");
  glass.append(canvas);
  const ctx = canvas.getContext("2d", { alpha: false });
  let raf = 0, previous, paused = true, spoken = "", contact;
  const point = e => picturePoint(e.clientX, e.clientY, glass.getBoundingClientRect(), turn(), practice.core.width, practice.core.height);
  glass.onpointerdown = e => {
    e.stopPropagation();
    if (paused || contact || e.button > 0) return;
    e.preventDefault();
    glass.setPointerCapture(e.pointerId);
    contact = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  glass.onpointermove = e => {
    if (e.pointerId !== contact?.id || practice.mode !== "remote" || hasMotion()) return;
    if (!contact.drag && Math.hypot(e.clientX - contact.x, e.clientY - contact.y) < 5) return;
    contact.drag = true;
    const [x, y] = point(e);
    practice.drag(x * 2 / practice.core.width - 1, y * 2 / practice.core.height - 1);
  };
  glass.onpointerup = e => {
    if (contact?.id !== e.pointerId) return;
    if (!contact.drag && !paused) practice.core.tap(...point(e));
    contact = null;
  };
  glass.onlostpointercapture = glass.onpointercancel = e => { if (contact?.id === e.pointerId) contact = null; };
  const targets = [0, .5, 1].map(fraction => {
    const key = document.createElement("button");
    key.type = "button";
    key.className = "pad-control practice-action";
    key.onclick = e => {
      if (!paused && e.detail === 0) practice.core.tap((practice.core.width - 1) * fraction, practice.core.height / 2);
    };
    glass.append(key);
    return key;
  });
  targets[0].setAttribute("aria-label", translate("Previous game"));
  targets[2].setAttribute("aria-label", translate("Next game"));
  targets[1].setAttribute("aria-live", "polite");
  function draw() {
    const p = practice.core;
    p.draw(ctx, 0, 0, canvas.width, canvas.height);
    const state = [practice.mode, p.phase, p.choice].join("/");
    if (spoken === state) return;
    spoken = state;
    const game = p.game(), shelf = p.phase === SHELF && p.count > 1;
    targets[0].hidden = targets[2].hidden = !shelf;
    const side = shelf ? 28 / p.width * 100 + "%" : "0";
    targets[0].style.width = targets[2].style.width = side;
    targets[1].style.left = targets[1].style.right = side;
    const action = p.phase === SHELF ? translate("PLAY") : p.phase === PAUSED ? translate("PAUSED") : p.phase === RESULT ? translate("AGAIN") : "";
    targets[1].setAttribute("aria-label", [translate(game.name), p.spoken(game.how), action].filter(Boolean).join(". "));
  }
  function frame(now) {
    const elapsed = previous == null ? 0 : (now - previous) / 1000;
    previous = now;
    if (practice.step(elapsed) && glass.isConnected) draw();
    if (!paused) raf = requestAnimationFrame(frame);
  }
  return {
    place(parent, l) {
      if (!practice.core) return;
      spoken = ""; // Re-read the instructions if the player changed the lettering.
      const { x, y, w, h } = l.glass, scale = l.screen?.scale ?? (l.landscape == null ? l.scale : 1);
      const width = practice.core.width * l.z, height = practice.core.height * l.z;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      Object.assign(glass.style, { left: x * scale + "px", top: (y * scale + (l.screen?.offset || 0)) + "px",
        width: w * scale + "px", height: h * scale + "px" });
      if (glass.parentElement !== parent) parent.append(glass);
      draw();
    },
    get charge() { return practice.core?.charge ?? 1; }, // the round can be over before the keys are let go
    setPaused(value) {
      practice.setPaused(value);
      if (value === paused) return;
      paused = value;
      previous = contact = null;
      if (paused) cancelAnimationFrame(raf);
      else raf = requestAnimationFrame(frame);
    },
    destroy() { paused = true; cancelAnimationFrame(raf); glass.remove(); },
  };
}
