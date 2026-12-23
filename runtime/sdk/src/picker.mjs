import { NEUTRAL, fromGamepad } from "./controls.mjs";

// Side numbers belong to the game. A player's transport ID never changes when the sides swap.
export class SidePicker {
  constructor({ keyboard = true, change = () => {} } = {}) {
    this.devices = new Map();
    this.sides = [null, null];
    this.fixed = [false, false];
    this.dropped = [null, null]; // who last left each side
    this.change = change;
    this.playing = false;
    if (keyboard) {
      for (const [id, name] of [["keys:wasd", "W A S D"], ["keys:arrows", "Arrow keys"]]) {
        this.devices.set(id, { id, name, source: "keyboard", input: NEUTRAL() });
      }
      this.sides = ["keys:wasd", "keys:arrows"];
    }
  }
  get ready() { return this.sides.every(id => this.devices.has(id)) && this.sides[0] !== this.sides[1]; }
  get(side) { return this.devices.get(this.sides[side]) ?? null; }
  input(side) { return this.get(side)?.input ?? NEUTRAL(); }
  isOpen(side) {
    const player = this.get(side);
    return !player || (player.source === "keyboard" && !this.fixed[side]);
  }
  join({id, name, source = "phone"}) {
    if (!id || !["phone","gamepad"].includes(source) || id === "keys:wasd" || id === "keys:arrows") return;
    const previous = this.devices.get(id);
    if (previous) { previous.name = name; return; }
    this.devices.set(id, { id, name, source, input: NEUTRAL() });
    // A phone or pad that lost its connection gets its own side back while nobody else has it.
    const side = this.dropped.indexOf(id);
    if (side !== -1) {
      this.dropped[side] = null;
      if (this.isOpen(side)) { this.sides[side] = id; this.fixed[side] = false; }
    }
    this.fill();
    this.change(this);
  }
  fill() {
    for (let side = 0; side < 2; ++side) {
      const player = this.get(side);
      if (player && (player.source !== "keyboard" || this.fixed[side])) continue;
      const available = [...this.devices.values()].filter(d => !this.sides.includes(d.id));
      const best = available.find(d => d.source !== "keyboard") || (!player && available[0]);
      if (best) { this.sides[side] = best.id; this.fixed[side] = false; }
    }
  }
  leave(id) {
    if (!this.devices.delete(id)) return;
    const side = this.sides.indexOf(id);
    if (side !== -1) { this.sides[side] = null; this.fixed[side] = false; this.dropped[side] = id; this.playing = false; }
    if (!this.playing) this.fill();
    this.change(this);
  }
  optionsFor(side) {
    if(side!==0 && side!==1)return [];
    return [...this.devices.values()].filter(d=>d.id!==this.sides[1-side] || this.isOpen(1-side));
  }
  choose(side, id) {
    if (this.playing || (side !== 0 && side !== 1) || !this.devices.has(id)) return false;
    if(this.sides[1-side]===id){
      if(!this.isOpen(1-side))return false;
      // Only a keyboard fallback may move. Never send a displaced pad to the other side.
      this.sides[1-side]=[...this.devices.values()].find(d=>d.source==="keyboard"&&d.id!==id)?.id??null;
      this.fixed[1-side]=false;
    }
    this.sides[side] = id; this.fixed[side] = true; this.change(this); return true;
  }
  swap() {
    if (this.playing) return;
    this.sides.reverse(); this.fixed.reverse(); this.change(this);
  }
  cycle(side, step = 1) {
    const list = this.optionsFor(side).map(d=>d.id), n = list.length;
    if (n) this.choose(side, list[(list.indexOf(this.sides[side])+n+(step < 0 ? -1 : 1))%n]);
  }
  update(id, input) {
    const player = this.devices.get(id);
    if (!player) return;
    const was = player.input; player.input = input;
    if (player.source === "keyboard") {
      const seat = this.sides.indexOf(id);
      if (seat !== -1 && !this.fixed[seat] && input.axes.some(v=>v!==0)) {
        this.fixed[seat] = true;
        this.change(this);
      }
      return;
    }
    if (this.playing) return;
    if (input.buttons[2]>.5 && was.buttons[2]<=.5 && this.sides.includes(id)) {
      this.swap();
      return;
    }
    if ((input.buttons[0] > .5 && was.buttons[0] <= .5) || (input.buttons[9] > .5 && was.buttons[9] <= .5)) {
      if (this.sides.includes(id)) this.start();
      else if(this.isOpen(0)||this.isOpen(1)) this.choose(this.isOpen(0)?0:1,id);
    }
  }
  start() {
    if (!this.ready || this.playing) return false;
    this.playing = true; this.change(this); return true;
  }
  reopen() { this.playing = false; this.fill(); this.change(this); }
}

