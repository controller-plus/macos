import { mixTheme } from "../sdk/web/look-mix.mjs";
import { paintBodyGlow, bodyGlowColor, seeThroughBody, BODY_GLOW } from "../sdk/web/body-glow.mjs";
import { padSilhouette } from "../sdk/web/gamepad-layout.mjs";
import { hardwareSilhouette, hardwareModules } from "../sdk/web/wheel-flight-paint.mjs";
import { remoteBodyPath, remoteBacking } from "../sdk/web/remote-layout.mjs";
import { NEUTRAL, BUTTONS } from "../sdk/src/controls.mjs";
import { padViewport, padScreenFit, FACE_IDS, dpadTargets } from "../sdk/web/gamepad-layout.mjs";
import { paintShell, paintShoulders, paintControls, paintLCD, paintCaptions, paintEffects, paintBodyDecoration, roundRect, fill, text } from "../sdk/web/gamepad-paint.mjs";
import { surfaceLayout, gamepadInstruments } from "../sdk/web/surface-layout.mjs";
import { paintHardwareStatic, paintHardwareDynamic, paintWheelRim } from "../sdk/web/wheel-flight-paint.mjs";
import { watchPixelFonts } from "../sdk/web/pixel-font.mjs";
import { previewTheme } from "./look-themes.mjs";
import { previewLabels, previewPadLayout, previewPadTargets } from "./look-options.mjs";

import { previewRemote, remoteFit } from "./look-remote-layout.mjs";
import { paintFinish, paintRemote, paintPixelBurst } from "./look-art.mjs";
import { PREVIEW_SOUNDS, previewSamples } from "./look-sounds.mjs";

// The glow of a large picture takes longer to paint than the controller. The last few are kept, so a page that
// is drawn again copies its own.
const glows = new Map(), GLOWS = 6;

