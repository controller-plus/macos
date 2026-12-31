// Runs in the page. Every visible word that is cut off, sticks out of its box or lies on another word,
// as short lines: what is wrong | the words | the part | how far. An empty list means the page is fine.
export function misplacedWords() {
  const out = [], seen = new Set(), texts = [];
  const say = (kind, text, part, detail) => {
    const name = (part.className && String(part.className).split(' ')[0]) || part.id || part.tagName.toLowerCase();
    const line = [kind, text.slice(0, 60), name, detail].join(' | ');
    if (!seen.has(line)) { seen.add(line); out.push(line); }
  };
  const top = document.querySelector('dialog[open]') || document.body;
  const visible = e => e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
  const scrolls = (style, axis) => /auto|scroll/.test(style[axis]);
  const BOXES = 'button,.btn,.card,.pick,.inspector-field,.feel-card,.rail-contact,.panel,.mode-tile,.phone-card,label,.tag';
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, text = node.data.trim(), parent = node.parentElement;
    if (!text || !parent || parent.closest('script,style,template,option,[hidden],[inert],[data-spare]') || !visible(parent)) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const b = range.getBoundingClientRect(); if (b.width < 1 || b.height < 1) continue;
    let inScroll = false, clipped = false, inView = true;
    for (let e = parent; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e), q = e.getBoundingClientRect();
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const sx = scrolls(s, 'overflowX'), sy = scrolls(s, 'overflowY');
        if (!sx && !inScroll && (b.right > q.right + 1.5 || b.left < q.left - 1.5)) { say('cut at the side', text, parent, Math.round(Math.max(b.right - q.right, q.left - b.left)) + ' px'); clipped = true; }
        if (!sy && !inScroll && (b.bottom > q.bottom + 3 || b.top < q.top - 3)) { say('cut in height', text, parent, Math.round(Math.max(b.bottom - q.bottom, q.top - b.top)) + ' px'); clipped = true; }
        if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) { say('ends in dots', text, parent, e.scrollWidth - e.clientWidth + ' px'); clipped = true; }
        if ((sx || sy) && (b.right <= q.left + 2 || b.left >= q.right - 2 || b.bottom <= q.top + 2 || b.top >= q.bottom - 2)) inView = false;
        if (sx || sy) inScroll = true;
      }
      if (!clipped && !inScroll && !parent.matches('.pad-dot,kbd') && e.matches(BOXES) && (b.right > q.right + 1.5 || b.left < q.left - 1.5 || b.bottom > q.bottom + 2.5 || b.top < q.top - 2.5)) {
        say('out of its box', text, parent, Math.round(Math.max(b.right - q.right, q.left - b.left, b.bottom - q.bottom, q.top - b.top)) + ' px of ' + (String(e.className).split(' ')[0] || e.tagName)); clipped = true;
      }
    }
    if (!inScroll && (b.right > innerWidth + 1 || b.left < -1)) say('off the window', text, parent, '');
    if (!clipped && inView) texts.push({text, parent, b});
  }
  // The chosen line of a list and the grey hint in a field are drawn by the browser: measure them.
  const pen = document.createElement('canvas').getContext('2d');
  // A list may end its chosen line with "…" on a computer with wider letters (Tamil on Windows), as long as most of it is there.
  const need = (e, words) => {
    const s = getComputedStyle(e); pen.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
    const wide = pen.measureText(words).width, room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return e.tagName === 'SELECT' && s.textOverflow === 'ellipsis' && room > wide * .8 ? 0 : wide - room;
  };
  for (const e of top.querySelectorAll('select,input[placeholder]')) {
    if (!visible(e) || e.closest('[inert]') || e.value && e.tagName === 'INPUT') continue;
    const words = e.tagName === 'SELECT' ? e.selectedOptions[0]?.textContent.trim() || '' : e.placeholder, over = need(e, words);
    if (over > 1) say('cut in its field', words, e, Math.round(over) + ' px');
    // The arrow of a list is a picture behind the words and needs room of its own: on the left where people read from the right.
    const s = getComputedStyle(e), at = s.backgroundPositionX, left = /^[\d.]+px$/.test(at);
    if (e.tagName === 'SELECT' && s.appearance === 'none' && s.backgroundImage !== 'none') {
      const wants = 10 + Number((left ? at : at.match(/([\d.]+)px/)?.[0] || '0').replace('px', '')), room = parseFloat(left ? s.paddingLeft : s.paddingRight);
      if (room < wants) say('its arrow lies on the words', words, e, Math.round(wants - room) + ' px');
    }
  }
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], c = texts[j]; if (a.parent === c.parent) continue;
    const left = Math.max(a.b.left, c.b.left), right = Math.min(a.b.right, c.b.right), upper = Math.max(a.b.top, c.b.top), lower = Math.min(a.b.bottom, c.b.bottom);
    if (right - left <= 3 || lower - upper <= Math.min(a.b.height, c.b.height) * .4) continue;
    const hit = document.elementFromPoint((left + right) / 2, (upper + lower) / 2), under = e => hit && (e.contains(hit) || hit.contains(e));
    if (under(a.parent) && under(c.parent)) say('on another word', a.text.slice(0, 28) + ' / ' + c.text.slice(0, 28), a.parent, Math.round(right - left) + ' x ' + Math.round(lower - upper));
  }
  return out;
}

// Runs in the page, with a catalog that puts every translated message between ⟦ and ⟧: the visible
// words, labels and hints that never went through the translation. `names` is a selector of places that show
// only names, codes and addresses.
export function untranslatedWords(names = '[translate=no]') {
  const out = new Set(), left = s => { for (let before; before !== s;) { before = s; s = s.replace(/⟦[^⟦⟧]*⟧/g, ''); } return s.trim(); }, says = s => s && /[A-Za-z]{2,}/.test(left(s));
  const visible = e => e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}) && !e.closest('[translate=no],bdi,[inert],' + names);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const p = walker.currentNode.parentElement; if (p && !p.closest('script,style,option') && visible(p) && says(walker.currentNode.data)) out.add(left(walker.currentNode.data)); }
  for (const e of document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')) if (visible(e)) for (const a of ['aria-label', 'title', 'placeholder', 'alt']) if (says(e.getAttribute(a))) out.add(left(e.getAttribute(a)));
  for (const o of document.querySelectorAll('select option')) if (visible(o.closest('select')) && says(o.textContent)) out.add(left(o.textContent));
  return [...out];
}
