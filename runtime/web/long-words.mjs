// A short label keeps its words whole: what does not fit beside the others goes to the next line. A word that is
// wider than its box is first written a little smaller (.snug) and only then split, with a hyphen where the
// language has one (.long-word). Safari's engine, which draws the Mac window, splits "vibra-tion" on its own.
const LABELS = '.kind-tile b,.input-key,.mix-tile span,.feel-choice,.tile-name,.feel-phone .inspector-field>:is(span,.option-label)';
const px = n => parseFloat(n) || 0;

// The "?" beside a label does not count: it may stand in the gap. A tile for what a button sends has two lines,
// and the two keys of the switch above it stay inside their bar.
function tooWide(label) {
  const s = getComputedStyle(label), b = label.getBoundingClientRect(), range = document.createRange();
  const left = b.left + px(s.borderLeftWidth) + px(s.paddingLeft) - 1, right = b.right - px(s.borderRightWidth) - px(s.paddingRight) + 1;
  const words = document.createTreeWalker(label, NodeFilter.SHOW_TEXT), lines = new Set();
  while (words.nextNode()) {
    if (words.currentNode.parentElement.closest('.help')) continue;
    range.selectNodeContents(words.currentNode);
    for (const r of range.getClientRects()) if (r.width) { lines.add(Math.round(r.top)); if (r.left < left || r.right > right) return true; }
  }
  return label.matches('.kind-tile b') ? lines.size > 2 : label.matches('.input-key') && label.parentElement.scrollWidth > label.parentElement.clientWidth;
}

export function splitLongWords() {
  const labels = [...document.querySelectorAll(LABELS)].filter(e => e.clientWidth);
  for (const e of labels) e.classList.remove('snug', 'long-word');
  const wide = labels.filter(tooWide);
  // The choices beside each other keep one size.
  for (const e of wide) for (const x of e.closest('.feel-choices,.input-keys')?.children || [e]) x.classList.add('snug');
  for (const e of wide.filter(tooWide)) e.classList.add('long-word');
}

export function watchLongWords() {
  let queued = false;
  const soon = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; splitLongWords(); }); };
  new MutationObserver(soon).observe(document.body, {childList: true, subtree: true});
  addEventListener('resize', soon); document.fonts?.addEventListener('loadingdone', soon); soon();
}
