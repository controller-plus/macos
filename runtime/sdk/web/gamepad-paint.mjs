import { pairingLabel } from "./pairing-language.mjs";
import { paintLCDNotice } from "./lcd-text.mjs";
import { REST_LIGHT, sheenShift } from "./look-tilt.mjs";
// Modeled plastic, rubber and glass, painted in native-pad design units. All surfaces are drawn
// here: the static shell is retained on its own canvas, never loaded from a skin image.
import { FACE_IDS, PILL_ANGLE, flapDepth, shoulderLabelSize, labelCenter, centreNameSize, keyNameGap, menuNameGap, shoulderBand, shoulderFlap, shoulderFlaps, shoulderPath, shoulderLabel, innerTrigger, bodyPath, bodyOutlinePath, bodyOutlineLength, padCaptionBoxes, padDisconnectLabelBox, padSilhouette } from "./gamepad-layout.mjs";
import { BUTTONS } from "../src/controls.mjs";
import { isShape, paintFaceShape, isMenuIcon, paintMenuIcon, MENU_ICONS, backArrow, paintLeaveMark } from "./face-shapes.mjs";

const TAU = Math.PI * 2, rad = n => n * Math.PI / 180;
const outlineLengths = new WeakMap();
/** How far a held shoulder sinks behind the shell. */
const FLAP_TRAVEL = 3;
const translucent = color => color.length === 9 && color.slice(7).toLowerCase() !== "ff";
import { PAD_THEMES, padTheme, shade } from "./finish-catalogue.mjs";
import { paintPartsShell, paintPartsControls, partsFittings } from "./gamepad-parts-paint.mjs";
import { controlName } from "./gamepad-parts.mjs";
export { PAD_THEMES, padTheme } from "./finish-catalogue.mjs";
const circle = (x, y, r) => { const p = new Path2D(); p.arc(x, y, r, 0, TAU); return p; };
const roundRect = (x, y, w, h, r) => {
  const p = new Path2D(); r = Math.min(r, w / 2, h / 2);
  p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r);
  p.arcTo(x + w, y + h, x, y + h, r); p.arcTo(x, y + h, x, y, r);
  p.arcTo(x, y, x + w, y, r); p.closePath(); return p;
};
function pill(c, w, h, angle = 0) {
  const p = new Path2D();
  p.addPath(roundRect(-w / 2, -h / 2, w, h, h / 2), new DOMMatrix().translate(...c).rotate(angle));
  return p;
}
function fill(ctx, p, color) { ctx.fillStyle = color; ctx.fill(p); }
function linear(ctx, p, colors, x1, y1, x2, y2, locations = null) {
  const g = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((c, i) => g.addColorStop(locations?.[i] ?? i / (colors.length - 1), c));
  fill(ctx, p, g);
}
function radial(ctx, p, colors, x, y, r, locations = null) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  colors.forEach((c, i) => g.addColorStop(locations?.[i] ?? i / (colors.length - 1), c));
  fill(ctx, p, g);
}
function shadow(ctx, blur, x, y, color) {
  const m = ctx.getTransform(), scale = Math.hypot(m.a, m.b);
  ctx.shadowBlur = blur * scale; ctx.shadowOffsetX = x * scale; ctx.shadowOffsetY = y * scale; ctx.shadowColor = color;
}
function inner(ctx, p, blur, x, y, color, rule = "nonzero") {
  ctx.save(); ctx.clip(p, rule); shadow(ctx, blur, x, y, color);
  const inverse = new Path2D(); inverse.rect(-1500, -1500, 5000, 5000); inverse.addPath(p);
  ctx.fillStyle = "#000"; ctx.fill(inverse, "evenodd"); ctx.restore();
}
// `on` keeps a shadow to the parts it lands on. A body's shadow never falls on the screen
// around the controller: that is where the glow is (body-glow.mjs).
function drop(ctx, p, blur, y, color = "#0009", on = null) {
  ctx.save();
  const outside=new Path2D();outside.rect(-1500,-1500,5000,5000);outside.addPath(p);ctx.clip(outside,"evenodd");
  if (on) ctx.clip(on);
  shadow(ctx, blur, 0, y, color); fill(ctx, p, "#000"); ctx.restore();
}
/** `maxWidth` makes a wide word's letters narrower, `fit` makes the whole word smaller. */
function text(ctx, word, x, y, size, color, { pixel = false, deboss = false, maxWidth, fit, weight = 800, spacing = 0 } = {}) {
  ctx.save();
  ctx.letterSpacing = `${spacing}px`;
  const font = px => `${weight} ${px}px ${pixel ? "Pixel, monospace" : '"Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif'}`;
  ctx.font = font(size);
  let m = ctx.measureText(word);
  if (fit && m.width > fit) { size *= fit / m.width; ctx.font = font(size); m = ctx.measureText(word); }
  // Center on visible ink, as the native glyph-path renderer does, rather than the font box.
  const dx = ((m.actualBoundingBoxLeft || 0) - (m.actualBoundingBoxRight || m.width)) / 2;
  const dy = ((m.actualBoundingBoxAscent || size * .75) - (m.actualBoundingBoxDescent || 0)) / 2;
  ctx.save(); ctx.translate(x, y);
  if (maxWidth && m.width > maxWidth) ctx.scale(maxWidth / m.width, 1);
  if (deboss) { ctx.fillStyle = "#ffffff55"; ctx.fillText(word, dx, dy + 1.2); }
  ctx.fillStyle = color; ctx.fillText(word, dx, dy); ctx.restore(); ctx.restore();
}
/** A key's name pad-printed on the shell, as a controller's is: flat ink in bold rounded type with
 *  a little tracking, no highlight and no shadow (Kaan, 18 Dec 2026: the embossed names had "a
 *  weird effect"). `angle` turns it along a leaning key. */
function printName(ctx, word, x, y, size, color, { angle = 0, maxWidth } = {}) {
  ctx.save(); ctx.translate(x, y); if (angle) ctx.rotate(rad(angle));
  text(ctx, word, 0, 0, size, color, { weight: 700, spacing: .5, maxWidth }); ctx.restore();
}
/** A small key's shallow well moulded into the shell (`y`, `h`: its top and height, for the
 *  shading): the gamepad's SELECT, START and MENU, and the wheel's and flight's dash keys. */
function keyWell(ctx, p, t, y, h) { recess(ctx, p, shade(t.recess, -.06), y, h, .6); }
/** SELECT, START and MENU sit in shallow wells moulded into the shell, 3 units larger all round. */
function paintKeyWells(ctx, l, t) {
  const a = rad(Math.abs(PILL_ANGLE));
  for (const c of [l.select, l.start].filter(Boolean)) {
    const length = l.pillLength + 6, thickness = l.pillThickness + 6, half = (length - thickness) / 2 * Math.sin(a) + thickness / 2;
    keyWell(ctx, pill(c, length, thickness, PILL_ANGLE), t, c[1] - half, half * 2);
  }
  const r = l.menuRadius + 3;
  keyWell(ctx, circle(...l.menu, r), t, l.menu[1] - r, r * 2);
}

