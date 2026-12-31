import { pairingLabel as translate } from "./pairing-language.mjs";

// The same stencil fits a 16 by 10 cap on the Remote and a larger dash key.
const sign = '<svg viewBox="0 0 16 10" aria-hidden="true" shape-rendering="crispEdges"><path fill="currentColor" fill-rule="evenodd" d="M1 0H15V1H16V9H15V10H1V9H0V1H1Z M5 2H11V8H5Z M2 4H3V5H4V6H3V7H2V6H1V5H2Z M12 5H13V6H12Z M14 4H15V5H14Z"/></svg>';

export function practiceButton(press, button = document.createElement("button")) {
  button.type = "button";
  button.classList.add("practice-key");
  button.setAttribute("aria-label", translate("Practice"));
  button.setAttribute("aria-description", translate("Small games on this phone"));
  button.innerHTML = sign;
  const name = document.createElement("span");
  name.textContent = translate("PRACTICE");
  button.append(name);
  // A press on the orange key must not reach a pad or stick underneath.
  button.onpointerdown = e => { if (button.closest(".pad,.remote")) e.stopPropagation(); };
  button.onclick = press;
  return button;
}

// A translated name may be wider than the cap. Keep the stencil at its original size.
export function fitPracticeLabel(button) {
  const name = button.querySelector("span");
  if (!name?.offsetWidth) return;
  const scale = Math.min(1, (button.clientWidth - 10) / name.offsetWidth);
  name.style.transform = scale < 1 ? "scaleX(" + scale + ")" : "";
}

// The cap and its name share a layout with the painted keys. Keep the soft light
// on a layer of its own, so it never requires a repaint of the shell.
export function placePracticeButton(button, parent, { x, y, w, h }, scale, offset = 0) {
  if (button.parentElement !== parent) parent.append(button);
  Object.assign(button.style, { left: x * scale + "px", top: y * scale + offset + "px",
    width: w * scale + "px", height: h * scale + "px", fontSize: Math.min(14, w / 8) * scale + "px" });
  fitPracticeLabel(button);
}

// Keep the button fixed against the glass. Only the rubber moves into the slot.
export function placeCartridge(button, parent, { home: key, screen: { scale, offset = 0 } }) {
  if (!button.firstElementChild.classList.contains("cartridge")) {
    const cap = document.createElement("span");
    cap.className = "cartridge";
    cap.append(...button.childNodes);
    button.append(cap);
    // Touch browsers can defer :active until they recognise a tap.
    button.addEventListener("pointerdown", () => button.classList.add("pressed"));
    button.onpointerup = button.onpointercancel = button.onpointerleave = () => button.classList.remove("pressed");
  }
  if (button.parentElement !== parent) parent.append(button);
  Object.assign(button.style, { left: key.x * scale + "px", width: key.w * scale + "px", height: key.hitHeight + "px" });
  const cap = button.firstElementChild, name = cap.lastElementChild;
  Object.assign(cap.style, { top: key.y * scale + offset + "px", width: key.w + "px", height: key.h + "px", scale });
  // Leave the grip ribs, the 16-pixel stamp and its gap at full size.
  const room = key.w - 58 - 16 * 1.8 - 8;
  name.style.fontSize = "";
  const width = name.offsetWidth;
  if (width > room) name.style.fontSize = 14 * room / width + "px";
}

export function practiceReminder(available, show) {
  let timer, hint = false;
  function alternate() {
    if (!available()) return reset();
    show(hint = !hint);
    timer = setTimeout(alternate, 4000);
  }
  function reset() {
    clearTimeout(timer);
    if (hint) show(hint = false);
    if (available()) timer = setTimeout(alternate, 6000);
  }
  for (const event of ["pointerdown", "keydown", "visibilitychange"]) document.addEventListener(event, reset, true);
  return reset;
}
