import {paintFinish,paintEffects} from "./gamepad-paint.mjs";
import {paintBodyGlow,bodyGlowColor,bodyGlowDensity,onPlayerGlow,seeThroughBody} from "./body-glow.mjs";
// Every MENU key opens this LCD list, where the same key is BACK. The playing controller stays mounted underneath.
import { createGamepad } from "./gamepad.mjs";
import { CLASSIC_LABELS } from "../src/controls.mjs";
import { fill, roundRect, text, circle, shadow } from "./gamepad-paint.mjs";
import { label } from "./surface-paint.mjs";
import { MENU_ICONS, paintMenuIcon, menuIconSVG } from "./face-shapes.mjs";
import { readableInk, opaque } from "./look-mix.mjs";

/** In the menu the console's two face keys say what they do in every finish (Kaan, 18 Dec 2026:
 *  "don't have X O - have YES / BACK etc. - or maybe icons"): button 1 accepts, a green key with a
 *  check mark; button 0 goes back, a red key with a back arrow. Their places do not change. */
export const MENU_LABELS = Object.freeze({ ...CLASSIC_LABELS, "face.east": "confirm", "face.south": "back" });
/** The menu's foot, in groups: the keys it names are drawn, never named by a letter. */
export const MENU_HINT = Object.freeze([{ words: "▲▼ MOVE" }, { words: "◀▶ CHANGE" }, { key: "confirm", words: "OK" }, { key: "back", words: "BACK" }]);
/** The same foot as text, a key as its mark (tests, logs and screen readers). */
export const menuHint = MENU_HINT.map(g => (g.key ? { confirm: "✓", back: "↩" }[g.key] + " " : "") + g.words).join("   ");
/** What the help line says for a row with no help of its own. */
export const menuHelp = "Choose a row, then press OK.";
/** A key's picture on the glass is this many times its words' size, with this much room after it (as in the apps). */
export const LCD_KEY_SPAN = 1.3, LCD_KEY_GAP = .35;
/** Two arrows side by side are drawn apart by this much of their words' size, a thin space:
 *  touching, ◀▶ reads as one diamond. The upright Remote's hint keeps the same gap (remote.css). */
export const HINT_ARROW_GAP = .15;
/** A hint's words in the runs they are drawn in: split between two arrows that sit side by side. */
export const hintRuns = words => words.split(/(?<=[▲▼◀▶])(?=[▲▼◀▶])/u);
const mix = (a, b, f) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - f) + parseInt(b.slice(i, i + 2), 16) * f).toString(16).padStart(2, "0")).join("");
/** A key's colour as if printed under the glass: 15 % of the glass's own colour in it. */
export const lcdKeyColor = (icon, glass) => mix(MENU_ICONS[icon].color, glass, .15);
/** Paints a menu key's picture on the glass, `d` across and centred on (x, y): its colour printed
 *  under the glass, a fine ring of the glass's ink and its icon in white; on a backlit glass it
 *  glows in its own colour. */
export function paintLCDKey(ctx, t, icon, x, y, d) {
  const p = circle(x, y, d / 2);
  ctx.save(); if (t.lcdGlow) shadow(ctx, d * .4, 0, 0, MENU_ICONS[icon].color + "cc"); fill(ctx, p, lcdKeyColor(icon, t.lcd)); ctx.restore();
  ctx.save(); ctx.strokeStyle = t.ink.slice(0, 7) + "59"; ctx.lineWidth = Math.max(.5, d * .05); ctx.stroke(p); ctx.restore();
  paintMenuIcon(ctx, icon, [x, y], d / 2, MENU_ICONS[icon].ink);
}
/** A centred line of words and key pictures, fitted as a line of words is: smaller (down to 60 %),
 *  then narrower, never cut. Returns the size it was drawn at. */
