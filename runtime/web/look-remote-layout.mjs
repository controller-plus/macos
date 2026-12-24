// The phone's own Remote layout (../sdk/web/remote-layout.mjs), for the studio's pictures of it.
import { remoteLayout } from "../sdk/web/remote-layout.mjs";

/** The layout for the settings a picture is drawn with. A game that wants the stick under the other thumb
 *  gets its own keys and stick, as on the phone; `count` is 0 when a picture shows no key at all. */
export function previewRemote(width, height, { hand = "right", remoteButtons = "2", remoteStick = false, view } = {}) {
  const apart = view?.stickHand === "other" && view.stick === true && Array.isArray(view.buttons), chosen = String(remoteButtons);
  const count = apart ? view.buttons.length : ["off", "0"].includes(chosen) ? 0 : ["1", "one"].includes(chosen) ? 1 : 2;
  const stick = apart || !!remoteStick;
  return { ...remoteLayout(width, height, { hand, buttons: count || 1, stick, stickHand: apart ? "other" : "same" }), hand, count, stick };
}

/** A phone's Remote in a box of the page: its size in the phone's pixels (sideways in a wide box) and where it
 *  goes, as large as the box allows. A box of another shape keeps the Remote's proportions, in the middle. */
export function remoteFit(w, h) {
  const [width, height] = w > h * 1.12 ? [796, 366] : [350, 750], scale = Math.min(w / width, h / height);
  return { l: { width, height }, v: { scale, x: (w - width * scale) / 2, y: (h - height * scale) / 2 } };
}