export { bodyPath } from "./gamepad-layout.mjs";
export const outlinePath = l => l.kind ? bodyOutlinePath(l) : roundRect(2,2,l.width-4,l.height-4,Math.max(4,l.screen.corner));
function crossPath([cx, cy], a) {
  const h = a * .355, k = h * .32, p = new Path2D();
  const pts = [[-h,-a],[h,-a],[h,-h],[a,-h],[a,h],[h,h],[h,a],[-h,a],[-h,h],[-a,h],[-a,-h],[-h,-h]].map(([x,y]) => [cx+x,cy+y]);
  p.moveTo((pts[11][0]+pts[0][0])/2,(pts[11][1]+pts[0][1])/2);
  pts.forEach((c, i) => p.arcTo(...c, ...pts[(i+1)%12], [2,5,8,11].includes(i) ? k*.8 : k)); p.closePath(); return p;
}
function recess(ctx, p, color, y, h, depth = 1) {
  linear(ctx,p,[shade(color,-.1*depth),color,shade(color,.06*depth)],0,y,0,y+h);
  inner(ctx,p,7*depth,0,5*depth,"#0000006b"); inner(ctx,p,4,0,-3*depth,"#ffffff38");
}

/** The bare shell: moulded plastic filling the screen, grips and edge light. Pads and drawn
 *  surfaces (surface-paint.mjs) both start from it. `l` needs width, height and screen. */
export function paintPlastic(ctx, l, t, skin) {
  const W = l.width, H = l.height, p = l.kind ? bodyPath(l) : l.outline || roundRect(-4,-4,W+8,H+8,0);
  // The shell lights and shades the flaps behind it, wherever a press puts them. Nothing of it
  // falls on the screen: a drawn surface is clipped to its own outline, and a pad has its glow.
  const flaps = l.kind ? shoulderFlaps(l) : [];
  if (flaps.length) {
    const behind = new Path2D();
    for (const [left, trigger] of flaps) { const flap = shoulderPath(l, left, trigger); behind.addPath(flap); behind.addPath(flap, new DOMMatrix().translate(0, FLAP_TRAVEL)); }
    drop(ctx, p, 22, 0, t.rim.slice(0,7) + (skin === "classic" ? "1a" : "47"), behind);
    drop(ctx, p, 14, 7, "#000000b3", behind);
  }
  linear(ctx,p,[t.top,t.bottom],0,0,0,H);
  radial(ctx,p,[skin === "classic" ? "#ffffff38" : "#ffffff1a","#ffffff00"],W/2,H*.18,W*.42);
  if (l.grips) for (const g of l.grips) {
    const r=Math.max(g.base[1]-g.peak[1],Math.abs(g.peak[0]-g.side[0])*2)*.65;
    radial(ctx,p,["#0000","#0000","#00000029"],g.peak[0],g.side[1]-r*.15,r,[0,.72,1]);
  }
  ctx.save(); ctx.clip(p);
  const bounds=l.bounds?{x:l.bounds.left,y:l.bounds.top,w:l.bounds.right-l.bounds.left,h:l.bounds.bottom-l.bounds.top}:{x:0,y:0,w:W,h:H};
  if(skin === "crystal") {
    const circuit=()=>{
    ctx.strokeStyle="#bfe8ff29";ctx.lineWidth=2;let seed=3;
    const next=n=>{seed=(Math.imul(seed,1103515245)+12345)>>>0;return seed%n;};
    for(let i=0;i<52;i++){let x=next(Math.floor(W)),y=next(Math.floor(H));ctx.beginPath();ctx.moveTo(x,y);for(let j=0;j<3;j++){if(next(2)===0)x+=next(120)-60;else y+=next(90)-45;ctx.lineTo(x,y);}ctx.stroke();fill(ctx,circle(x,y,3),"#bfe8ff38");}
    };if(l.kind)paintBodyDecoration(ctx,l,circuit);else circuit();
  }
  let seed = 7;
  const next = n => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return (seed % 10000)/10000*n; };
  for(let i=0;i<2600;i++){const x=bounds.x+next(bounds.w),y=bounds.y+next(bounds.h);fill(ctx,circle(x+.7,y+.7,.7),seed%2?"#00000009":"#ffffff09");}
  ctx.restore();
  const edge=l.kind?bodyOutlinePath(l):p;inner(ctx,edge,6,0,5,t.rim);inner(ctx,edge,10,0,-6,"#00000052");
}


/** Body-only drawing. Keep the backing below translucent wells and printed ink unchanged. */
export function paintBodyDecoration(ctx, l, draw) {
  ctx.save();
  ctx.clip(l.outline || bodyPath(l));
  if (l.kind) {
    const holes = new Path2D(); holes.rect(-4000,-4000,12000,12000);
    const cut = p => { ctx.clip(p, "evenodd"); };
    const avoid = p => { const inverse = new Path2D(holes); inverse.addPath(p); cut(inverse); };
    if (l.parts) for (const p of partsFittings(l)) avoid(p); else {
    if (l.hasDpad) avoid(circle(...l.dpad,l.recess+2));
    avoid(circle(...l.face,l.dish+2));
    for (const c of l.faces.filter(Boolean)) avoid(circle(...c,l.faceRadius+14));
    for (const c of [l.leftStick,l.rightStick].filter(Boolean)) avoid(circle(...c,l.well+2));
    avoid(roundRect(...l.lcd,18));
    for (const c of [l.select,l.start].filter(Boolean)) {
      avoid(pill(c,l.pillLength+8,l.pillThickness+8,PILL_ANGLE));
    }
    avoid(circle(...l.menu,l.menuRadius+3));
    if (l.kind === "complete") {
      if (l.triggerStyle === "inner") for (const left of [true,false]) {
        const tr=innerTrigger(l,left); avoid(pill(tr.center,tr.length+16,tr.thickness+16,tr.angle));
      }
    }
    if (!["console","compact"].includes(l.kind)) for(const left of [true,false]) {
      avoid(shoulderPath(l,left,false));
      if(l.triggers && l.triggerStyle === "stacked") avoid(shoulderPath(l,left,true));
    }
    }
  }
  draw(); ctx.restore();
}

// `decorate` (optional) draws on the plastic before the recesses, for previews such as Pixel FX.
export function paintShell(ctx, l, t, skin, decorate = null) {
  paintPlastic(ctx, l, t, skin);
  if (decorate) paintBodyDecoration(ctx, l, () => decorate(ctx, l, t));
  paintShellDetails(ctx, l, t);
}

