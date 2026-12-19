// Keep long text on the glass. The surrounding hardware keys also work without touch scrolling.
export function bindLCDScroll(viewport, up, down, { keepPosition = () => false } = {}) {
  const update = () => {
    up.disabled = viewport.scrollTop < 1;
    down.disabled = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2;
  };
  const move = direction => { viewport.scrollBy({ top: direction * Math.max(24, viewport.clientHeight * .72), behavior: "instant" }); update(); };
  up.onclick = () => move(-1);
  down.onclick = () => move(1);
  viewport.addEventListener("scroll", update, { passive: true });
  const resize = new ResizeObserver(update); resize.observe(viewport);
  const changes = new MutationObserver(() => { if (!keepPosition()) viewport.scrollTop = 0; update(); });
  changes.observe(viewport, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  update();
  return { update, reset() { viewport.scrollTop = 0; update(); }, destroy() { resize.disconnect(); changes.disconnect(); viewport.removeEventListener("scroll", update); } };
}