// Shared controller geometry and paint functions, native palettes and sound formulas.
export function mountLookPreview(host, options = {}) {
  const { finish = "classic", layout = "classic", mode = "gamepad", triggers = "inner", effects = true,
    labels = "auto", colour = null, lcdColour = null, pixelFX = "off", view = {} } = options;
  const skin = options.look?.body || (finish === "classic_dual" ? "classic" : finish), theme = options.theme || (options.look ? mixTheme(options.look) : previewTheme(skin, colour, lcdColour));
  const names = previewLabels(labels, view, mode), input = NEUTRAL(), status = { name: options.name || "PREVIEW", route: options.route || "CONTROLLER+", connected: true, instruments: gamepadInstruments(null) };
  const canvases = ["art"].map(name => { const c = document.createElement("canvas"); c.className = "preview-" + name; c.setAttribute("aria-hidden", "true"); host.append(c); return c; });
  const [canvas] = canvases, ctx = canvas.getContext("2d");
  // The glow behind the body, as on the phone: its own layer under the picture, painted when the
  // picture's geometry changes and never per frame. It reaches past the picture's box so that it
  // fades out on the studio's background instead of stopping at an edge.
  const glow = document.createElement("canvas"); glow.className = "preview-glow"; glow.setAttribute("aria-hidden", "true");
  // No size until it is painted: a canvas's default 300 by 150 would overflow a small tile.
  glow.width = glow.height = 0;
  Object.assign(glow.style, { position: "absolute", zIndex: "-1", pointerEvents: "none", left: "0px", top: "0px", width: "0px", height: "0px" });
  if (options.glow !== false) { host.style.isolation = "isolate"; host.append(glow); }
  let glowKey = "";
  // How far past each side of the picture's box the glow may reach: as far as there is room, up to
  // the first ancestor that clips or scrolls (all of its scrollable content, not only the part in
  // view) or else the window, and never further. Like the phone's Remote, the glow never makes a
  // page or a panel any larger; where the window ends, the glow ends with it.
  function glowRoom(reach) {
    const box = host.getBoundingClientRect(), page = document.documentElement;
    let edge = { left: -scrollX, top: -scrollY, right: page.clientWidth - scrollX, bottom: Math.max(page.clientHeight, page.scrollHeight) - scrollY };
    for (let e = host.parentElement; e && e !== document.body && e !== page; e = e.parentElement) {
      const style = getComputedStyle(e);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const r = e.getBoundingClientRect(), x = r.left + e.clientLeft - e.scrollLeft, y = r.top + e.clientTop - e.scrollTop;
      edge = /auto|scroll/.test(style.overflowX + style.overflowY) ? { left: x, top: y, right: x + e.scrollWidth, bottom: y + e.scrollHeight } : r;
      break;
    }
    const side = v => Math.max(0, Math.min(reach, Math.floor(v)));
    return [side(box.left - edge.left), side(box.top - edge.top), side(edge.right - box.right), side(edge.bottom - box.bottom)];
  }
  function paintGlow(l, v, dpr) {
    if (options.glow === false) return;
    const remote = mode === "remote", hardware = ["wheel", "flight"].includes(mode);
    const unit = remote ? previewRemote(l.width, l.height, options).scale : 1;
    // A finish's own id names its glow; a custom body colour has the plain one.
    const body = { ...theme, bodyId: theme.bodyId || (colour ? null : skin) }, cut = seeThroughBody(theme);
    // A close-up is a window onto the controller: its glow ends at the window, like the picture.
    const [left, top, right, bottom] = options.framing ? [0, 0, 0, 0] : glowRoom(Math.ceil(BODY_GLOW.extent * v.scale * unit));
    const w = host.clientWidth + left + right, h = host.clientHeight + top + bottom;
    const key = [w, h, left, top, dpr, v.scale, v.x, v.y, unit, bodyGlowColor(body), cut].join("/");
    if (key === glowKey) return;
    glowKey = key;
    Object.assign(glow.style, { left: -left + "px", top: -top + "px", width: w + "px", height: h + "px" });
    glow.width = Math.round(w * dpr); glow.height = Math.round(h * dpr);
    const g = glow.getContext("2d"), known = w * h > 60000 && mode + key + JSON.stringify(l), painted = known && glows.get(known);
    if (painted) { glows.delete(known); glows.set(known, painted); g.drawImage(painted, 0, 0); return; }
    g.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * (v.x + left), dpr * (v.y + top));
    const silhouette = remote ? [remoteBodyPath(l.width, l.height)] : hardware ? hardwareSilhouette(l) : padSilhouette(l);
    // See-through plastic keeps the studio's background behind it: the glow stops at its edge.
    paintBodyGlow(g, silhouette, body, { cut: cut ? (hardware ? hardwareModules(l) : silhouette) : null, unit });
    if (!known) return;
    const copy = document.createElement("canvas"); copy.width = glow.width; copy.height = glow.height; copy.getContext("2d").drawImage(glow, 0, 0);
    glows.set(known, copy); if (glows.size > GLOWS) glows.delete(glows.keys().next().value);
  }
  const media = matchMedia("(prefers-reduced-motion: reduce)"), events = new AbortController();
  let geometry, frame = 0, dead = false, burst = null, pressed = false, buttons = [];
  const visible = () => !document.hidden && !host.closest("[hidden], dialog:not([open])");
  const animateFinish = () => effects && theme.fx !== "none" && !media.matches;
  const movingFinish = () => animateFinish();
  const transform = (context, v, dpr) => context.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * v.x, dpr * v.y);
  function bodyEffects(context,l,time) {
    if (effects && theme.fx !== "none" && !media.matches) paintEffects(context,l,theme,skin,options.time ?? time);
    if (burst) paintBodyDecoration(context,l,()=>paintPixelBurst(context,burst.center,burst.color,pixelFX,(time-burst.time)/1000));
  }
  // The base and all its decoration are drawn before any hardware or printed lettering.
  function paintFrame(time) {
    const {l,v,dpr}=geometry;
    if(ctx.reset)ctx.reset();else canvas.width=canvas.width;ctx.clearRect(0,0,canvas.width,canvas.height);transform(ctx,v,dpr);
    if (["wheel","flight"].includes(mode)) {
      const decorate=(c,p)=>{
        c.save();
        // Keep the backing under translucent recesses and the printed legends unchanged.
        const avoid=p=>{const q=new Path2D();q.rect(-4000,-4000,12000,12000);q.addPath(p);c.clip(q,"evenodd");};
        const rect=(r,pad=0)=>avoid(roundRect(r.x-pad,r.y-pad,(r.w??r.width)+pad*2,(r.h??r.height)+pad*2,4));
        rect(l.bezel,2);for(const name of ["select","start","menu","center"]){const r=l[name];rect({x:r.center[0]-48,y:r.center[1]-25,w:96,h:65});}
        for(const [,x,y]of l.keys)rect({x:x-50,y:y-50,w:100,h:100});
        const round=(x,y,r)=>rect({x:x-r,y:y-r,w:r*2,h:r*2});for(const r of l.ends)rect(r,4);round(...l.cross.center,l.cross.r);
        if(mode==="wheel") { for(const r of [l.gas,l.brake])rect(r,16);for(const r of l.pedalLabels)rect({x:r.x-65,y:r.y-18,w:130,h:36}); }
        else {rect(l.well,16);rect({x:l.fire.x-l.fire.r-20,y:l.fire.y-l.fire.r-20,w:l.fire.r*2+40,h:l.fire.r*2+40});rect({x:l.throttleLabel.x-95,y:l.throttleLabel.y-18,w:190,h:36});}
        const body={width:l.W || l.width || 1000, height:l.H || l.height || 460, outline:p};
        paintFinish(c,body,theme,skin);bodyEffects(c,body,time);c.restore();
      };
      paintHardwareStatic(ctx,l,theme,decorate);
      const s={steer:input.axes[0]||0,gas:input.buttons[7]||0,brake:input.buttons[6]||0,roll:input.axes[0]||0,pitch:input.axes[1]||0,throttle:0,fire:pressed||input.buttons[0]>.5,keys:new Set(BUTTONS.filter((id,i)=>input.buttons[i]>.5)),start:input.buttons[9]>.5,select:input.buttons[8]>.5,menu:!!input.menu,center:!!input.center};
      if(pressed)s.keys.add('face.south');
      paintHardwareDynamic(ctx,l,theme,s,status,0,()=>paintWheelRim(ctx,l),names);
    } else if(mode === "remote") {
      paintRemote(ctx,l.width,l.height,theme,{...options,input,labels:names,pressed:pressed||input.buttons[0]>.5,decorate:(c,p,r)=>{
        // As on the phone: the screens, the small keys, the thumb pad and the printed name keep a still backing.
        c.save();const avoid=box=>{const q=new Path2D();q.rect(0,0,l.width,l.height);q.addPath(roundRect(box.x,box.y,box.width,box.height,box.radius));c.clip(q,"evenodd");};
        for(const box of remoteBacking(r,l.width,l.height,r.hand))avoid(box);
        const body={...l,outline:p};paintFinish(c,body,theme,skin);bodyEffects(c,body,time);c.restore();
      }});
    } else {
      paintShoulders(ctx,l,theme,input.buttons);
      paintShell(ctx,l,theme,theme.mixed?skin:theme.fx === "crystal"?"crystal":skin,c=>{paintFinish(c,l,theme,skin);bodyEffects(c,l,time);});
      paintControls(ctx,l,theme,input,names,!!input.menu);paintLCD(ctx,l,theme,status);paintCaptions(ctx,l,theme,view.captions||{});
      if(options.automatic){
        const [lx,ly,lw,lh]=l.lcd,w=lw*1.8,h=lh*1.65,x=lx-(w-lw)/2,y=ly-(h-lh)/2;
        fill(ctx,roundRect(x+8,y+8,w-16,h-16,6),theme.lcd);
        text(ctx,'AUTO',x+w/2,y+h*.38,h*.36,theme.ink,{maxWidth:w-22});
        text(ctx,'⇄',x+w/2,y+h*.76,h*.48,theme.ink);
      }
    }
  }
  function animate(time) {
    frame=0;if(dead||!geometry||!visible())return;
    if(media.matches || burst && time-burst.time>1000)burst=null;
    paintFrame(time);
    if(options.time == null && (movingFinish()||burst))frame=requestAnimationFrame(animate);
  }
  let drawn = "";
  const size = () => host.clientWidth + "x" + host.clientHeight;
  function draw() {
    if (dead) return;
    if (!fontsReady()) return;
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    drawn = size();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    // A thumbnail is a scaled phone drawing. Keep the phone's text and light sizes in that
    // drawing; minimum CSS font sizes in the hardware renderer must not enlarge a tiny LCD.
    const reference = Math.max(1, 720 / w), rw = w * reference, rh = h * reference;
    for (const c of canvases) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    let l, v, targets = [];
    if (["wheel", "flight"].includes(mode)) {
      l = surfaceLayout(rw, rh, {}, mode); v = { scale: l.scale / reference, x: 0, y: 0 };

      const s = { steer: 0, gas: 0, brake: 0, roll: 0, pitch: 0, throttle: 0, fire: pressed, keys: new Set(pressed ? ["face.south"] : []), start: false, select: false };

      targets = l.keys.map(([id, x, y]) => ({ id, label: names[id], center: [x, y] }));
      if (mode === "flight") targets.unshift({ id: "face.south", label: names["face.south"], center: [l.fire.x, l.fire.y] });
    } else if (mode === "remote") {
      ({ l, v } = remoteFit(w, h));
      transform(ctx, v, dpr); targets = paintRemote(ctx, l.width, l.height, theme, { ...options, labels: names, pressed });
    } else {
      // As the phone draws it: a squarer (tablet-shaped) box keeps a real pad's proportions, centred.
      l = previewPadLayout({ finish, layout, mode, view, triggers, parts: options.parts }, padScreenFit(rw, rh)); v = padViewport(rw, rh, l);
      v = { scale: v.scale / reference, x: v.x / reference, y: v.y / reference };
      transform(ctx, v, dpr); if (options.interactive !== false) input.buttons[0] = pressed ? 1 : 0;

      // A layout whose left thumb has a stick has no D-pad: its four directions are not controls here,
      // so the picture must not offer them (their tags read as the stick's own directions).
      targets = [...previewPadTargets(l), ...(l.parts || l.hasDpad ? dpadTargets(l) : [])].map(t => ({ ...t, label: names[t.id] || t.id }));
    }
    if(options.framing){
      const deck=mode==='remote'?previewRemote(l.width,l.height,options).deck:null;
      const box=options.framing==='triggers'?{x:l.bounds.left,y:Math.min(...l.grips.map(g=>g.peak[1]))-80,w:(l.bounds.right-l.bounds.left)*.42,h:l.lcd[1]+l.lcd[3]/2-Math.min(...l.grips.map(g=>g.peak[1]))+80}
        // A part tile: one side of the pad, the same box for every part so their sizes compare; the
        // shoulder tiles show the left half of the top edge.
        :options.framing==='part-shoulders'?{x:l.bounds.left-4,y:-6,w:l.width/2-l.bounds.left+4,h:l.lcd[1]+l.lcd[3]*.45}
        :options.framing==='part-left'?{x:l.bounds.left-4,y:44,w:l.width*.4-l.bounds.left+4,h:l.bounds.bottom-40}
        :options.framing==='part-right'?{x:l.width*.6,y:44,w:l.width*.4-l.bounds.left+4,h:l.bounds.bottom-40}
        // Two parts on a side reach further in: a wider box, the same for every second-part tile.
        :options.framing==='part-left-2'?{x:l.bounds.left-4,y:44,w:l.width*.48-l.bounds.left+4,h:l.bounds.bottom-40}
        :options.framing==='part-right-2'?{x:l.width*.52,y:44,w:l.width*.48-l.bounds.left+4,h:l.bounds.bottom-40}
        :{x:deck.x-10,y:deck.y-10,w:deck.width+20,h:deck.height+20};
      const scale=Math.min(w/box.w,h/box.h);v={scale,x:(w-box.w*scale)/2-box.x*scale,y:(h-box.h*scale)/2-box.y*scale};
    }
    paintGlow(l, v, dpr);
    geometry = { l, v, dpr, targets };
    options.onLayout?.(geometry, {width:w,height:h});
    buttons.forEach(b => b.remove()); buttons = [];
    for (const target of options.interactive === false || host.closest("button") ? [] : targets) {
      const b = document.createElement("button"); b.type = "button"; b.className = "preview-control"; b.dataset.control = target.id; b.setAttribute("aria-label", target.label); b.tabIndex = -1; host.append(b); buttons.push(b);
    }
    animate(performance.now());
  }
  const refresh = () => { if (dead) return; cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
  function press() {
    if (dead || !geometry) return;
    const target = geometry.targets.find(t => t.id === "face.south") || geometry.targets[0];
    if (target && pixelFX !== "off" && !media.matches) burst = { center: target.center, color: theme.buttons[Math.max(0, FACE_IDS.indexOf(target.id))], time: performance.now() };
    pressed = true; refresh();
  }
  const release = () => { if (pressed) { pressed = false; refresh(); } };
  host.addEventListener("pointerdown", press, { signal: events.signal });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) host.addEventListener(type, release, { signal: events.signal });
  host.addEventListener("preview-press", press, { signal: events.signal });
  host.addEventListener("preview-release", release, { signal: events.signal });
  host.classList.toggle("has-pixel-fx", pixelFX !== "off");
  media.addEventListener("change", refresh, { signal: events.signal });
  document.addEventListener("visibilitychange", refresh, { signal: events.signal });
  const fontsReady = watchPixelFonts(refresh, events.signal);
  // Tags sit on the picture (onLayout): they move in the frame its size changes, never one later.
  const fit = () => { if (dead || drawn === size()) return; cancelAnimationFrame(frame); draw(); };
  const observer = new ResizeObserver(options.onLayout ? fit : refresh); observer.observe(host); draw(); refresh();
  const stop = () => { dead = true; cancelAnimationFrame(frame); events.abort(); observer.disconnect(); host.classList.remove("has-pixel-fx"); buttons.forEach(b => b.remove()); };
  stop.fit = fit;
  stop.monitor = frame => { Object.assign(input, {menu:false,center:false}, frame.raw || frame); refresh(); };
  return stop;
}
let audio;
export async function previewSound(style) {
  if (!PREVIEW_SOUNDS.includes(style)) return false;
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio) return false;
  audio ??= new Audio(); await audio.resume();
  const samples = previewSamples(style, "button", audio.sampleRate), buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = audio.createBufferSource(), gain = audio.createGain(); gain.gain.value = .2;
  source.buffer = buffer; source.connect(gain); gain.connect(audio.destination); source.onended = () => { source.disconnect(); gain.disconnect(); }; source.start(); return true;
}