/** The groove in the dish under two neighbouring face buttons of radius `r`. */
export function paintGroove(ctx,a,b,r,t) {
  const c=[(a[0]+b[0])/2,(a[1]+b[1])/2],length=Math.hypot(b[0]-a[0],b[1]-a[1])+r*2.5;
  recess(ctx,pill(c,length,r*2.5,Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI),shade(t.dish,-.12),Math.min(a[1],b[1])-r,r*2+Math.abs(a[1]-b[1]),.8);
}
export function paintShellDetails(ctx, l, t) {
  // A parts layout paints each element through this function, one at a time (gamepad-parts-paint.mjs).
  if (l.parts) return paintPartsShell(ctx, l, t);
  if (!l.centreOnly) {
  if(l.hasDpad)recess(ctx,circle(...l.dpad,l.recess),t.recess,l.dpad[1]-l.recess,l.recess*2);
  // The decorative groove is slightly wider than the keys. Keep a plastic seam
  // beside the bezel even on a screen that just fits one more whole pixel of zoom.
  if (l.practice) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(l.bezel.x+l.bezel.w+2,0,l.width,l.height);
    ctx.clip();
  }
  if (!l.practice || !l.rightStick) recess(ctx,circle(...l.face,l.dish),t.dish,l.face[1]-l.dish,l.dish*2);
  if (l.kind === "compact") for (const c of l.faces.filter(Boolean)) recess(ctx,circle(...c,l.faceRadius+12),shade(t.dish,-.12),c[1]-l.faceRadius-12,(l.faceRadius+12)*2,.8);
  for(const [a,b] of l.kind === "compact" ? [] : l.twoButtons?[[l.faces[2],l.faces[1]]]:[[l.faces[3],l.faces[0]],[l.faces[2],l.faces[1]]])paintGroove(ctx,a,b,l.faceRadius,t);
  if (l.practice) ctx.restore();
  for(const c of [l.leftStick,l.rightStick].filter(Boolean))recess(ctx,circle(...c,l.well),shade(t.recess,-.1),c[1]-l.well,l.well*2,1.2);
  }
  if (l.partOnly) return;
  paintKeyWells(ctx, l, t);
  const [x,y,w,h]=l.lcd,bezel=roundRect(x,y,w,h,18),glass=roundRect(x+12,y+12,w-24,h-24,6);
  linear(ctx,bezel,[shade(t.bezel,.25),t.bezel,shade(t.bezel,-.25)],0,y,0,y+h);inner(ctx,bezel,4,0,3,"#0009");
  if (l.practice) {
    paintLinkLight(ctx,x+7,y+25.5,{ link: "ok" });
    paintSignalDots(ctx,x+w-7,y+25.5,{ quality: 3 });
  } else {
    fill(ctx,glass,t.lcd);inner(ctx,glass,4,0,2,"#0009");
    ctx.save();ctx.clip(glass);ctx.fillStyle="#0000000b";for(let i=y+12;i<y+h-12;i+=2)ctx.fillRect(x+12,i,w-24,.65);ctx.restore();
  }
  ctx.font = `800 ${l.brandSize}px "Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif`;
  const brandWidth = ctx.measureText("Controller").width, plusWidth = ctx.measureText("+").width, gap = l.brandSize * .08;
  const brandLeft = l.brand[0] - (brandWidth + plusWidth + gap) / 2;
  text(ctx,"Controller",brandLeft + brandWidth / 2,l.brand[1],l.brandSize,t.print,{deboss:true});
  text(ctx,"+",brandLeft + brandWidth + gap + plusWidth / 2,l.brand[1]-l.brandSize*.05,l.brandSize*1.05,t.accent,{deboss:true});
  // SELECT is painted with the controls: it can become DISCONNECT without moving the key.
  if (l.home) {
    printName(ctx,pairingLabel("Enter code").toUpperCase(),...labelCenter(l,l.start,keyNameGap(l)),centreNameSize(l),t.print,{angle:PILL_ANGLE,maxWidth:l.pillLength});
  } else if (l.start) printName(ctx,"START",...labelCenter(l,l.start,keyNameGap(l)),centreNameSize(l),t.print,{angle:PILL_ANGLE});
  printName(ctx,l.kind==="console"&&!l.gameMenu?"BACK":"MENU",l.menu[0],l.menu[1]+l.menuRadius+menuNameGap(l),centreNameSize(l),t.print);
}

/** `backing` is the colour of the screen behind the pad when a glow lies under the flaps (the
 *  phone's black). A see-through flap is painted over it and so keeps its approved colour;
 *  solid plastic simply covers the glow. */
export function paintShoulders(ctx,l,t,buttons,backing=null) {
  const flaps=shoulderFlaps(l),stacked=flaps.length>2;
  if (!flaps.length) return;
  const held=(left,trigger)=>buttons[(left?4:5)+(trigger?2:0)]>.5;
  const placed=(left,trigger)=>{const p=new Path2D();p.addPath(shoulderPath(l,left,trigger),new DOMMatrix().translate(0,held(left,trigger)?FLAP_TRAVEL:0));return p;};
  // Every backing before any flap: a bumper's would hide the trigger a see-through bumper shows.
  if (backing && [t.bumper,t.trigger].some(c=>c&&translucent(c))) for (const [left,trigger] of flaps) fill(ctx,placed(left,trigger),backing);
  // Flaps behind the shell (top triggers behind the bumpers). Each is a thick slab: a lit top
  // face along its outer edge over a darker front face, the depth showing above the shell.
  for (const [left,trigger] of flaps) {
    const down=held(left,trigger),p=shoulderPath(l,left,trigger),base=trigger?shade(t.trigger||t.bumper,-.16):t.bumper;
    const f=shoulderFlap(l,left,trigger),g=l.grips[left?0:1],top=f.top,bottom=g.peak[1]+16,depth=flapDepth(f)-(down?6:0);
    // A bumper shades the trigger behind it; no flap shades the screen.
    if (stacked && !trigger) drop(ctx,p,down?3:10,down?2:6,"#00000080",placed(left,true));
    ctx.save();ctx.translate(0,down?FLAP_TRAVEL:0);
    // The front face: the slab's depth, darkest where it meets the shell.
    linear(ctx,p,[shade(base,down?-.24:-.14),shade(base,down?-.5:-.44)],0,top+depth,0,bottom);
    // The top face: the part of the flap within `depth` of its outer edge.
    ctx.save();ctx.clip(p);
    const under=new Path2D();under.rect(-4000,-4000,12000,12000);under.addPath(p,new DOMMatrix().translate(0,depth));ctx.clip(under,"evenodd");
    linear(ctx,p,[shade(base,down?.04:.26),shade(base,down?-.06:.08)],0,top,0,top+depth+10);ctx.restore();
    // The crease between the faces, and light on the outer edge.
    ctx.save();ctx.clip(p);const crease=new Path2D();crease.addPath(p,new DOMMatrix().translate(0,depth));ctx.lineWidth=1.4;ctx.strokeStyle=shade(base,-.5)+"99";ctx.stroke(crease);ctx.restore();
    inner(ctx,p,2,0,2,down?"#ffffff1f":"#ffffffa6");
    if(down)paintHeld(ctx,p,4);
    text(ctx,(left?"L":"R")+(trigger?"2":""),...shoulderLabel(l,left,trigger),shoulderLabelSize(l,left,trigger),shade(t.print,-.1),{deboss:true});ctx.restore();
  }
}
/** Whether a key is light, so that its print must be dark. The apps use the same rule. */
export function isLight(hex) {
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));return (r*299+g*587+b*114)/1000>165;
}
// `seated`: the key sits in a well, so it casts a short contact shadow inside it instead of floating.
function rubber(ctx,p,t,y,h,down,seated=false) {
  const base=shade(t.rubber,down?-.2:0);
  if(seated)drop(ctx,p,down?1.5:2.5,down?.5:1.5,"#00000073");else drop(ctx,p,down?2:5,down?1:3.5);
  linear(ctx,p,[shade(base,.3),base,shade(base,-.2)],0,y,0,y+h);inner(ctx,p,2,0,2,down?"#ffffff1a":"#ffffff59");
  if(down)paintHeld(ctx,p,Math.max(2,h*.09));
}
// Press light belongs to the fitting, not the shell's effect pass. Clip both the light and
// the two-tone rim to the cap: even white or almost-black plastic has a visible held state.
export function paintHeld(ctx,p,width=4) {
  ctx.save();ctx.clip(p);ctx.shadowColor='transparent';
  fill(ctx,p,'#ffffff66');
  ctx.lineWidth=width*2;ctx.strokeStyle='#171326d9';ctx.stroke(p);
  ctx.lineWidth=width;ctx.strokeStyle='#fffffff2';ctx.stroke(p);ctx.restore();
}
/** The D-pad's cross, also on the wheel and the flight stick. `down(i)` says whether the button with
 *  the standard index i (12 to 15) is held. */
