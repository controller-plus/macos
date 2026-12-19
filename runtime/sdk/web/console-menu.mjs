import {paintFinish,paintEffects} from "./gamepad-paint.mjs";
import {paintBodyGlow,bodyGlowColor,bodyGlowDensity,seeThroughBody} from "./body-glow.mjs";
// Every MENU key opens this LCD list. The playing controller stays mounted underneath.
import { createGamepad } from "./gamepad.mjs";
import { CLASSIC_LABELS } from "../src/controls.mjs";
import { fill, roundRect, text } from "./gamepad-paint.mjs";
import { label } from "./surface-paint.mjs";

export const menuHint = "▲▼ MOVE   ◀▶ CHANGE   A OK   B BACK";
export const menuStep = (cursor, delta, count) => count ? ((cursor + delta) % count + count) % count : 0;
export function consoleRows(l, rows, cursor) {
  const [x,y,w,h]=l.lcd,g={x:x+12,y:y+12,w:w-24,h:h-24};
  const line=Math.min(44/(l.screen.scale||1),g.h/8.2),bottom=g.y+g.h-line*2.1;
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
export function paintConsoleScreen(ctx,l,t,{rows=[],cursor=0}={}) {
  const {g,line,scroll,items,visible}=consoleRows(l,rows,cursor),pad=Math.max(6,g.w*.025),size=Math.min(line*.47,(g.w-pad*2)/22);
  ctx.save();ctx.clip(roundRect(g.x,g.y,g.w,g.h,0));fill(ctx,roundRect(g.x,g.y,g.w,g.h,0),t.lcd);
  ctx.fillStyle=t.ink;ctx.fillRect(g.x,g.y,g.w,line);
  text(ctx,`SETTINGS ${cursor+1}/${rows.length}`,g.x+g.w/2,g.y+line/2,size,t.lcd,{pixel:true});
  for(const item of items) {
    const {y,h}=item;
    if(item.heading){label(ctx,item.heading,g.x+pad,y+h/2,size*.72,t.ink,{pixel:true,align:"left"});ctx.fillStyle=t.ink+"44";ctx.fillRect(g.x+pad+size*item.heading.length*.7,y+h/2,g.w-pad*2-size*item.heading.length*.7,1);continue;}
    const {row,index}=item,selected=index===cursor,ink=selected?t.lcd:t.ink;
    if(selected){ctx.fillStyle=t.ink;ctx.fillRect(g.x+2,y+1,g.w-12,h-2);}
    const value=row.change?(selected?`‹ ${row.value} ›`:row.value):row.value||"OPEN";
    const left=g.x+pad,right=g.x+g.w-pad-10,room=right-left,gap=8;
    ctx.font=`400 ${size*.92}px Pixel,monospace`;
    const vw=Math.min(ctx.measureText(String(value).toUpperCase()).width+2,(room-gap)*.44);
    label(ctx,`${index+1} ${row.title.toUpperCase()}`,left,y+h/2,size,ink,{pixel:true,align:"left",maxWidth:room-vw-gap});
    label(ctx,String(value).toUpperCase(),right,y+h/2,size*.92,ink,{pixel:true,align:"right",maxWidth:vw,weight:400});
  }
  const trackY=g.y+line,trackH=g.h-line*3.1;
  ctx.fillStyle=t.ink+"33";ctx.fillRect(g.x+g.w-5,trackY,3,trackH);
  ctx.fillStyle=t.ink;ctx.fillRect(g.x+g.w-5,trackY+trackH*scroll/Math.max(1,rows.length),3,Math.max(4,trackH*visible/Math.max(1,rows.length)));
  const footY=g.y+g.h-line*2.1;
  ctx.fillStyle=t.ink+"55";ctx.fillRect(g.x+pad,footY,g.w-pad*2,1);
  const help=(rows[cursor]?.help||"Choose a row. Press A to open it.").toUpperCase(),lines=[];let current="";
  ctx.font=`400 ${size*.85}px Pixel,monospace`;
  for(const word of help.split(/\s+/)){if(current&&ctx.measureText(current+" "+word).width>g.w-pad*2){lines.push(current);current=word;}else current+=(current?" ":"")+word;}if(current)lines.push(current);
  lines.slice(0,2).forEach((v,i)=>text(ctx,v,g.x+g.w/2,footY+line*(.48+i*.46),size*.85,t.ink,{pixel:true,weight:400,maxWidth:g.w-pad*2}));
  text(ctx,menuHint,g.x+g.w/2,g.y+g.h-line*.42,size*.82,t.ink,{pixel:true,weight:400,maxWidth:g.w-pad*2});
  ctx.restore();
}

// Upright Remote uses the same rows, numbers, sections, hints and navigation on tall glass.
function createRemoteMenu({element,rows,onClose,onPress,theme,animation}) {
  let cursor=0,dead=false;const events=new AbortController();
  const make=(tag,cls,parent=element)=>{const e=document.createElement(tag);e.className=cls;parent.append(e);return e;};
  element.classList.add("remote-menu");
  const shell=make("div","remote-menu-shell"),mark=make("div","remote-menu-mark",shell);mark.textContent="CONTROLLER+";
  const lcd=make("div","remote-menu-lcd",shell),title=make("h2","",lcd),list=make("div","remote-menu-list lcd-scroll",lcd);
  const help=make("p","remote-menu-help",lcd),hint=make("p","remote-menu-help",lcd);hint.textContent=menuHint;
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
    [...deck.children].forEach((key,i)=>Object.assign(key.style,{background:t.buttons[i%4],color:t.labels[i%4],borderColor:t.buttonRims?.[i%4]||t.dpad,textShadow:'none'}));
    art.width=Math.round(w*dpr);art.height=Math.round(h*dpr);const ctx=art.getContext('2d');ctx.scale(dpr,dpr);const outline=new Path2D();outline.roundRect(0,0,w,h,corners());ctx.save();ctx.clip(outline);const bounds=shell.getBoundingClientRect();
    for(const node of [mark,lcd,deck]){const r=node.getBoundingClientRect(),mask=new Path2D();mask.rect(0,0,w,h);mask.addPath(roundRect(r.x-bounds.x-4,r.y-bounds.y-4,r.width+8,r.height+8,4));ctx.clip(mask,'evenodd');}
    const body={width:w,height:h,outline};paintFinish(ctx,body,t,t.bodyId||'classic');if(animation()&&!reduced.matches)paintEffects(ctx,body,t,t.bodyId||'classic',now);ctx.restore();
    if(!document.hidden&&animation()&&!reduced.matches&&t.fx!=='none')effectFrame=requestAnimationFrame(paintLook);
  }
  const resize=new ResizeObserver(()=>paintLook());resize.observe(shell);
  function refresh(){
    if(dead)return;const all=rows();cursor=Math.min(cursor,all.length-1);title.textContent=`SETTINGS ${cursor+1}/${all.length}`;
    const old=list.scrollTop;list.replaceChildren();let section="";
    all.forEach((row,index)=>{
      if(row.section!==section){section=row.section;make("div","menu-section",list).textContent=section;}
      const item=make("button","remote-menu-row",list);item.type="button";item.setAttribute("aria-pressed",String(index===cursor));
      item.setAttribute("aria-label",`${index+1}. ${row.title}, ${row.value||'Open'}`);
      make("span","",item).textContent=`${index+1} ${row.title.toUpperCase()}`;
      make("span","remote-menu-value",item).textContent=(row.change&&index===cursor?`‹ ${row.value} ›`:row.value||"OPEN").toUpperCase();
      item.onclick=e=>{onPress("small");if(cursor===index){if(row.change)row.change(e.clientX<item.getBoundingClientRect().x+item.clientWidth/2?-1:1);else row.activate?.();}else cursor=index;refresh();};
    });
    help.textContent=all[cursor]?.help||"";list.scrollTop=old;paintLook();
    if(cursor===0)list.scrollTop=0;else list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }
  function navigate(action){const all=rows();onPress("small");if(action==="close")return onClose();if(action==="up"||action==="down")cursor=menuStep(cursor,action==="up"?-1:1,all.length);else if(action==="left"||action==="right")all[cursor]?.change?.(action==="left"?-1:1);else if(action==="activate"){if(all[cursor]?.change)cursor=menuStep(cursor,1,all.length);else all[cursor]?.activate?.();}refresh();}
  for(const [name,action] of [["▲","up"],["A OK","activate"],["B BACK","close"],["▼","down"],["◀","left"],["▶","right"]]){const key=make("button","console-key",deck);key.type="button";key.textContent=name;key.onclick=()=>navigate(action);}
  element.addEventListener("keydown",e=>{const action={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",Escape:"close",Enter:"activate"}[e.key];if(action){e.preventDefault();navigate(action);}},{signal:events.signal});
  element.tabIndex=0;refresh();element.focus({preventScroll:true});
  return {refresh,setTurn(){},destroy(){dead=true;cancelAnimationFrame(effectFrame);resize.disconnect();events.abort();element.classList.remove("remote-menu");element.replaceChildren();}};
}

export function createConsoleMenu({element,rows,onClose,onPress=()=>{},insets,remote=false,theme=()=>null,animation=()=>false}) {
  if(remote)return createRemoteMenu({element,rows,onClose,onPress,theme,animation});
  let cursor=0,last=Array(16).fill(0),turn=0,dead=false,start=null;
  const events=new AbortController(),spoken=document.createElement("div");spoken.className="menu-spoken";
  const refresh=()=>{if(dead)return;const all=rows();cursor=Math.min(cursor,all.length-1);if(theme())pad.setTheme(theme(),animation());pad.setStatus({rows:all,cursor});spoken.replaceChildren();all.forEach((row,index)=>{const b=document.createElement("button");b.textContent=`${index+1}. ${row.title}, ${row.value||"Open"}`;b.setAttribute("aria-pressed",String(index===cursor));b.onclick=()=>{if(cursor===index&&!row.change)row.activate?.();else cursor=index;refresh();};b.onkeydown=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.stopPropagation();cursor=index;row.change?.(e.key==="ArrowLeft"?-1:1);refresh();}};spoken.append(b);});};
  function navigate(action){const all=rows();if(action==="up"||action==="down")cursor=menuStep(cursor,action==="up"?-1:1,all.length);else if(action==="close")return onClose();else if(action==="left"||action==="right")all[cursor]?.change?.(action==="left"?-1:1);else if(action==="activate"){const row=all[cursor];if(row?.change)cursor=menuStep(cursor,1,all.length);else row?.activate?.();}refresh();}
  const pad=createGamepad({element,console:true,skin:"classic",theme:theme(),animation:animation(),labels:()=>CLASSIC_LABELS,insets,paintScreen:paintConsoleScreen,onMenu:onClose,onPress,
    onChange:({buttons})=>{const previous=last;last=buttons.slice();for(const [i,action] of [[12,"up"],[13,"down"],[14,"left"],[15,"right"],[1,"activate"],[9,"activate"],[0,"close"],[8,"close"]])if(buttons[i]>.5&&previous[i]<=.5)navigate(action);}});
  element.append(spoken);
  function point(e){const b=element.getBoundingClientRect(),l=pad.layout;let x=e.clientX-b.left,y=e.clientY-b.top;if(turn===90)[x,y]=[y,b.width-x];else if(turn===-90)[x,y]=[b.height-y,x];return [x/l.screen.scale,y/l.screen.scale];}
  element.addEventListener("pointerdown",e=>{if(e.target.closest(".pad-control,.menu-spoken"))return;const [x,y]=point(e),{g}=consoleRows(pad.layout,rows(),cursor);if(x<g.x||x>g.x+g.w||y<g.y||y>g.y+g.h)return;e.preventDefault();start={x,y,last:y,moved:false,id:e.pointerId};element.setPointerCapture(e.pointerId);},{signal:events.signal});
  element.addEventListener("pointermove",e=>{if(!start)return;const [,y]=point(e),{line}=consoleRows(pad.layout,rows(),cursor);if(Math.abs(y-start.last)>line*.6){navigate(y<start.last?"down":"up");start.last=y;start.moved=true;}},{signal:events.signal});
  element.addEventListener("pointerup",e=>{if(!start)return;const s=start;start=null;if(s.moved)return;const [x,y]=point(e),all=rows(),{g,items}=consoleRows(pad.layout,all,cursor),item=items.find(i=>i.row&&y>=i.y&&y<i.y+i.h);if(!item)return;onPress("small");if(cursor===item.index){if(item.row.change)item.row.change(x<g.x+g.w/2?-1:1);else item.row.activate?.();}else cursor=item.index;refresh();},{signal:events.signal});
  element.addEventListener("pointercancel",()=>start=null,{signal:events.signal});
  element.addEventListener("keydown",e=>{if(e.target.matches(".pad-control"))return;const action={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",Enter:"activate",Escape:"close"}[e.key];if(action){e.preventDefault();navigate(action);}},{signal:events.signal});
  element.tabIndex=0;refresh();element.focus({preventScroll:true});
  return {refresh,get layout(){return pad.layout;},setTurn(value){turn=value;pad.setTurn(value);},destroy(){dead=true;events.abort();pad.destroy();spoken.remove();}};
}