export function paintHintLine(ctx, t, groups, cx, cy, base, width) {
  const pieces = groups.flatMap((g, i) => [...(i ? [{ words: "   " }] : []), ...(g.key ? [{ key: g.key }] : []), ...hintRuns(g.words).flatMap((words, j) => [...(j ? [{ gap: true }] : []), { words }])]);
  const font = size => `400 ${size}px Pixel,monospace`;
  const advances = size => { ctx.font = font(size); return pieces.map(p => p.key ? size * (LCD_KEY_SPAN + LCD_KEY_GAP) : p.gap ? size * HINT_ARROW_GAP : ctx.measureText(p.words).width); };
  const sum = list => list.reduce((a, b) => a + b, 0);
  let size = base, total = sum(advances(size));
  if (total > width) { size = Math.max(base * .6, base * width * .99 / total); total = sum(advances(size)); }
  const squeeze = Math.min(1, width / Math.max(1, total)), widths = advances(size);
  // Every word sits on one baseline, centred on its ink as a single line of words is; each key
  // picture is centred on the middle of the capitals beside it (not the line's middle, which
  // the arrows' taller ink moves).
  const m = ctx.measureText(pieces.filter(p => p.words).map(p => p.words).join("")), baseline = cy + ((m.actualBoundingBoxAscent || size * .75) - (m.actualBoundingBoxDescent || 0)) / 2;
  const capitals = baseline - (ctx.measureText("H").actualBoundingBoxAscent || size * .7) / 2;
  let x = cx - total * squeeze / 2;
  pieces.forEach((p, i) => {
    if (p.key) { const d = size * LCD_KEY_SPAN * squeeze; paintLCDKey(ctx, t, p.key, x + d / 2, capitals, d); }
    else if (p.words) { ctx.save(); ctx.font = font(size); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = t.ink; ctx.translate(x, baseline); ctx.scale(squeeze, 1); ctx.fillText(p.words, 0, 0); ctx.restore(); }
    x += widths[i] * squeeze;
  });
  return size;
}
const menuHeading=(title,cursor,count)=>`${title.toUpperCase()} ${cursor+1}/${count}`;
export const menuStep = (cursor, delta, count) => count ? ((cursor + delta) % count + count) % count : 0;
/** `fill`: a short list gets taller rows, so it fills the glass (a game's own menu). */
export function consoleRows(l, rows, cursor, fill = false) {
  const [x,y,w,h]=l.lcd,g={x:x+12,y:y+12,w:w-24,h:h-24};
  const line=fill?Math.min(Math.max(62/(l.screen.scale||1),g.h/9),g.h/Math.max(5.4,Math.min(8.2,rows.length+3.15))):Math.min(44/(l.screen.scale||1),g.h/8.2),bottom=g.y+g.h-line*2.1;
  function place(start) {
    let y=g.y+line,section="";const items=[];
    for(let index=start;index<rows.length;index++) {
      const row=rows[index],heading=row.section&&row.section!==section?row.section:null;
      const extra=heading?line*.5:0;
      if(y+extra+line>bottom+.1)break;
      if(heading){items.push({heading,y,h:extra});y+=extra;section=heading;}
      items.push({row,index,y,h:line});y+=line;
    }
    return items;
  }
  let scroll=Math.max(0,cursor-3),items=place(scroll);
  while(scroll<cursor&&!items.some(i=>i.index===cursor))items=place(++scroll);
  const shown=items.filter(i=>i.row);
  return {g,line,visible:shown.length,scroll,shown:shown.map(i=>i.row),items};
}
// Words as big as the apps' menu (Kaan, 18 Dec 2026: the LCD's text was too small), in rows that
// still show four choices with two section headings among them.
// The bar on top names the page and the row. The menu's first page also has the version at the end of its
// bar, so it is seen without opening a row; every other page centres its title.
export function paintConsoleScreen(ctx,l,t,{rows=[],cursor=0,title="Menu",version="",foot=MENU_HINT,fill:tall=false}={}) {
  const {g,line,scroll,items,visible}=consoleRows(l,rows,cursor,tall),pad=Math.max(6,g.w*.025),size=Math.min(line*.52,(g.w-pad*2)/17);
  ctx.save();ctx.clip(roundRect(g.x,g.y,g.w,g.h,0));fill(ctx,roundRect(g.x,g.y,g.w,g.h,0),t.lcd);
  ctx.fillStyle=t.ink;ctx.fillRect(g.x,g.y,g.w,line);
  const heading=tall&&visible===rows.length?title.toUpperCase():menuHeading(title,cursor,rows.length),middle=g.y+line/2;
  if(version){
    ctx.font=`400 ${size*.82}px Pixel,monospace`;
    const room=g.w-pad*2,vw=Math.min(ctx.measureText(version).width+2,room*.4);
    label(ctx,heading,g.x+pad,middle,size,t.lcd,{pixel:true,align:"left",maxWidth:room-vw-8});
    label(ctx,version,g.x+g.w-pad,middle,size*.82,t.lcd,{pixel:true,align:"right",maxWidth:vw,weight:400});
  }else text(ctx,heading,g.x+g.w/2,middle,size,t.lcd,{pixel:true,maxWidth:g.w-pad*2});
  for(const item of items) {
    const {y,h}=item;
    if(item.heading){label(ctx,item.heading,g.x+pad,y+h/2,size*.72,t.ink,{pixel:true,align:"left"});ctx.fillStyle=t.ink+"44";ctx.fillRect(g.x+pad+size*item.heading.length*.7,y+h/2,g.w-pad*2-size*item.heading.length*.7,1);continue;}
    const {row,index}=item,selected=index===cursor,ink=selected?t.lcd:t.ink;
    if(selected){ctx.fillStyle=t.ink;ctx.fillRect(g.x+2,y+1,g.w-12,h-2);}
    const value=row.change?(selected?`‹ ${row.value} ›`:row.value):row.value===""?"":row.value||"OPEN";
    const left=g.x+pad,right=g.x+g.w-pad-10,room=right-left,gap=8;
    ctx.font=`400 ${size*.92}px Pixel,monospace`;
    const vw=Math.min(ctx.measureText(String(value).toUpperCase()).width+2,(room-gap)*.44);
    label(ctx,`${index+1} ${row.title.toUpperCase()}`,left,y+h/2,size,ink,{pixel:true,align:"left",maxWidth:room-vw-gap});
    label(ctx,String(value).toUpperCase(),right,y+h/2,size*.92,ink,{pixel:true,align:"right",maxWidth:vw,weight:400});
  }
  const trackY=g.y+line,trackH=g.h-line*3.1;
  if(visible<rows.length||!tall){ctx.fillStyle=t.ink+"33";ctx.fillRect(g.x+g.w-5,trackY,3,trackH);}
  ctx.fillStyle=t.ink;if(visible<rows.length||!tall)ctx.fillRect(g.x+g.w-5,trackY+trackH*scroll/Math.max(1,rows.length),3,Math.max(4,trackH*visible/Math.max(1,rows.length)));
  const footY=g.y+g.h-line*2.1;
  ctx.fillStyle=t.ink+"55";ctx.fillRect(g.x+pad,footY,g.w-pad*2,1);
  // A long help text gets smaller letters until all of it fits above the key hints; it is never cut off.
  const help=(rows[cursor]?.help||(tall?"":menuHelp)).toUpperCase(),area=line*1.12;let helpSize=size*.85,lines=[];
  const wrap=()=>{lines=[];let current="";ctx.font=`400 ${helpSize}px Pixel,monospace`;
    for(const word of help.split(/\s+/)){if(current&&ctx.measureText(current+" "+word).width>g.w-pad*2){lines.push(current);current=word;}else current+=(current?" ":"")+word;}if(current)lines.push(current);};
  wrap();while(lines.length*helpSize*1.25>area&&helpSize>4){helpSize-=.5;wrap();}
  const step=Math.min(line*.46,area/lines.length);
  lines.forEach((v,i)=>text(ctx,v,g.x+g.w/2,footY+line*.71+(i-(lines.length-1)/2)*step,helpSize,t.ink,{pixel:true,weight:400,maxWidth:g.w-pad*2}));
  paintHintLine(ctx,t,foot,g.x+g.w/2,g.y+g.h-line*.42,size*.82,g.w-pad*2);
  ctx.restore();
}