export function paintDpad(ctx,center,a,t,down,light=null) {
  ctx.save();const p=crossPath(center,a),[x,y]=center;
  const dx=(down(15)?3.5:0)-(down(14)?3.5:0),dy=(down(13)?3.5:0)-(down(12)?3.5:0);
  // A pressed arm tilts into the recess: its shadow deepens on that side. The cross stays put
  // (sliding it uncovered the recess's bright rim on the far side).
  drop(ctx,p,dx||dy?6:8,6+dy*.6);
  linear(ctx,p,[shade(t.dpad,.9),shade(t.dpad,.2),t.dpad],x,y-a,x,y+a);
  inner(ctx,p,2.5,0,2.5,"#ffffff47");inner(ctx,p,5,0,-3,"#0009");
  for(const [i,angle] of [[12,-90],[13,90],[14,180],[15,0]])if(down(i))radial(ctx,p,["#0009","#0000"],x+Math.cos(rad(angle))*a,y+Math.sin(rad(angle))*a,a*.95);
  if(!t.mixed && (t.buttonFX ?? t.fx) === "neon"){ctx.save();ctx.strokeStyle=t.accent;ctx.lineWidth=2.5;shadow(ctx,8,0,0,t.accent);ctx.stroke(p);ctx.restore();}
  if(t.keyMetal)keyGlint(ctx,p,x,y,a,t.keyMetal,light);
  const dimple=circle(x,y,a*.26);radial(ctx,dimple,[shade(t.dpad,-.4),shade(t.dpad,.35)],x,y-a*.06,a*.3);inner(ctx,dimple,3,0,2,"#0009");
  for(const [i,angle] of [[12,-90],[13,90],[14,180],[15,0]])if(down(i)){
    ctx.save();ctx.clip(p);const arm=new Path2D();
    arm.addPath(roundRect(0,-a*.355,a,a*.71,a*.1),new DOMMatrix().translate(x,y).rotate(angle));
    paintHeld(ctx,arm,a*.09);ctx.restore();
  }
  for(const angle of [-90,90,180,0]){const a0=rad(angle),tx=x+Math.cos(a0)*a*.8,ty=y+Math.sin(a0)*a*.8,s=a*.11,arrow=new Path2D();arrow.moveTo(tx,ty);arrow.lineTo(tx-Math.cos(a0)*s*1.6+Math.cos(a0+Math.PI/2)*s,ty-Math.sin(a0)*s*1.6+Math.sin(a0+Math.PI/2)*s);arrow.lineTo(tx-Math.cos(a0)*s*1.6-Math.cos(a0+Math.PI/2)*s,ty-Math.sin(a0)*s*1.6-Math.sin(a0+Math.PI/2)*s);arrow.closePath();fill(ctx,arrow,"#0009");}if(t.dpadRim){ctx.strokeStyle=t.dpadRim;ctx.lineWidth=2;ctx.stroke(p);}ctx.restore();
}
export function paintControls(ctx,l,t,input,labels,menuDown=false,{hostMissing=false,disconnectDown=false,light=null}={}) {
  if (l.parts) return paintPartsControls(ctx, l, t, input, labels, menuDown, { hostMissing, disconnectDown });
  const down=i=>i===8&&hostMissing?disconnectDown:input.buttons[i]>.5;
  if (!l.centreOnly) {
  if(l.hasDpad)paintDpad(ctx,l.dpad,l.arm,t,down,light);
  l.faces.forEach((c,i)=>{
    if(!c)return;ctx.save();
    // A menu key (a check or a back arrow) is green or red with white ink in every finish; the
    // finish keeps its own treatment of the cap.
    const name=faceName(l,labels,i),icon=isMenuIcon(name)?MENU_ICONS[name]:null,cap=icon?icon.color:t.buttons[i],ink=icon?icon.ink:t.labels[i];
    const pressed=down(BUTTONS.indexOf(FACE_IDS[i])),r=l.faceRadius,p=circle(...c,r),base=shade(cap,pressed?-.24:0);
    drop(ctx,p,pressed?2:8,pressed?1:6);ctx.translate(0,pressed?4:0);
    if(!t.mixed && (t.buttonFX ?? t.fx) === "neon") {
      radial(ctx,p,[cap+(pressed?"a6":"38"),"#0b0b10"],...c,r);
      ctx.save();ctx.strokeStyle=cap;ctx.lineWidth=r*.09;shadow(ctx,9,0,0,cap);ctx.stroke(p);ctx.restore();
      if(pressed)paintHeld(ctx,p,r*.12);
      ctx.save();shadow(ctx,6,0,0,cap);paintFaceName(ctx,l,labels,i,c,r,"#fff");ctx.restore();
    } else {
    radial(ctx,p,[shade(base,pressed?.12:.35),base,shade(base,-.3)],c[0]-r*.3,c[1]-r*.35,r*1.45,[0,.45,1]);inner(ctx,p,5,0,-3,"#00000059");if(pressed)inner(ctx,p,7,0,5,"#0007");
    ctx.strokeStyle=shade(base,-.45);ctx.lineWidth=1.6;ctx.stroke(p);
    const gloss=new Path2D();gloss.ellipse(c[0],c[1]-r*.5,r*.62,r*.36,0,0,TAU);linear(ctx,gloss,[pressed?"#ffffff40":"#ffffff8c","#ffffff00"],0,c[1]-r*.86,0,c[1]-r*.14);
    if(t.mixed)fill(ctx,circle(...c,r*.82),cap);
    if(t.keyMetal&&!icon)keyGlint(ctx,p,c[0],c[1],r,t.keyMetal,light);
    if(pressed)paintHeld(ctx,p,r*.12);
    paintFaceName(ctx,l,labels,i,c,r,ink);    }
    if(t.buttonRims?.[i]){ctx.strokeStyle=t.buttonRims[i];ctx.lineWidth=2;ctx.stroke(p);}
    ctx.restore();
  });
  for(const [i,c] of [l.leftStick,l.rightStick].entries()) {
    if(!c)continue;const travel=l.well-l.cap*.92,r=l.cap,pressed=down(10+i);
    const x=c[0]+(input.axes[i*2]||0)*travel,y=c[1]+(input.axes[i*2+1]||0)*travel+(pressed?3:0),p=circle(x,y,r),s=shade(t.stick,pressed?-.2:0);
    drop(ctx,p,pressed?4:10,pressed?2:7);radial(ctx,p,[shade(s,1.2),shade(s,.3),s],x-r*.25,y-r*.35,r*1.3);
    const top=circle(x,y,r*.7);radial(ctx,top,[shade(s,-.3),shade(s,.6)],x,y-r*.1,r*.75);inner(ctx,top,4,0,3,"#000b");
    ctx.strokeStyle="#ffffff14";ctx.lineWidth=1.4;ctx.beginPath();for(let k=0;k<24;k++){const a=k*Math.PI/12;ctx.moveTo(x+Math.cos(a)*r*.74,y+Math.sin(a)*r*.74);ctx.lineTo(x+Math.cos(a)*r*.94,y+Math.sin(a)*r*.94);}ctx.stroke();
    if(t.stickRim){ctx.strokeStyle=t.stickRim;ctx.lineWidth=2;ctx.stroke(p);}
    if(pressed)paintHeld(ctx,p,r*.12);
    if(l.kind==="complete")text(ctx,i?"R3":"L3",c[0]+l.well*.82,c[1]+l.well*.86,11,pressed?t.ink:t.print,{deboss:true});
  }
  }
  if (l.partOnly) return;
  for (const [i,c] of [[8,l.select],[9,l.start]]) {
    if (!c) continue;
    const leave = i === 8 && !l.home && (l.practice || hostMissing);
    const cap = leave ? {...t,rubber:"#d93a3f"} : i === 8 && l.home ? {...t,rubber:"#a7db6b"} : t;
    ctx.save();
    ctx.translate(0,down(i) ? 2 : 0);
    rubber(ctx,pill(c,l.pillLength,l.pillThickness,PILL_ANGLE),cap,c[1]-20,40,down(i),true);
    if (leave) paintLeaveMark(ctx,c,l.pillThickness*.27,!l.practice,down(i));
    if (i === 8 && l.home) {
      // The scan screen's viewfinder leans with the key the first arrow points to.
      ctx.translate(...c);
      ctx.rotate(rad(PILL_ANGLE));
      const unit = l.pillThickness * .3 / 8;
      ctx.scale(unit, unit);
      ctx.strokeStyle = ctx.fillStyle = "#1d3a0be0";
      ctx.lineWidth = 2.1;
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.stroke(new Path2D("M-8 -3V-8H-3M3 -8H8V-3M8 3V8H3M-3 8H-8V3"));
      ctx.fill(new Path2D("M-4.4 -4.4H-1V-1H-4.4Z M1 -4.4H4.4V-1H1Z M-4.4 1H-1V4.4H-4.4Z M1.6 1.6H4V4H1.6Z"));
    }
    ctx.restore();
  }
  if (l.select) {
    if (l.home) printName(ctx,pairingLabel("SCAN QR"),...labelCenter(l,l.select,keyNameGap(l)),centreNameSize(l),t.print,{angle:PILL_ANGLE,maxWidth:l.pillLength});
    else if (l.practice) printName(ctx,pairingLabel("BACK"),...labelCenter(l,l.select,keyNameGap(l)),centreNameSize(l),t.print,{angle:PILL_ANGLE,maxWidth:64});
    else if (hostMissing) { const [x,y,w,h] = padDisconnectLabelBox(l); printName(ctx,"DISCONNECT",x+w/2,y+h/2,centreNameSize(l),t.print,{maxWidth:w}); } // the key is red; the name in the finish's ink reads on every finish
    else printName(ctx,"SELECT",...labelCenter(l,l.select,keyNameGap(l)),centreNameSize(l),t.print,{angle:PILL_ANGLE});
  }
  const r=l.menuRadius,c=l.menu;ctx.save();ctx.translate(0,menuDown?2:0);rubber(ctx,circle(...c,r),t,c[1]-r,r*2,menuDown,true);
  if(l.kind==="console"&&!l.gameMenu){
    // In the menu the key is BACK (Kaan, 18 Dec 2026): a hooked arrow, as on a TV remote and in the apps.
    const arrow=backArrow(c,r*.5);
    ctx.strokeStyle=ctx.fillStyle=shade(t.print,.25);ctx.lineWidth=r*.17;ctx.lineCap="round";ctx.lineJoin="round";ctx.stroke(arrow.shaft);ctx.fill(arrow.head);
    ctx.restore();
  } else {
  const gear=new Path2D();for(let i=0;i<16;i++){const a=i*Math.PI/8-Math.PI/2,rr=r*(i%2?.46:.62);for(const offset of [-.36,.36]){const x=c[0]+Math.cos(a+Math.PI/8*offset)*rr,y=c[1]+Math.sin(a+Math.PI/8*offset)*rr;if(!i&&offset<0)gear.moveTo(x,y);else gear.lineTo(x,y);}}gear.closePath();gear.addPath(circle(...c,r*.2));ctx.fillStyle=shade(t.print,.25);ctx.fill(gear,"evenodd");ctx.restore();
  }
  if(l.kind==="complete" && l.triggerStyle === "inner")for(const [i,left] of [[6,true],[7,false]]){
    // L2 / R2 inside the shell: firm rubber pads in a shallow well beside the screen.
    const tr=innerTrigger(l,left),c=tr.center,p=pill(c,tr.length,tr.thickness,tr.angle),base=shade(t.trigger||t.bumper,down(i)?-.28:-.12);
    recess(ctx,pill(c,tr.length+12,tr.thickness+12,tr.angle),shade(t.recess,-.05),c[1]-22,44,.8);
    ctx.save();ctx.translate(0,down(i)?3:0);drop(ctx,p,down(i)?2:6,down(i)?1:4);linear(ctx,p,[shade(base,.22),base,shade(base,-.18)],0,c[1]-16,0,c[1]+16);inner(ctx,p,2,0,2,down(i)?"#ffffff1f":"#ffffff73");if(down(i))paintHeld(ctx,p,3);text(ctx,i===6?"L2":"R2",...c,17,t.print,{deboss:true});ctx.restore();
  }
}

