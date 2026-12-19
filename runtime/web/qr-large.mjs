// The join code, large. Clicking the code in Add a phone (or Enter or Space on it) shows it over
// the studio as big as the window allows, for a phone across the room or a weaker camera. It is
// drawn again from the code's vector picture at that size, never a small picture stretched, and
// each square sits on whole screen pixels when that costs the code little size. The large code
// mirrors the small one: a new code (New code, one replacing an expired code, the code for another
// network) shows in it at once. A click anywhere, Escape or the Close key shuts it, and so does a
// phone arriving, so its join request or its first minute is seen.
const EDGE = 20; // the window's margin around the code's frame

export function mountLargeCode({ count = () => {} } = {}) {
  const $ = (id) => document.getElementById(id);
  const tile = $("qr-open"), small = $("qr"), smallRoom = $("room-code");
  const dialog = $("qr-dialog"), device = dialog.querySelector(".qr-device"), screen = dialog.querySelector(".qr-screen");
  const large = $("qr-large"), room = $("qr-large-room"), foot = dialog.querySelector(".qr-foot");
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Squares across the drawn code, its own two-square margin included: the SVG's viewBox, which
  // showCode() records as data-squares (the page may not fetch its own blob: URLs).
  let across = 0, openedAt = 0, present = null;

  function mirror() {
    room.textContent = smallRoom.textContent;
    const src = small.getAttribute("src");
    if (!src || src === large.getAttribute("src")) return;
    const replacing = !!large.getAttribute("src");
    across = Number(small.dataset.squares) || 0;
    large.src = src;
    fit();
    // A new code while it is open blinks in, like a screen redrawing.
    if (replacing && dialog.open && !reduced()) large.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }
  // The code takes the room the frame, its foot and the window's margin leave, with two more white
  // squares around it (a four-square quiet zone in all).
  function fit() {
    if (!dialog.open) return;
    const ratio = devicePixelRatio || 1, total = (across || 33) + 4;
    for (let pass = 0; pass < 2; pass++) { // the foot can wrap differently at the new width
      const frame = getComputedStyle(device);
      const sides = parseFloat(frame.paddingLeft) + parseFloat(frame.paddingRight);
      const stack = parseFloat(frame.paddingTop) + parseFloat(frame.paddingBottom) + (parseFloat(frame.rowGap) || 0) + foot.offsetHeight;
      const space = Math.max(96, Math.min(innerWidth - 2 * EDGE - sides, innerHeight - 2 * EDGE - stack));
      // Whole screen pixels per square, unless rounding down would cost the code over 6% of its size.
      let unit = Math.floor((space * ratio) / total) / ratio;
      if (!across || unit * total < space * 0.94) unit = space / total;
      dialog.style.setProperty("--qr-side", unit * (total - 4) + "px");
      dialog.style.setProperty("--qr-quiet", unit * 2 + "px");
    }
  }
  function open() {
    if (dialog.open || !small.getAttribute("src")) return;
    mirror();
    dialog.showModal();
    openedAt = performance.now();
    fit();
    count();
    if (reduced()) return;
    // It grows out of the small code, so it reads as the same code, larger.
    const from = tile.getBoundingClientRect(), to = screen.getBoundingClientRect(), box = device.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const x = to.left + to.width / 2, y = to.top + to.height / 2;
    device.style.transformOrigin = x - box.left + "px " + (y - box.top) + "px";
    device.animate([
      { transform: `translate(${from.left + from.width / 2 - x}px, ${from.top + from.height / 2 - y}px) scale(${from.width / to.width})`, opacity: 0.5 },
      { transform: "none", opacity: 1 },
    ], { duration: 220, easing: "cubic-bezier(.2,.8,.25,1)" });
  }
  // The focus goes back to the small code at once, so a join request opening next returns it there.
  function close() { if (!dialog.open) return; dialog.close(); tile.focus({ preventScroll: true }); }

  tile.addEventListener("click", open);
  // A click anywhere shuts it, except the second half of the double click that opened it.
  dialog.addEventListener("click", (e) => { if (e.detail > 1 && performance.now() - openedAt < 600) return; close(); });
  // Escape closes it natively (the dialog's cancel), after other Escape handlers have seen it open.
  dialog.addEventListener("close", () => {
    for (const a of device.getAnimations()) a.cancel();
    tile.focus({ preventScroll: true });
  });
  addEventListener("resize", fit);
  new MutationObserver(mirror).observe(small, { attributes: true, attributeFilter: ["src"] });
  new MutationObserver(mirror).observe(smallRoom, { childList: true, characterData: true, subtree: true });
  mirror();

  return {
    open,
    close,
    /** The room's phones, on every update: a phone that arrives while it is open shuts it. */
    update(rows) {
      const now = new Set(rows.filter((p) => p.connected).map((p) => p.id));
      if (present && dialog.open && [...now].some((id) => !present.has(id))) close();
      present = now;
    },
  };
}