const style = `
:host{display:block;color:#fcf8df;font:600 15px/1.3 system-ui,sans-serif;container-type:inline-size;--navy:#101e34}
*{box-sizing:border-box}button{color:inherit;font:inherit;border:0;cursor:pointer}
main{padding:clamp(16px,3cqw,35px);background:#101e34;border-radius:24px}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:12px}
h2{font-size:clamp(25px,4.7cqw,53px);line-height:1.03;letter-spacing:-.045em;margin:0}
small{font-size:clamp(11px,1.65cqw,18px);letter-spacing:.045em;text-transform:uppercase;font-weight:800}
header.brand small{color:#d5fb63}article header small{color:var(--navy)}
section{display:grid;grid-template-columns:1fr 1fr;gap:clamp(22px,4cqw,44px);position:relative;margin:24px 0 18px}
article{min-width:0;background:#5ce5d3;color:var(--navy);border-radius:21px;padding:14px;text-align:center}
article+article{background:#ff8560}
article header strong{color:var(--paper);background:var(--navy);border-radius:24px;padding:5px 15px}
article button{width:100%;display:block;background:transparent;padding:8px 0 0}
svg{height:clamp(40px,8cqw,73px);max-width:85%}
b{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:clamp(16px,3.2cqw,36px);letter-spacing:-.04em;margin:5px auto 14px}
article footer{background:var(--navy);color:var(--paper);padding:8px 14px;border-radius:11px}
button:focus-visible{outline:4px solid #fff;outline-offset:3px}
button:hover{filter:brightness(1.12)}button:active{transform:translateY(2px)}
.choices{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px;border:3px solid var(--seat);border-radius:14px;margin-bottom:16px}
.choices button{padding:10px;border-radius:10px;color:var(--navy);background:#fcf8df;max-width:100%;overflow-wrap:anywhere}
.choices button[aria-pressed=true]{background:var(--seat)}
article[aria-expanded=true]{outline:3px solid var(--paper);outline-offset:4px}
article[data-lit] svg{filter:drop-shadow(0 0 8px white)}
.swap{position:absolute;left:50%;top:50%;width:clamp(46px,8cqw,75px);aspect-ratio:1;translate:-50% -50%;background:#fcf8df;border:4px solid var(--navy);border-radius:50%;font-size:clamp(24px,4cqw,44px);color:var(--navy);line-height:1}
p{margin:14px 0 20px;text-align:center;font-size:clamp(13px,2cqw,19px)}
.play{display:block;width:100%;padding:14px;background:#d5fb63;color:var(--navy);border-radius:16px;box-shadow:0 5px #536d35;font-size:clamp(18px,3cqw,28px);font-weight:850}
.play:disabled{background:#96a4b8;box-shadow:none;cursor:default}
aside{display:flex;align-items:center;gap:16px;margin-top:24px;background:#fdf7dc;color:var(--navy);padding:13px;border-radius:16px}
aside img{width:clamp(128px,20cqw,200px);aspect-ratio:1;background:white;border-radius:7px;padding:7px}
aside strong{font-size:clamp(18px,3cqw,30px);letter-spacing:-.04em}
aside code{display:block;font-size:1.3em;letter-spacing:.07em}
[hidden]{display:none!important}
@container(max-width:510px){section{gap:20px}article{padding:9px;border-radius:14px}article header{flex-direction:column;gap:6px}article footer{padding:8px 4px;gap:2px}b{font-size:15px}header.brand small{display:none}aside{gap:10px;font-size:12px}aside img{width:115px}}
`;
const icons = {
  keyboard:'<rect x="4" y="10" width="92" height="52" rx="9"/><path stroke="var(--paper)" stroke-width="6" stroke-dasharray="7 4" d="M14 23h74M14 33h74M14 43h74"/><path stroke="var(--paper)" stroke-width="5" d="M33 52h34"/>',
  phone:'<rect x="4" y="9" width="92" height="54" rx="10"/><rect x="9" y="14" width="82" height="44" rx="6" fill="var(--paper)"/><path d="M17 33h24v6H17zM26 24h6v24h-6z"/><circle cx="66" cy="38" r="5"/><circle cx="78" cy="30" r="5"/>',
  gamepad:'<path d="M28 10h44q14 0 18 16l6 26c2 12-12 17-19 7l-9-12H32l-9 12C16 69 2 64 4 52l6-26q4-16 18-16"/><path fill="var(--paper)" d="M17 27h22v6H17zM25 19h6v22h-6z"/><g fill="var(--paper)"><circle cx="66" cy="33" r="4"/><circle cx="76" cy="25" r="4"/></g>'
};