const faceName = (l,labels,i) => l.kind === "compact" ? l.compactLabels[FACE_IDS[i]] || labels[FACE_IDS[i]] : labels[FACE_IDS[i]];
function paintFaceName(ctx,l,labels,i,c,r,color) {
  const name = faceName(l,labels,i);
  // PlayStation shapes and the menu's check and back arrow are drawn, in the colour the letter would have had.
  if (isShape(name)) return paintFaceShape(ctx, name, c, r, color, l.faceLabelScale || 1);
  if (isMenuIcon(name)) return paintMenuIcon(ctx, name, c, r, color, l.faceLabelScale || 1);
  let size = l.kind === "compact" ? Math.min(30, r * .5) : r * (name.length > 2 ? .5 : 1.02);
  size *= l.faceLabelScale || 1;
  const width = r * (l.faceLabelScale ? 1.95 : 1.65), min = size * .6;
  if (l.kind === "compact") {
    ctx.font = `800 ${size}px "Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif`;
    size = Math.max(min, Math.min(size, size * width / Math.max(1,ctx.measureText(name).width)));
  }
  text(ctx,name,...c,size,color,{maxWidth:width});
}

/** The word or letter on the key that a caption belongs to, or "" where no key shows one. */
function capName(l,labels,id) {
  if (l.parts) { const c = l.controls.find(c => c.kind === "button" && c.target === id); return c ? controlName(c, labels) : ""; }
  const i = FACE_IDS.indexOf(id);
  return l.faces[i] ? faceName(l,labels,i) : "";
}

export function paintCaptions(ctx,l,t,captions={},labels={}) {
  for (const [id,[x,y,w,h]] of Object.entries(padCaptionBoxes(l))) {
    const name = captions[id];
    if (typeof name !== "string" || !name) continue;
    // The key already says it: the same word under it is noise.
    if (capName(l,labels,id)?.trim().toUpperCase() === name.trim().toUpperCase()) continue;
    const word = name.toUpperCase();
    ctx.font = `800 ${h * .8}px Pixel,monospace`;
    const size = Math.max(h * .48, Math.min(h * .8, h * .8 * w / Math.max(1, ctx.measureText(word).width)));
    text(ctx,word,x+w/2,y+h/2,size,t.print,{pixel:true,maxWidth:w,deboss:true});
  }
}