// Upright Remote uses the same rows, numbers, sections, hints and navigation on tall glass.
function createRemoteMenu({element,rows,page,onClose,onPress,theme,animation,cursor:at=0}) {
  let cursor=at,dead=false;const events=new AbortController();
  const make=(tag,cls,parent=element)=>{const e=document.createElement(tag);e.className=cls;parent.append(e);return e;};
  element.classList.add("remote-menu");
  const shell=make("div","remote-menu-shell"),mark=make("div","remote-menu-mark",shell);mark.textContent="CONTROLLER+";
  const lcd=make("div","remote-menu-lcd",shell),bar=make("h2","",lcd),title=make("span","",bar),version=make("span","remote-menu-version",bar),list=make("div","remote-menu-list lcd-scroll",lcd);
  const help=make("p","remote-menu-help",lcd),hint=make("p","remote-menu-help remote-menu-hint",lcd);
  for(const g of MENU_HINT){const group=make("span","menu-hint-group",hint);if(g.key){const key=make("span","menu-hint-key",group);key.dataset.icon=g.key;key.innerHTML=menuIconSVG(g.key);}hintRuns(g.words).forEach((words,j,runs)=>j<runs.length-1?make("span","menu-hint-arrow",group).append(words):group.append(words));}
  const deck=make("div","remote-menu-deck",shell),art=make('canvas','remote-menu-art',shell);let effectFrame=0;
  // The glow behind the handheld: under the shell, painted when its box changes and never per frame.
  const glow=make('canvas','remote-menu-glow');glow.setAttribute('aria-hidden','true');let glowKey='';
  const corners=()=>{const style=getComputedStyle(shell);return ['TopLeft','TopRight','BottomRight','BottomLeft'].map(c=>parseFloat(style['border'+c+'Radius'])||0);};
  function paintGlow(t){
    const W=element.clientWidth,H=element.clientHeight,w=shell.offsetWidth,h=shell.offsetHeight,x=shell.offsetLeft,y=shell.offsetTop;
    if(!W||!H||!w||!h)return;
    const radii=corners();
    const cut=seeThroughBody(t),dpr=Math.min(devicePixelRatio||1,3),key=[W,H,x,y,w,h,radii,dpr,bodyGlowColor(t),cut].join('/');
    if(key===glowKey)return;glowKey=key;
    const density=bodyGlowDensity(dpr,cut),body=new Path2D();body.roundRect(x,y,w,h,radii);
    glow.width=Math.max(1,Math.round(W*density));glow.height=Math.max(1,Math.round(H*density));
    const ctx=glow.getContext('2d');ctx.setTransform(glow.width/W,0,0,glow.height/H,0,0);
    paintBodyGlow(ctx,body,t,{cut:cut?body:null});
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function paintLook(now=performance.now()){
    cancelAnimationFrame(effectFrame);effectFrame=0;const t=theme();if(dead||!t)return;
    const w=shell.clientWidth,h=shell.clientHeight,dpr=Math.min(devicePixelRatio||1,2);if(!w||!h)return;
    paintGlow(t);
    Object.assign(shell.style,{background:'linear-gradient('+t.top+','+t.bottom+')',borderColor:t.rim});mark.style.color=t.print;
    Object.assign(lcd.style,{background:t.lcd,color:t.ink,borderColor:t.bezel});shell.style.setProperty('--menu-ink',t.ink);shell.style.setProperty('--menu-glass',t.lcd);
    // The glass's rule lines are its ink at 40 % (written out: color-mix is not in every phone's browser).
    shell.style.setProperty('--menu-rule',t.ink.slice(0,7)+'66');
    // OK is green and BACK red in every finish; the arrows are the finish's D-pad, so no arrow
    // shares their colours (the console menu's arrows are on its D-pad too).
    [...deck.children].forEach((key,i)=>{const icon=MENU_ICONS[key.dataset.icon];Object.assign(key.style,{background:icon?icon.color:t.dpad,color:icon?icon.ink:readableInk(opaque(t.dpad)),borderColor:icon?t.buttonRims?.[i%4]||t.dpad:t.dpadRim||t.dpad,textShadow:'none'});});
    for(const key of hint.querySelectorAll('.menu-hint-key'))Object.assign(key.style,{background:lcdKeyColor(key.dataset.icon,t.lcd),color:MENU_ICONS[key.dataset.icon].ink,
      boxShadow:`0 0 0 max(.5px,.065em) ${t.ink.slice(0,7)}59`+(t.lcdGlow?`,0 0 .52em ${MENU_ICONS[key.dataset.icon].color}cc`:'')});
    art.width=Math.round(w*dpr);art.height=Math.round(h*dpr);const ctx=art.getContext('2d');ctx.scale(dpr,dpr);const outline=new Path2D();outline.roundRect(0,0,w,h,corners());ctx.save();ctx.clip(outline);const bounds=shell.getBoundingClientRect();
    for(const node of [mark,lcd,deck]){const r=node.getBoundingClientRect(),mask=new Path2D();mask.rect(0,0,w,h);mask.addPath(roundRect(r.x-bounds.x-4,r.y-bounds.y-4,r.width+8,r.height+8,4));ctx.clip(mask,'evenodd');}
    const body={width:w,height:h,outline};paintFinish(ctx,body,t,t.bodyId||'classic');if(animation()&&!reduced.matches)paintEffects(ctx,body,t,t.bodyId||'classic',now);ctx.restore();
    if(!document.hidden&&animation()&&!reduced.matches&&t.fx!=='none')effectFrame=requestAnimationFrame(paintLook);
  }
  const resize=new ResizeObserver(()=>paintLook());resize.observe(shell);const glowStops=onPlayerGlow(()=>paintLook());
  function refresh(){
    if(dead)return;const all=rows(),shown=page(),reading=list.contains(document.activeElement);cursor=Math.min(cursor,all.length-1);
    title.textContent=menuHeading(shown.title,cursor,all.length);version.textContent=shown.version;
    const old=list.scrollTop;list.replaceChildren();let section="";
    all.forEach((row,index)=>{
      if(row.section&&row.section!==section){section=row.section;make("div","menu-section",list).textContent=section;}
      const item=make("button","remote-menu-row",list);item.type="button";item.setAttribute("aria-pressed",String(index===cursor));
      item.setAttribute("aria-label",`${index+1}. ${row.title}, ${row.value||'Open'}`);
      make("span","",item).textContent=`${index+1} ${row.title.toUpperCase()}`;
      make("span","remote-menu-value",item).textContent=(row.change&&index===cursor?`‹ ${row.value} ›`:row.value||"OPEN").toUpperCase();
      item.onclick=e=>{onPress("small");if(cursor===index){if(row.change)row.change(e.clientX<item.getBoundingClientRect().x+item.clientWidth/2?-1:1);else row.activate?.();}else cursor=index;refresh();};
    });
    help.textContent=all[cursor]?.help||menuHelp;list.scrollTop=old;paintLook();
    const chosen=list.querySelector('[aria-pressed="true"]');if(reading)chosen?.focus({preventScroll:true});
    if(cursor===0)list.scrollTop=0;else chosen?.scrollIntoView({block:"nearest"});
  }
  function navigate(action){const all=rows();onPress("small");if(action==="close")return onClose();if(action==="up"||action==="down")cursor=menuStep(cursor,action==="up"?-1:1,all.length);else if(action==="left"||action==="right")all[cursor]?.change?.(action==="left"?-1:1);else if(action==="activate"){if(all[cursor]?.change)cursor=menuStep(cursor,1,all.length);else all[cursor]?.activate?.();}refresh();}
  // OK and BACK are the green key with a check and the red key with a back arrow, as on the console.
  for(const [name,action,icon] of [["▲","up"],["OK","activate","confirm"],["BACK","close","back"],["▼","down"],["◀","left"],["▶","right"]]){const key=make("button","console-key",deck);key.type="button";key.onclick=()=>navigate(action);
    if(icon){key.classList.add("menu-key");key.dataset.icon=icon;key.innerHTML=menuIconSVG(icon);make("span","",key).textContent=name;key.setAttribute("aria-label",MENU_ICONS[icon].name);}else key.textContent=name;}
  element.addEventListener("keydown",e=>{const action={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",Escape:"close",Enter:"activate"}[e.key];if(action){e.preventDefault();navigate(action);}},{signal:events.signal});
  element.tabIndex=0;refresh();element.focus({preventScroll:true});
  return {refresh,show(row){cursor=row;refresh();},setTurn(){},destroy(){dead=true;glowStops();cancelAnimationFrame(effectFrame);resize.disconnect();events.abort();element.classList.remove("remote-menu");element.replaceChildren();}};
}

// rows and page say what is on the glass now: a page's title, and the version for the bar of the first page.
// show(row) puts the cursor there after another page was chosen. cursor: the row the menu opens on.
export function createConsoleMenu({element,rows,page=()=>({title:"Menu",version:""}),onClose,onPress=()=>{},insets,remote=false,theme=()=>null,animation=()=>false,cursor:at=0}) {
  if(remote)return createRemoteMenu({element,rows,page,onClose,onPress,theme,animation,cursor:at});
  let cursor=at,last=Array(16).fill(0),turn=0,dead=false,start=null;
  const events=new AbortController(),spoken=document.createElement("div");spoken.className="menu-spoken";
  const refresh=()=>{if(dead)return;const all=rows();cursor=Math.min(cursor,all.length-1);if(theme())pad.setTheme(theme(),animation());const shown=page(),reading=spoken.contains(document.activeElement);pad.setStatus({rows:all,cursor,...shown});
    const heading=document.createElement("h2");heading.textContent=[shown.title,shown.version].filter(Boolean).join(" ");spoken.replaceChildren(heading);all.forEach((row,index)=>{const b=document.createElement("button");b.textContent=`${index+1}. ${row.title}, ${row.value||"Open"}`;b.setAttribute("aria-pressed",String(index===cursor));b.onclick=()=>{if(cursor===index&&!row.change)row.activate?.();else cursor=index;refresh();};b.onkeydown=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.stopPropagation();cursor=index;row.change?.(e.key==="ArrowLeft"?-1:1);refresh();}};spoken.append(b);if(reading&&index===cursor)b.focus({preventScroll:true});});};
  function navigate(action){const all=rows();if(action==="up"||action==="down")cursor=menuStep(cursor,action==="up"?-1:1,all.length);else if(action==="close")return onClose();else if(action==="left"||action==="right")all[cursor]?.change?.(action==="left"?-1:1);else if(action==="activate"){const row=all[cursor];if(row?.change)cursor=menuStep(cursor,1,all.length);else row?.activate?.();}refresh();}
  const pad=createGamepad({element,console:true,skin:"classic",theme:theme(),animation:animation(),labels:()=>MENU_LABELS,captions:{options:"Back"},insets,paintScreen:paintConsoleScreen,onMenu:onClose,onPress,
    onChange:({buttons})=>{const previous=last;last=buttons.slice();for(const [i,action] of [[12,"up"],[13,"down"],[14,"left"],[15,"right"],[1,"activate"],[9,"activate"],[0,"close"],[8,"close"]])if(buttons[i]>.5&&previous[i]<=.5)navigate(action);}});
  element.append(spoken);
  function point(e){const b=element.getBoundingClientRect(),l=pad.layout;let x=e.clientX-b.left,y=e.clientY-b.top;if(turn===90)[x,y]=[y,b.width-x];else if(turn===-90)[x,y]=[b.height-y,x];return [x/l.screen.scale,y/l.screen.scale];}
  element.addEventListener("pointerdown",e=>{if(e.target.closest(".pad-control,.menu-spoken"))return;const [x,y]=point(e),{g}=consoleRows(pad.layout,rows(),cursor);if(x<g.x||x>g.x+g.w||y<g.y||y>g.y+g.h)return;e.preventDefault();start={x,y,last:y,moved:false,id:e.pointerId};element.setPointerCapture(e.pointerId);},{signal:events.signal});
  element.addEventListener("pointermove",e=>{if(!start)return;const [,y]=point(e),{line}=consoleRows(pad.layout,rows(),cursor);if(Math.abs(y-start.last)>line*.6){navigate(y<start.last?"down":"up");start.last=y;start.moved=true;}},{signal:events.signal});
  element.addEventListener("pointerup",e=>{if(!start)return;const s=start;start=null;if(s.moved)return;const [x,y]=point(e),all=rows(),{g,items}=consoleRows(pad.layout,all,cursor),item=items.find(i=>i.row&&y>=i.y&&y<i.y+i.h);if(!item)return;onPress("small");if(cursor===item.index){if(item.row.change)item.row.change(x<g.x+g.w/2?-1:1);else item.row.activate?.();}else cursor=item.index;refresh();},{signal:events.signal});
  element.addEventListener("pointercancel",()=>start=null,{signal:events.signal});
  element.addEventListener("keydown",e=>{if(e.target.matches(".pad-control"))return;const action={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",Enter:"activate",Escape:"close"}[e.key];if(action){e.preventDefault();navigate(action);}},{signal:events.signal});
  element.tabIndex=0;refresh();element.focus({preventScroll:true});
  return {refresh,show(row){cursor=row;refresh();},get layout(){return pad.layout;},setTurn(value){turn=value;pad.setTurn(value);},destroy(){dead=true;events.abort();pad.destroy();spoken.remove();}};
}

/** The buttons a game's open menu gets: check, back, START and the four arrows. */
export const MENU_BUTTONS = Object.freeze([0, 1, 9, 12, 13, 14, 15]);
/** Every hand that can work a game's open menu: a thumb on the drawn keys, a keyboard and a paired gamepad, whose
 *  left stick is the arrows. The menu gets nothing else from them, and what the paired gamepad held as the menu
 *  opened (`paired`) counts once it was let go. */
export function menuHands(paired = null) {
  const thumb = new Set(), keyboard = new Set(), pad = new Set(), stale = new Set();
  let arrow = 0, centred = true;
  const reach = (input, id) => input.axes[id < 14 ? 1 : 0] * (id % 2 ? 1 : -1);
  const strongest = input => [12, 13, 14, 15].reduce((a, b) => reach(input, b) > reach(input, a) ? b : a);
  if (paired) { for (const i of MENU_BUTTONS) if (paired.buttons[i] > .5) stale.add(i); centred = reach(paired, strongest(paired)) < .4; }
  return {
    thumb(buttons) { thumb.clear(); for (const i of MENU_BUTTONS) if (buttons[i]) thumb.add(i); },
    key(button, down) { if (down && MENU_BUTTONS.includes(button)) keyboard.add(button); else keyboard.delete(button); },
    paired(input) {
      pad.clear();
      if (!input) { stale.clear(); arrow = 0; centred = true; return; }
      for (const i of MENU_BUTTONS) if (!(input.buttons[i] > .5)) stale.delete(i); else if (!stale.has(i)) pad.add(i);
      const way = strongest(input), far = reach(input, way);
      if (!centred) { centred = far < .4; return; }
      if (far >= .6) arrow = way; else if (arrow && reach(input, arrow) < .4) arrow = 0;
      if (arrow) pad.add(arrow);
    },
    neutral() { thumb.clear(); keyboard.clear(); for (const i of pad) stale.add(i); pad.clear(); if (arrow) { arrow = 0; centred = false; } },
    get buttons() { const out = Array(16).fill(0); for (const i of [...thumb, ...keyboard, ...pad]) out[i] = 1; return out; },
  };
}

/** The foot of a game's own menu: its rows are chosen, there is nothing to change sideways. */
export const GAME_MENU_HINT = Object.freeze(MENU_HINT.filter(group => group.words !== "◀▶ CHANGE"));
/** A game's own menu (a view's `menu`) on the same console as the phone's MENU, so the arrows, the check
 *  key and the back key are where the player knows them. The game owns the list and the chosen row: the
 *  keys go to it as ordinary buttons (check 0, back 1, arrows 12 to 15, START 9), and a tap on a row
 *  names that row. */
export function createGameMenu({element,menu,paired=null,onChange,onRow,onMenu=()=>{},onPress=()=>{},onDraw=()=>{},insets,theme=()=>null,animation=()=>false}) {
  let shown=menu,turn=0,last="";const hands=menuHands(paired),taps=new Map(),events=new AbortController(),spoken=document.createElement("div");spoken.className="menu-spoken";
  const send=timing=>{const {buttons}=hands,now=buttons.join("");if(now!==last){last=now;onChange(buttons,timing);}};
  const rows=()=>shown.rows.map(row=>({title:row.label,value:row.value||"",help:row.help||""}));
  const pad=createGamepad({element,console:"game",skin:"classic",theme:theme(),animation:animation(),labels:()=>MENU_LABELS,insets,paintScreen:paintConsoleScreen,onMenu,onPress,onDraw,
    onChange:({buttons},timing)=>{const out=[...buttons];out[0]=buttons[1];out[1]=buttons[0];hands.thumb(out);send(timing);}});
  function refresh() {
    const all=rows();pad.setStatus({rows:all,cursor:shown.at,title:shown.title,foot:GAME_MENU_HINT,fill:true});
    const heading=document.createElement("h2"),reading=spoken.contains(document.activeElement);heading.textContent=shown.title;spoken.replaceChildren(heading);
    all.forEach((row,index)=>{const b=document.createElement("button");b.type="button";b.textContent=[index+1+". "+row.title,row.value].filter(Boolean).join(", ");b.setAttribute("aria-pressed",String(index===shown.at));b.onclick=()=>choose(index);spoken.append(b);
      if(row.help){const help=document.createElement("span");help.id="game-menu-help-"+index;help.hidden=true;help.textContent=row.help;b.setAttribute("aria-describedby",help.id);spoken.append(help);}
      if(reading&&index===shown.at)b.focus();});
  }
  function choose(index){shown={...shown,at:index};refresh();onPress("small");onRow(index);}
  element.append(spoken);
  const rowAt=e=>{
    const b=element.getBoundingClientRect(),l=pad.layout;let x=e.clientX-b.left,y=e.clientY-b.top;if(turn===90)[x,y]=[y,b.width-x];else if(turn===-90)[x,y]=[b.height-y,x];x/=l.screen.scale;y/=l.screen.scale;
    const {g,items}=consoleRows(l,rows(),shown.at,true),item=x>=g.x&&x<=g.x+g.w?items.find(i=>i.row&&y>=i.y&&y<i.y+i.h):null;return item?item.index:-1;
  };
  // A tap counts when the finger lifts on the row it went down on, and that row is still the same one.
  element.addEventListener("pointerdown",e=>{if(e.target.closest(".pad-control,.menu-spoken"))return;const index=rowAt(e);if(index<0)return;taps.set(e.pointerId,{index,label:shown.rows[index].label});e.preventDefault();},{signal:events.signal});
  element.addEventListener("pointerup",e=>{const tap=taps.get(e.pointerId);taps.delete(e.pointerId);if(tap&&rowAt(e)===tap.index&&shown.rows[tap.index].label===tap.label)choose(tap.index);},{signal:events.signal});
  element.addEventListener("pointercancel",e=>{taps.delete(e.pointerId);},{signal:events.signal});
  refresh();
  return {set(next){if(JSON.stringify(next)===JSON.stringify(shown))return;shown=next;refresh();},setTheme(value,effects){pad.setTheme(value,effects);},setPaused(value){pad.setPaused(value);},
    /** A key of the keyboard, by the standard button it stands for. */
    key(button,down,timing){hands.key(button,down);send(timing);},
    /** What the paired gamepad shows now (axes and buttons), or null without one. */
    paired(input){hands.paired(input);send();},
    neutral(){taps.clear();hands.neutral();pad.neutral();send();},
    // The ids name what each key sends, not where it stands.
    targets:()=>pad.targets().map(t=>({...t,id:{"face.east":"face.south","face.south":"face.east"}[t.id]||t.id})),
    get layout(){return pad.layout;},setTurn(value){turn=value;pad.setTurn(value);},destroy(){events.abort();taps.clear();pad.destroy();spoken.remove();}};
}
