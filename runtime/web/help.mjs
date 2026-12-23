import { tr } from './locale.mjs';
import {OPTION_HELP} from "./option-help.mjs";
// Small "?" buttons that explain a feature in plain words, beside it. Click (or Enter) opens a
// short note under the button; a click anywhere else, Escape or another "?" closes it.
let open = null;
function close() {
  if (!open) return;
  open.pop.remove();
  open.button.setAttribute("aria-expanded", "false");
  open.button.removeAttribute("aria-describedby");
  open = null;
}
export { close as closeHelp };
function show(button) {
  if (open?.button === button) return close();
  close();
  const pop = document.createElement("div");
  pop.className = "help-pop";
  pop.setAttribute("role", "tooltip");
  pop.id = "help-pop";
  pop.textContent = tr(button.dataset.help);
  // A note in a modal must be in that modal's top layer, not behind its backdrop.
  (button.closest("dialog") || document.body).append(pop);
  if (pop.showPopover) { pop.popover = "manual"; pop.showPopover(); }
  const r = button.getBoundingClientRect(), target=(button._option || button).getBoundingClientRect(), w=pop.offsetWidth,h=pop.offsetHeight;
  // Place beside the whole option where possible, otherwise above or below it.
  const candidates=[{left:target.right+10,top:r.top},{left:target.left-w-10,top:r.top},{left:r.left+w/2>innerWidth?r.right-w:r.left,top:target.top-h-10},{left:r.left,top:target.bottom+10}];
  const inside=p=>p.left>=12&&p.left+w<=innerWidth-12&&p.top>=12&&p.top+h<=innerHeight-12;
  let at=candidates.find(inside);
  if(!at)at=candidates.map(p=>({left:Math.max(12,Math.min(innerWidth-w-12,p.left)),top:Math.max(12,Math.min(innerHeight-h-12,p.top))})).find(p=>p.left+w<=target.left||p.left>=target.right||p.top+h<=target.top||p.top>=target.bottom);
  at ||= {left:12,top:12};pop.style.left=at.left+"px";pop.style.top=at.top+"px";
  button.setAttribute("aria-expanded", "true");
  button.setAttribute("aria-describedby", pop.id);
  open = { button, pop };
}
/** A "?" button for `text`. */
export function helpButton(text) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "help";
  b.textContent = "?";
  b.dataset.help = OPTION_HELP[text] || text;
  if(OPTION_HELP[text])b.dataset.helpId=text;
  b.setAttribute("aria-label", tr("What is this?"));
  b.setAttribute("aria-expanded", "false");
  return b;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".help");
  if (b) { e.preventDefault(); e.stopPropagation(); show(b); return; }
  if (!e.target.closest?.(".help-pop")) close();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(); }
}, true);
for (const b of document.querySelectorAll(".help")) {
  if(b.dataset.helpId)b.dataset.help=OPTION_HELP[b.dataset.helpId];
  const subject = b.previousElementSibling?.firstChild?.textContent?.trim();
  if (!b.hasAttribute("aria-label")) b.setAttribute("aria-label", subject ? tr("Help: ") + subject : tr("What is this?"));
  b.setAttribute("aria-expanded", "false");
}
addEventListener("resize", close);
addEventListener("scroll", close, true);