/** Three stable pixel rows. Measure the final font before dropping a character. */
export function paintReadout(ctx, {x,y,w,h}, ink, lines) {
  const pad=w*.05,row=h/3,available=w-2*pad;
  const rows=lines.slice(0,3).map(line=>line.slice(0,20));
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  const min=row*.26;
  let size=row*.58;
  // The browser can round a fractional font size up. Leave a small margin on
  // resizes and measure again so a rounding error never costs a whole letter.
  for(let attempt=0; ;attempt++){
    ctx.font=`800 ${size}px Pixel,monospace`;
    const widest=Math.max(0,...rows.map(line=>ctx.measureText(line).width));
    if(widest<=available || size<=min || attempt===3)break;
    size=Math.max(min,size*available/widest*.99);
  }
  ctx.textAlign="left";ctx.textBaseline="middle";
  ctx.fillStyle=ink;
  rows.forEach((line,i)=>{
    let shown=line;
    while(shown && ctx.measureText(shown).width>available)shown=shown.slice(0,-1);
    ctx.fillText(shown,x+pad,y+row*(i+.5));
  });
  ctx.restore();
}

// The status light beside the screen: green connected, amber connecting or slow, red lost, dark when
// not in a game. The three dots on the other side show how good the connection is (orange on
// mobile data). Both sit on the bezel, outside the glass.
export const LINK_COLORS = { ok: "#4ade80", slow: "#fbbf24", connecting: "#fbbf24", lost: "#ef4444", off: "#5a1d1d" };
export function linkOf(status = {}) { return LINK_COLORS[status.link] ? status.link : status.connected ? "ok" : "off"; }
export function paintLinkLight(ctx, x, y, status) {
  const link = linkOf(status), c = LINK_COLORS[link], dot = circle(x, y, 3.5);
  if (link !== "off") { ctx.save(); ctx.shadowColor = c; ctx.shadowBlur = 7; fill(ctx, dot, c); ctx.restore(); }
  radial(ctx, dot, [shade(c, link === "off" ? .1 : .55), c], x - 1, y - 1.5, 7);
}
export function paintSignalDots(ctx, x, y, { quality = 0, cellular = false } = {}) {
  const on = cellular ? "#ff8a3d" : "#4ade80";
  for (let i = 0; i < 3; i++) {
    // Bottom to top, like a phone's signal: the first dot lights for any connection.
    const lit = i < quality, dot = circle(x, y + 8 - i * 8, 2.6);
    if (lit) { ctx.save(); ctx.shadowColor = on; ctx.shadowBlur = 5; fill(ctx, dot, on); ctx.restore(); }
    radial(ctx, dot, lit ? [shade(on, .5), on] : ["#3a3a40", "#1d1d22"], x - .8, y + 7 - i * 8, 5);
  }
}
// Reserve one edge of the glass for the arrow. Split a long instruction at the
// nearest word break to its middle so both lines keep the same pixel size.
function paintScanPrompt(ctx, l, ink, title, detail, above) {
  const [x,y,w,h] = l.lcd, cx = x + w / 2, height = h - 24, width = (w - 24) * .9;
  const arrow = Math.max(9, Math.min(height * .14, 16)), s = Math.max(5, arrow * .45);
  const mid = y + h / 2 + (above ? arrow : -arrow) / 2;
  const twoLines = 1.5 + 2 * .7 * 1.3; // title, gap and two lines at 70% of the title size
  const size = Math.min(l.kind === "complete" ? 13 : 19, (height * .9 - arrow) / twoLines);
  const small = size * .7;
  ctx.font = `400 ${small}px Pixel, monospace`;
  const lines = [detail];
  if (ctx.measureText(detail).width > width) {
    let split = 0;
    for (let i = 1; i < detail.length; i++) {
      if (detail[i] === " " && Math.abs(i - detail.length / 2) < Math.abs(split - detail.length / 2)) split = i;
    }
    if (split) lines.splice(0, 1, detail.slice(0, split), detail.slice(split + 1));
  }
  const fit = small * Math.min(1, width / Math.max(...lines.map(line => ctx.measureText(line).width)));
  const top = mid - (1.5 * size + lines.length * small * 1.3) / 2;
  text(ctx, title, cx, top + size * .6, size, ink, { pixel:true, maxWidth:width });
  lines.forEach((line, i) => text(ctx, line, cx, top + size * 1.5 + (i + .5) * small * 1.3,
    fit, ink, { pixel:true, weight:400, maxWidth:width }));
  const ax = above ? cx : Math.max(cx - width / 2 + s, l.select[0]), dy = above ? -s : s;
  const ay = above ? y + 12 + height * .05 + arrow * .55 : y + h - 12 - height * .05 - arrow * .5;
  ctx.beginPath();
  ctx.moveTo(ax, ay + dy * .75);
  ctx.lineTo(ax - s, ay - dy * .5);
  ctx.lineTo(ax + s, ay - dy * .5);
  ctx.fillStyle = ink;
  ctx.fill();
}

export function paintLCD(ctx,l,t,{label="",name="PLAYER",route="CONNECTING",hint="",hintPage=0,code="",cellular=false,connected=false,link=undefined,quality=0,lcd=null,notice=false,onNoticePage,practiceHint=false}={}) {
  const [x,y,w,h]=l.lcd,glass=roundRect(x+12,y+12,w-24,h-24,6);
  ctx.save();ctx.beginPath();ctx.rect(x+12,y+12,w-24,h-24);ctx.clip();ctx.fillStyle=t.lcd;ctx.fillRect(x+12,y+12,w-24,h-24);
  ctx.fillStyle=t.ink+"0b";for(let sy=y+12;sy<y+h-12;sy+=2)ctx.fillRect(x+12,sy,w-24,.65);
  if(t.lcdGlow)shadow(ctx,3.5,0,0,t.ink);
  const cx=x+w/2,available=w-40;
  // A local message (an error, a permission notice) shows over the game's readout until it clears;
  // the game's own hint does not hide its readout.
  if (notice && hint) {
    paintLCDNotice(ctx, {x:x+12,y:y+12,w:w-24,h:h-24}, t.ink, {hint,code,hintPage,onNoticePage}, l.kind === "complete" ? 11 : 13);
  }
  else if(lcd!==null)paintReadout(ctx,{x:x+12,y:y+12,w:w-24,h:h-24},t.ink,lcd);
  else if(l.home)paintScanPrompt(ctx,l,t.ink,(label||name).toUpperCase(),route.toUpperCase(),practiceHint);
  else {
  text(ctx,(label||name).toUpperCase(),cx,y+h*.31,l.kind==="complete"?15:20,t.ink,{pixel:true,maxWidth:available});
  const routeY=y+h*.54;
  text(ctx,route.toUpperCase(),cx,routeY,l.kind==="complete"?9:11,t.ink,{pixel:true,maxWidth:available});
  if(hint){
    ctx.font="800 9px Pixel, monospace";
    const words=hint.toUpperCase().split(/\s+/),lines=[];let line="";
    for(const word of words){const next=line?line+" "+word:word;if(ctx.measureText(next).width>available&&line){lines.push(line);line=word;}else line=next;}if(line)lines.push(line);
    const start = (hintPage % Math.ceil(lines.length / 2)) * 2;
    // Fit both lines inside the glass on short LCDs. Keep single lines in their usual position.
    const page = lines.slice(start,start+2);
    const lastCenter = y + h - 12 - 6;
    const firstCenter = Math.min(y + h * .73, lastCenter - (page.length - 1) * 12);
    page.forEach((v,i)=>text(ctx,v,cx,firstCenter+i*12,9,t.ink,{pixel:true,maxWidth:available}));
  }
  }
  ctx.restore();
  paintLinkLight(ctx,x+6,y+25.5,{link,connected});
  paintSignalDots(ctx,x+w-6,y+25.5,{quality:linkOf({link,connected})==="off"?0:quality,cellular});
}

