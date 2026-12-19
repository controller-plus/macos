import { textOf, applyKey } from "./keyboards.mjs";
const clusters = s => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map(g => g.segment);
export function keyboardEdit(before, after) {
  const a = clusters(before), b = clusters(after); let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return { deleteBefore: a.length - i, text: b.slice(i).join("") };
}
/** The last words typed, including the current composition. */
export const liveText = state => clusters(((state?.recent || "") + textOf(state)).normalize("NFC")).slice(-64).join("");
/** Apply the existing composer, emit its edit, then bound the LCD history. */
export function liveKey(state, key) {
  if (["enter","Tab","Escape","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(key.kind)) return { state: { text: "", recent: clusters(liveText(state)).slice(-64).join("") }, payload: { key: key.kind === "enter" ? "Enter" : key.kind } };
  const before = textOf(state), next = applyKey(state, key, { maxLength: 256 });
  const after = textOf(next), edit = keyboardEdit(before, after);
  next.text = clusters(next.text || "").slice(-64).join("");
  if(key.kind === "delete" && !before)next.recent = clusters(state.recent || "").slice(0,-1).join("");
  const payload = key.kind === "delete" && !edit.text ? { key: "Backspace" } : edit.deleteBefore || edit.text ? edit : null;
  return { state: next, payload };
}

// Painted alternate keys, anchored above the source key and clamped to the screen. They may lie
// over the LCD and the tray above the keyboard, as a phone keyboard's accents lie over what is
// above it, but never over a control in `avoid` (the two round keys beside the LCD): those must
// stay reachable while the chooser is open. The chooser slides sideways past them, in more and
// shorter rows when one long row cannot get past; with no clear place at all it stays centred.
export function accentKeys(key, rect, bounds, minimum = 44, avoid = []) {
  const choices = [...new Set(key.alt || [])].filter(t => t && t !== key.text);
  if (!choices.length) return [];
  const gap = 6, margin = 8, [bx,by,bw,bh] = bounds;
  const size = Math.min(Math.max(minimum,rect[2]),64,bw-margin*2);
  const widest = Math.max(1,Math.min(choices.length,Math.floor((bw-margin*2+gap)/(size+gap))));
  const place = columns => {
    const rows = Math.ceil(choices.length/columns), width = columns*(size+gap)-gap, height = rows*(size+gap)-gap;
    const left = bx+margin, right = bx+bw-margin-width;
    const x = Math.max(left,Math.min(right,rect[0]+rect[2]/2-width/2));
    const y = Math.max(by+margin,Math.min(by+bh-margin-height,rect[1]-2*gap-height));   // its bottom edge two gaps above the key, as it always was
    const blocked = at => avoid.some(([ax,ay,aw,ah]) => at < ax+aw+gap && at+width > ax-gap && y < ay+ah+gap && y+height > ay-gap);
    if (!blocked(x)) return {columns,x,y,clear:true};
    const sides = avoid.flatMap(([ax,,aw]) => [ax-gap-width, ax+aw+gap]).filter(at => at >= left && at <= right && !blocked(at));
    return sides.length ? {columns,x:sides.reduce((best,at) => Math.abs(at-x) < Math.abs(best-x) ? at : best),y,clear:true} : {columns,x,y,clear:false};
  };
  let spot = place(widest);
  for (let columns = widest-1; !spot.clear && columns >= 1; columns--) { const next = place(columns); if (next.clear) spot = next; }
  return choices.map((text,i)=>({key:{kind:"char",text},rect:[spot.x+(i%spot.columns)*(size+gap),spot.y+Math.floor(i/spot.columns)*(size+gap),size,size]}));
}
