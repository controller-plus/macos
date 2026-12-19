// The phone's safe area (notch, home bar), read from CSS env() with viewport-fit=cover, mapped onto
// the controller's own edges when the page is turned 90 degrees to fill a portrait screen (see
// #turn in controller.css: turned 90, the page's top edge is the controller's left edge).
export function safeAreaReader(doc = globalThis.document) {
  let probe = null;
  return function read(turn = 0) {
    if (!doc?.body) return { left: 0, right: 0, bottom: 0 };
    if (!probe || !probe.isConnected) {
      probe = doc.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;"
        + "padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
      doc.body.append(probe);
    }
    const cs = getComputedStyle(probe), v = (k) => parseFloat(cs[k]) || 0;
    return mapSafeArea({ top: v("paddingTop"), right: v("paddingRight"), bottom: v("paddingBottom"), left: v("paddingLeft") }, turn);
  };
}
/** The page's insets as the controller's left, right and bottom, for a page turned by `turn`. */
export function mapSafeArea({ top = 0, right = 0, bottom = 0, left = 0 }, turn = 0) {
  if (turn === 90) return { left: top, right: bottom, bottom: left };
  if (turn === -90) return { left: bottom, right: top, bottom: right };
  return { left, right, bottom };
}