function paintSheen(ctx,l,t,skin,time,bursts = [],light = REST_LIGHT) {
  const p=l.outline || bodyOutlinePath(l),phase=(time/(skin==="crystal"?4500:7000))%1;
  // While the phone moves the sweep follows it, then drifts on (look-tilt.mjs).
  const follow=sheenShift(light)*l.width;
  if(skin === "neon") {
    const colors=["#22d3ee","#a855f7","#f472b6","#22d3ee"],h=(time%6000)/2000,i=Math.floor(h),f=h-i;
    const color="#"+[1,3,5].map(k=>Math.round(parseInt(colors[i].slice(k,k+2),16)*(1-f)+parseInt(colors[i+1].slice(k,k+2),16)*f).toString(16).padStart(2,"0")).join("");
    ctx.save();ctx.lineWidth=2.5/(l.screen?.scale || 1);ctx.strokeStyle=color;shadow(ctx,10,0,0,color);ctx.stroke(p);
    // A short bright segment travels around the same outline.
    if(!outlineLengths.has(l))outlineLengths.set(l,l.kind ? bodyOutlineLength(l) : 2*(l.width+l.height));
    const perimeter=outlineLengths.get(l);
    ctx.lineWidth=5/(l.screen?.scale || 1);ctx.lineCap="round";ctx.strokeStyle="#fff";ctx.setLineDash([perimeter*.06,perimeter*.94]);ctx.lineDashOffset=-(time%4500)/4500*perimeter;shadow(ctx,8,0,0,"#fff");ctx.stroke(p);ctx.restore();
  } else {
    ctx.save();ctx.clip(p);
    const center=-400+phase*(l.width+800)+follow,g=ctx.createLinearGradient(center-180,0,center+180,160);
    g.addColorStop(0,"#ffffff00");g.addColorStop(.5,skin==="crystal"?"#ffffff47":skin==="afterglow"?"#ffd2a824":"#ffffff24");g.addColorStop(1,"#ffffff00");fill(ctx,p,g);
    if(skin==="afterglow"){
      const f=(Math.sin(time/9000*Math.PI-Math.PI/2)+1)*.3;
      const bands=ctx.createLinearGradient(l.width*f,l.height*(1-f),l.width,0);
      ["#ff8a4c29","#ff4f8b29","#a855f729","#0000"].forEach((c,i)=>bands.addColorStop(i/3,c));fill(ctx,p,bands);
    }ctx.restore();
  }
  for(const b of bursts){const f=(time-b.time)/500;if(f<0||f>1)continue;ctx.save();ctx.globalAlpha=1-f;ctx.strokeStyle=b.color;ctx.lineWidth=2.5;shadow(ctx,8,0,0,b.color);ctx.stroke(circle(...b.center,b.radius*(1+f)));ctx.restore();}
}

/**
 * A press's light (Kaan, 21 Dec 2026: "when I press a button - the effects should radiate from
 * under the buttons - over the controller - ... includin the buttonpad"): the ring a face button
 * throws, on a layer of its own over the wells and the button pad and under every cap and the
 * screen, inside the shell and its flaps, as the apps draw their sparks.
 */
export function paintPressLight(ctx,l,bursts,time) {
  if(!bursts.length)return;
  // The flaps run behind the shell: each part is lit outside the parts before it, so the
  // silhouette is lit once wherever its outlines overlap, whichever way each one winds.
  const parts=padSilhouette(l);
  parts.forEach((part,i)=>{
    ctx.save();ctx.clip(part);
    for(const before of parts.slice(0,i)){const outside=new Path2D();outside.rect(-1e5,-1e5,2e5,2e5);outside.addPath(before);ctx.clip(outside,"evenodd");}
    for(const b of bursts){const f=(time-b.time)/500;if(f<0||f>1)continue;ctx.save();ctx.globalAlpha=1-f;ctx.strokeStyle=b.color;ctx.lineWidth=2.5;shadow(ctx,8,0,0,b.color);ctx.stroke(circle(...b.center,b.radius*(1+f)));ctx.restore();}
    ctx.restore();
  });
}

// The modelling kit, shared with drawn surfaces (surface-paint.mjs).
export { shade, circle, roundRect, pill, fill, linear, radial, shadow, inner, drop, text, recess, rubber, keyWell, printName };

/** `light` is the phone's tilt for a shiny look (look-tilt.mjs); REST_LIGHT is the designed still look.
 *  Pass null where another layer draws the metal's moving light (the gamepad's effects layer). */
