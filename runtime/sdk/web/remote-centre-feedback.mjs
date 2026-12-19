// Feedback only. The shared remote-center.mjs still decides whether a pose is centred.
export const CENTRE_CUES = Object.freeze({ centred: "CENTERED", left: "← TURN, OR TAP CENTER", right: "TURN, OR TAP CENTER →", upright: "HOLD UPRIGHT TO CENTER" });
export function centreCue(centre, previous = "upright") {
  const upright = centre.tiltOff <= (previous === "upright" ? 12 : 18);
  return centre.centred ? "centred" : !upright ? "upright" : centre.headingOff > 0 ? "left" : "right";
}
export function createCentreHold() {
  let since = null, last = null, ticked = false;
  const reset = () => { since = last = null; ticked = false; };
  return {
    reset,
    update(centre, t, demonstration = false) {
      if (!centre.centred || !Number.isFinite(t) || demonstration) { reset(); return false; }
      if (last !== null && (t < last || t - last > 250)) reset();
      last = t;
      since ??= t;
      if (!ticked && t - since >= 150) { ticked = true; return true; }
      return false;
    },
  };
}