/** Render the optional two-side picker. Pass a RelayRoom or use just pads and a split keyboard. */
export function mountPicker(element, { room, keyboard=true, onPlay=()=>{}, onPause=()=>{} }={}) {
  const doc=element.ownerDocument, win=doc.defaultView;
  const root=doc.createElement("div"), panel=root.attachShadow({mode:"open"});
  // Only static markup goes in the template. A player name is always plain text.
  panel.innerHTML=`<style>${style}</style><main>
  <header class="brand"><h2>Choose sides</h2><small>2 players</small></header>
  <section>${["Left","Right"].map((side,i)=>`<article style="--paper:${i?'#ff8560':'#5ce5d3'}"><header><strong>P${i+1}</strong><small>${side}</small></header>
  <button type="button"><svg viewBox="0 0 100 70" fill="currentColor" aria-hidden="true"></svg><b dir="auto"></b><footer><span></span><small></small><span>▾</span></footer></button></article>`).join("")}
  <button type="button" class="swap" aria-label="Swap sides" title="Swap sides">⇄</button></section>
  <div class="choices" role="group" hidden></div>
  <p aria-live="polite"></p><button type="button" class="play">Play</button>
  <aside hidden><img alt="Scan to join"><div><strong>Join by phone</strong><div>Scan the QR code or use Enter Code.</div><code></code></div></aside></main>`;
  element.append(root);
  const $=selector=>panel.querySelector(selector), cards=[...panel.querySelectorAll("article")], cleanups=[];
  const picker=new SidePicker({keyboard,change:draw});
  let wasPlaying=false, stopped=false, raf, lastQR, lastCode, editing=null;
  const choices=$(".choices");
  function edit(side) {
    editing=side;
    choices.replaceChildren();
    choices.hidden=side===null;
    cards.forEach((c,i)=>c.setAttribute("aria-expanded",String(i===side)));
    if(side===null)return;
    choices.style.setProperty("--seat",side?"#ff8560":"#5ce5d3");
    const label=doc.createElement("strong");label.textContent=side?"Right controller":"Left controller";
    choices.setAttribute("aria-label",label.textContent);choices.append(label);
    for(const d of picker.optionsFor(side)) {
      const b=doc.createElement("button");b.type="button";
      b.textContent=d.source==="gamepad"?d.name+" · "+d.id:d.name;
      b.setAttribute("aria-pressed",String(picker.sides[side]===d.id));
      b.onclick=()=>{if(picker.choose(side,d.id))edit(null);};
      choices.append(b);
    }
    const cancel=doc.createElement("button");cancel.type="button";cancel.textContent="Back";cancel.onclick=()=>edit(null);
    choices.append(cancel);
  }
  function draw() {
    const playing=picker.playing;
    if(editing!==null)edit(playing?null:editing);
    $("section").hidden=playing;
    $("h2").textContent=playing?"Playing":"Choose sides";
    $(".play").textContent=playing?"Change controllers":"Play";
    $(".play").disabled=!picker.ready;
    $("p").textContent=playing? [0,1].map(i=>picker.get(i).name).join("   /   ") :
      "Choose a card to see available controllers. Use ⇄ to swap sides.";
    cards.forEach((card,i)=>{
      const d=picker.get(i), kind=d?.source;
      const open = picker.isOpen(i);
      card.querySelector("header small").textContent = (i?"Right":"Left") + (open?" / Open":"");
      card.querySelector("b").textContent=open?"Join here":d.name;
      card.querySelector("footer small").textContent=open && kind==="keyboard" ? (d.id==="keys:wasd"?"Use WASD":"Use arrows") : kind==="gamepad" && /^pad[0-9]+$/.test(d.id) ? "Pad "+d.id.slice(3) : kind || "Join";
      card.querySelector("button").setAttribute("aria-label",`Change ${i?"right":"left"} control, ${d?.name || "unassigned"}`);
      card.querySelector("svg").innerHTML=icons[kind] || icons.gamepad;
    });
    refreshInvite();
    if (playing!==wasPlaying) { wasPlaying=playing; (playing?onPlay:onPause)(picker); }
  }
  function refreshInvite() {
    $("aside").hidden=(picker.playing && !picker.isOpen(0) && !picker.isOpen(1)) || !room?.qrSVG || !!room?.closed;
    if ($("aside").hidden) return;
    if (lastQR!==room.qrSVG) {
      lastQR=room.qrSVG;
      $("img").src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(lastQR);
    }
    if (lastCode === (room.joinCode || "")) return;
    lastCode = room.joinCode || "";
    $("aside div div").textContent=room.joinCode?"Scan the QR code or use Enter Code.":"Scan the QR code.";
    $("code").textContent=room.joinCode || "";
  }
  function listen(target,event,fn) {
    target.addEventListener(event,fn); cleanups.push(()=>target.removeEventListener(event,fn));
  }
  cards.forEach((card,i)=>listen(card.querySelector("button"),"click",e=>{
    edit(editing===i?null:i);
  }));
  listen($(".swap"),"click",()=>{edit(null);picker.swap();});
  listen($(".play"),"click",()=>picker.playing?picker.reopen():picker.start());
  const keys=new Set();
  function key(e) {
    if(e.ctrlKey||e.metaKey||e.altKey||e.target?.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if(e.code==="Escape" && editing!==null && e.type==="keydown")return edit(null);
    if(e.code==="Escape" && picker.playing && e.type==="keydown") return picker.reopen();
    if(!keyboard || (editing!==null && e.type==="keydown"))return;
    const down=e.type==="keydown";
    const index=[["KeyA","KeyD","KeyW","KeyS"],["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"]].findIndex(a=>a.includes(e.code));
    if(index<0)return;
    e.preventDefault();
    if(down) keys.add(e.code); else keys.delete(e.code);
    const id=index?"keys:arrows":"keys:wasd", input=NEUTRAL();
    const [l,r,u,d]=index?["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"]:["KeyA","KeyD","KeyW","KeyS"];
    input.axes[0]=Number(keys.has(r))-Number(keys.has(l));input.axes[1]=Number(keys.has(d))-Number(keys.has(u));
    if(!picker.playing && editing===null && down && !e.repeat && !picker.sides.includes(id) && (picker.isOpen(0)||picker.isOpen(1)))
      picker.choose(!picker.isOpen(index)&&picker.isOpen(1-index)?1-index:index,id);
    picker.update(id,input);
  }
  listen(win,"keydown",key); if (keyboard) listen(win,"keyup",key);
  listen(win,"blur",()=>{keys.clear();for(const d of picker.devices.values())d.input=NEUTRAL();if(picker.playing)picker.reopen();});
  function sync() {
    for (const d of [...picker.devices.values()]) if(d.source!=="keyboard"&&!room.players.get(d.id)?.connected)picker.leave(d.id);
    for (const p of room.players.values()) if(p.connected)picker.join(p);
    draw();
  }
  if (room) {
    for (const ev of ["join","leave","removed","disconnect","player-connection"]) cleanups.push(room.on(ev,sync));
    cleanups.push(room.on("input",({playerId,input})=>picker.update(playerId,input)));
    sync();
  }
  function loop(){
    if(stopped)return;
    if(!room) {
      const seen=new Set();
      let pads=[];
      try { pads=win.navigator.getGamepads?.() || []; } catch { /* Gamepads unavailable in this page. */ }
      for(const pad of pads)if(pad?.connected){
        const id="pad"+(pad.index+1); seen.add(id);
        if(!picker.devices.has(id))picker.join({id,source:"gamepad",name:pad.id.split("(")[0].trim().slice(0,24)||"Gamepad"});
        picker.update(id,fromGamepad(pad));
      }
      for(const d of picker.devices.values())if(d.source==="gamepad"&&!seen.has(d.id))picker.leave(d.id);
    }
    cards.forEach((card,i)=>{const input=picker.get(i)?.input;card.toggleAttribute("data-lit",!!input && (input.buttons.some(v=>v>.45)||input.axes.some(v=>Math.abs(v)>.35)));});
    if(room && !picker.playing) refreshInvite();
    raf=win.requestAnimationFrame(loop);
  }
  draw(); loop();
  return Object.assign(picker,{destroy(){stopped=true;win.cancelAnimationFrame(raf);for(const off of cleanups)off?.(); root.remove();}});
}