export function paintFinish(ctx, l, theme, skin, time = null, light = REST_LIGHT) {
  const p = l.outline || bodyPath(l), W = l.width, H = l.height;
  ctx.save(); ctx.clip(p);
  if (theme.split) for (const [i, color] of theme.split.entries()) {
    ctx.save(); ctx.beginPath(); ctx.rect(i ? W / 2 : 0, 0, W / 2, H); ctx.clip();
    linear(ctx, p, [shade(color, .12), color, shade(color, -.22)], 0, 0, 0, H); ctx.restore();
  }
  if (theme.texture === "wood") {
    const inset = l.kind === "complete" ? 126 : 75;
    const from = (l.grips?.[0]?.peak[0] ?? l.dpad?.[0] ?? W*.08) + inset, to = (l.grips?.at(-1)?.peak[0] ?? l.face?.[0] ?? W*.92) - inset;
    const top=l.topDip ?? l.bounds?.top ?? 0, y = top + 6, h = Math.max(60, (l.lcd?.[1] ?? H*.3) - top - 12), band = roundRect(from, y, Math.max(0, to - from), h, 14);
    linear(ctx, band, ["#7a4a26", "#5c341a", "#3f2210"], 0, y, 0, y + h);
    ctx.save(); ctx.clip(band); ctx.strokeStyle = "#0004"; ctx.lineWidth = 1.3;
    for (let i = 0; i < 22; i++) { ctx.beginPath(); for (let x = from; x < to; x += 8) { const yy = y + h * i / 22 + Math.sin(x / 40 + i * 1.7) * (2 + i % 4); if (x === from) ctx.moveTo(x, yy); else ctx.lineTo(x, yy); } ctx.stroke(); } ctx.restore();
  } else if (theme.texture === "carbon") {
    for (let y = 0; y < H; y += 6) for (let x = (y / 6) % 2 ? -6 : 0; x < W; x += 12) { ctx.fillStyle = "#ffffff0d"; ctx.fillRect(x, y, 6, 6); ctx.fillStyle = "#0003"; ctx.fillRect(x + 6, y, 6, 6); }
  } else if (theme.texture === "camo") {
    const colors = theme.pattern?.length ? theme.pattern : ["#3b4529d9", "#8a7a4fd9", "#2c2a1ed9", "#56603dd9"];
    let seed = 19; const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 70; i++) { const x = rand() * W, y = rand() * H, r = 18 + rand() * 46, blob = new Path2D(); for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2, rr = r * (.6 + rand() * .6), xx = x + Math.cos(a) * rr, yy = y + Math.sin(a) * rr * .7; if (!k) blob.moveTo(xx, yy); else blob.lineTo(xx, yy); } blob.closePath(); fill(ctx, blob, colors[i % colors.length]); }
  } else if (theme.texture === "digital") {
    // Pixel camouflage: camo patches drawn on a grid of square pixels, the LCD's own kind of dot.
    const colors = theme.pattern?.length ? theme.pattern : ["#3b4529", "#8a7a4f", "#2c2a1e", "#56603d"];
    let seed = 23; const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const cell = Math.max(6, Math.round(W / 110)), cols = Math.ceil(W / cell), rows = Math.ceil(H / cell), grid = new Int8Array(cols * rows).fill(-1);
    for (let i = 0; i < 150; i++) {
      const cx = rand() * cols, cy = rand() * rows, r = 1.2 + rand() * 3.6, c = i % colors.length;
      for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r * 1.5); x <= cx + r * 1.5; x++) {
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        const dx = (x - cx) / 1.5, dy = y - cy; if (dx * dx + dy * dy <= r * r * (.7 + rand() * .6)) grid[y * cols + x] = c;
      }
    }
    // One rectangle per run of a colour, reaching a little into the next row and run, so no hairline shows between pixels.
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols;) {
      const c = grid[y * cols + x]; let end = x + 1;
      while (end < cols && grid[y * cols + end] === c) end++;
      if (c >= 0) { ctx.fillStyle = colors[c]; ctx.fillRect(x * cell, y * cell, (end - x) * cell + .6, cell + .6); }
      x = end;
    }
  } else if (theme.texture === "metal" && light) paintMetalLight(ctx, l, theme, light);
  if (time != null && ["galaxy", "lava", "aurora"].includes(theme.fx)) {
    const colors = theme.accents?.length ? theme.accents : [theme.accent];
    colors.forEach((c, i) => { const x = W * (.5 + .3 * Math.sin(time / (9000 + i * 3000) + i * 2)), y = H * (.5 + .3 * Math.cos(time / (11000 + i * 2000) + i)); radial(ctx, p, [c.slice(0, 7) + "70", c.slice(0, 7) + "00"], x, y, H * .65); });
    if (theme.fx === "galaxy") for (let i = 0; i < 80; i++) { ctx.globalAlpha = .2 + .6 * (1 + Math.sin(time / 700 + i)) / 2; fill(ctx, circle((i * 149) % W, (i * 79) % H, 1.4), "#fff"); }
  } else if (time != null && theme.fx === "synthwave") {
    radial(ctx, p, ["#ffe25988", "#ff2e8800"], W / 2, H * .42, H * .3);
    ctx.strokeStyle = "#ff2e888c"; ctx.lineWidth = 1.5;
    for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * W * .02, H * .62); ctx.lineTo(W / 2 + i * W * .16, H); ctx.stroke(); }
    ctx.fillStyle = "#00e5ff80"; for (let i = 0; i < 8; i++) ctx.fillRect(0, H * .62 + ((i + time % 900 / 900) / 8) * H * .38, W, 1.5);
  }
  ctx.restore();
  if (time != null && theme.fx !== "none") {
    if (theme.fx === "rainbow") { const gradient = ctx.createConicGradient(time / 1000, W / 2, H / 2); (theme.accents || [theme.accent, theme.accent]).forEach((c, i, a) => gradient.addColorStop(i / (a.length - 1), c)); ctx.save(); ctx.strokeStyle = gradient; ctx.lineWidth = 4; ctx.stroke(p); ctx.restore(); }
    else if (!["galaxy", "lava", "synthwave", "aurora"].includes(theme.fx)) paintSheen(ctx, l, theme, theme.fx === "neon" ? "neon" : theme.fx === "crystal" ? "crystal" : theme.mixed ? theme.fx : skin, time, [], light);
  }
}


/** Polished metal, as a curved shell mirrors a bright room: a wide soft light along the top, the floor's dark band
 *  across the middle with a faint bounce under it, and a narrow glint leaning down each grip. `pattern` gives the
 *  metal's own light and shadow, so gold reflects warm and steel cool. The room stays put as the phone moves
 *  (look-tilt.mjs): leaning slides the light up or down, rolling turns the bands the other way and slides the
 *  glints, within bounds that never wash the metal out. At REST_LIGHT this is the designed still look. */
export function paintMetalLight(ctx, l, theme, light = REST_LIGHT) {
  if (theme.texture !== "metal") return;
  const p = l.outline || bodyPath(l), W = l.width, H = l.height, tx = light?.x || 0, ty = light?.y || 0;
  const [glow = "#ffffff", dark = "#000000"] = theme.pattern || [];
  const hex = (c, a) => c.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");
  const dy = ty * METAL_MOVE.lean * H, turn = -tx * METAL_MOVE.turn * Math.PI / 180;
  ctx.save(); ctx.clip(p);
  ctx.save();
  if (turn) { ctx.translate(W / 2, H / 2); ctx.rotate(turn); ctx.translate(-W / 2, -H / 2); }
  const band = (y0, y1, c, stops) => {
    const g = ctx.createLinearGradient(0, H * y0 + dy, 0, H * y1 + dy);
    for (const [at, a] of stops) g.addColorStop(at, hex(c, a));
    ctx.fillStyle = g; ctx.fillRect(-W * .3, H * y0 + dy, W * 1.6, H * (y1 - y0));
  };
  band(0, .44, glow, [[0, 0], [.32, .8], [.5, .5], [1, 0]]);
  band(.38, .8, dark, [[0, 0], [.5, .42], [1, 0]]);
  band(.76, 1, glow, [[0, 0], [.55, .32], [1, 0]]);
  ctx.restore();
  for (const [x, lean] of [[.17, 1], [.83, -1]]) {
    ctx.save(); ctx.translate(W * (x - tx * METAL_MOVE.slide), H * .58 + dy); ctx.rotate(lean * .42 - tx * METAL_MOVE.lean2);
    const g = ctx.createLinearGradient(-W * .05, 0, W * .05, 0);
    [[0, 0], [.42, .1], [.5, .55], [.58, .1], [1, 0]].forEach(([at, a]) => g.addColorStop(at, hex(glow, a)));
    ctx.fillStyle = g; ctx.fillRect(-W * .05, -H, W * .1, H * 2); ctx.restore();
  }
  ctx.restore();
}
/** How far the metal's light moves at a full tilt: up or down by `lean` of the height, turned by `turn`
 *  degrees, the glints slid by `slide` of the width and leaning `lean2` radians more. */
export const METAL_MOVE = Object.freeze({ lean: .08, turn: 8, slide: .06, lean2: .14 });
/** A gold key catches the light as the phone tilts: a soft spot on the cap that grows with the tilt and
 *  moves against it. Nothing at the still look. */
function keyGlint(ctx, p, cx, cy, r, color, light) {
  const tx = light?.x || 0, ty = light?.y || 0, k = Math.min(1, Math.hypot(tx, ty));
  if (!color || k < .01) return;
  radial(ctx, p, [color.slice(0, 7) + Math.round(k * 127).toString(16).padStart(2, "0"), color.slice(0, 7) + "00"], cx - tx * r * .45, cy + ty * r * .45, r * .7);
}

export function paintEffects(ctx,l,t,skin,time,bursts = [],light = REST_LIGHT) {
  paintBodyDecoration(ctx,l,()=> {
    paintFinish(ctx,l,{...t,texture:null,split:null},skin,time,light);
    for(const b of bursts){const f=(time-b.time)/500;if(f<0||f>1)continue;ctx.save();ctx.globalAlpha=1-f;ctx.strokeStyle=b.color;ctx.lineWidth=2.5;shadow(ctx,8,0,0,b.color);ctx.stroke(circle(...b.center,b.radius*(1+f)));ctx.restore();}
  });
}
