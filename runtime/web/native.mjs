// The studio is a native app's window, not a web page: no browser menu, no dragging pictures
// or links out, no page zoom. Text fields keep their normal editing behavior.
const editable = (t) => t?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])');
document.addEventListener("pointerdown", () => document.body.classList.remove("keyboard-focus"), true);
document.addEventListener("keydown", e => { if (["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Escape", "Enter", " "].includes(e.key)) document.body.classList.add("keyboard-focus"); }, true);
document.addEventListener("contextmenu", (e) => { if (!editable(e.target)) e.preventDefault(); });
document.addEventListener("dragstart", (e) => { if (e.target.closest?.("img, a")) e.preventDefault(); });
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && ["+", "=", "-", "_", "0"].includes(e.key)) e.preventDefault();
});
// Ctrl + wheel zooms a browser page. Not in the Mac window: the app already turns page zoom off
// there, and WebKit stops wheel scrolling entirely when a blocking wheel listener meets the
// no-rubber-band rule below (overscroll-behavior: none), so the studio would not scroll.
if (!document.documentElement.classList.contains("mac-window"))
  document.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
for (const type of ["gesturestart", "gesturechange"]) document.addEventListener(type, (e) => e.preventDefault());

// Picture choices behave like native radio groups: Tab enters once, arrows choose an item.
function radios() {
  for (const group of document.querySelectorAll('[role="radiogroup"], [role="tablist"]')) {
    const items = [...group.querySelectorAll('[role="radio"], [role="tab"]')].filter(item => !item.disabled);
    const selected = items.find(item => item.getAttribute('aria-checked') === 'true' || item.getAttribute('aria-selected') === 'true') || items[0];
    for (const item of items) item.tabIndex = item === selected ? 0 : -1;
  }
}
new MutationObserver(radios).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-checked', 'aria-selected', 'disabled'] });
radios();
document.addEventListener('keydown', event => {
  const item = event.target.closest?.('[role="radio"], [role="tab"]');
  const group = item?.closest('[role="radiogroup"], [role="tablist"]');
  if (!group || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const items = [...group.querySelectorAll('[role="radio"], [role="tab"]')].filter(el => !el.disabled);
  const index = items.indexOf(item);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + items.length) % items.length;
  event.preventDefault();
  items[next]?.focus(); items[next]?.click();
});
