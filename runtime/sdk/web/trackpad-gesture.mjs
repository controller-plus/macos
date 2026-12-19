import { surfaceSteps } from "./surface-transition.mjs";
// Cleanup remains deliverable while a ready controller waits for its next playable view.
export const isSurfaceRelease = payload => payload?.down === false || payload?.cancelled === true && payload?.fingers === 0;

// Keep this state machine and testing/trackpad-vectors.json in step with the native clients.
// Coordinates are logical screen points; time is monotonic milliseconds.
export class TrackpadGesture {
  constructor({ emit, press = () => {}, changed = () => {}, clock = () => performance.now(),
    later = (fn,ms) => setTimeout(fn,ms), frame = fn => requestAnimationFrame(fn),
    clearLater = id => clearTimeout(id), clearFrame = id => cancelAnimationFrame(id) }) {
    Object.assign(this,{emit,press,changed,clock,later,frame,clearLater,clearFrame});
    this.fingers = new Map(); this.dragging = false;
    this.dx = this.dy = this.sx = this.sy = 0;
    this.lastTap = null; this.node = null; this.hold = this.pendingFrame = null;
  }
  stopHold() { if(this.hold !== null)this.clearLater(this.hold);this.hold=null; }
  stopFrame() { if(this.pendingFrame !== null)this.clearFrame(this.pendingFrame);this.pendingFrame=null; }
  touch(cancelled = false) {
    if(this.node?.touchEvent)this.emit(this.node.touchEvent,{fingers:Math.min(5,this.fingers.size),...(cancelled?{cancelled:true}:{})});
  }
  button(down) { this.emit(this.node.clickEvent,{button:0,down}); }
  release() { if(this.dragging){this.dragging=false;this.button(false);} }
  drag() {
    if(!this.dragging){this.candidate=false;this.didDrag=true;this.dragging=true;this.press();this.button(true);}
  }
  begin(id,node,point) {
    if(this.fingers.has(id))return;
    this.flush(true);this.stopHold();
    const now=this.clock();
    if(!this.fingers.size){
      this.node=node;this.began=now;this.contactsUsed=0;this.moved=false;this.didDrag=false;
      this.candidate=this.lastTap!==null && now-this.lastTap<300;this.lastTap=null;
    }
    this.fingers.set(id,{at:[...point],start:[...point]});
    this.contactsUsed++;
    if(this.fingers.size>1){this.candidate=false;this.release();}
    // The old count was flushed above. Incompatible pending motion cannot cross the boundary.
    if(this.fingers.size===1){this.sx=this.sy=0;this.hold=this.later(()=>this.recognizeHold(),450);}
    else this.dx=this.dy=0;
    this.touch();this.changed();
  }
  recognizeHold() {
    this.stopHold();
    if(this.fingers.size===1 && this.contactsUsed===1 && !this.moved && this.clock()-this.began>=450){
      this.drag();this.flush(true);this.changed();
    }
  }
  move(id,point) {
    const f=this.fingers.get(id);if(!f)return;
    const x=(point[0]-f.at[0])*1.7,y=(point[1]-f.at[1])*1.7;f.at=[...point];
    if(Math.hypot(point[0]-f.start[0],point[1]-f.start[1])>=6){
      this.moved=true;this.stopHold();
      if(this.candidate && this.fingers.size===1 && this.contactsUsed===1)this.drag();
    }
    if(this.fingers.size>=2){this.sx+=x/this.fingers.size/3;this.sy+=y/this.fingers.size/3;}
    else{this.dx+=x;this.dy+=y;}
    if(this.pendingFrame===null)this.pendingFrame=this.frame(()=>this.flush());
    this.changed();
  }
  flush(force = false) {
    this.stopFrame();
    if(!this.node || this.candidate&&!force)return;
    // Fractions are accepted; large totals use bounded packets. Subtract before emitting so
    // reentrant input remains pending, rather than being erased by a post-send reset.
    const send=(event,xKey,yKey,limit)=>{
      while(this[xKey]||this[yKey]){
        const x=Math.max(-limit,Math.min(limit,this[xKey])),y=Math.max(-limit,Math.min(limit,this[yKey]));
        this[xKey]-=x;this[yKey]-=y;this.emit(event,{dx:x,dy:y});
      }
    };
    send(this.node.event,'dx','dy',200);send(this.node.scrollEvent,'sx','sy',50);
  }
  end(id,cancelled = false) {
    if(!this.fingers.has(id))return;
    if(cancelled){this.cancel();return;}
    this.flush(true);this.stopHold();this.fingers.delete(id);
    if(this.fingers.size===1)this.sx=this.sy=0;else this.dx=this.dy=0;
    this.touch();
    if(!this.fingers.size){
      const now=this.clock(),elapsed=now-this.began;
      if(this.dragging)this.release();
      else if(!this.didDrag && !this.moved && (this.contactsUsed===1&&elapsed<260 || this.contactsUsed===2&&elapsed<320)){
        const button=this.contactsUsed===2?2:0;this.press();
        this.emit(this.node.clickEvent,{button,down:true});this.emit(this.node.clickEvent,{button,down:false});
        if(button===0)this.lastTap=now;
      }
      this.node=null;this.candidate=false;
    }
    this.changed();
  }
  cancel() {
    this.stopHold();this.stopFrame();
    const active=this.fingers.size>0 || this.dragging, dragging=this.dragging, node=this.node;
    this.fingers.clear();this.dragging=false;this.node=null;this.lastTap=null;this.candidate=false;
    this.dx=this.dy=this.sx=this.sy=0;
    surfaceSteps([
      ()=>{if(active&&node?.touchEvent)this.emit(node.touchEvent,{fingers:0,cancelled:true});},
      ()=>{if(dragging&&node)this.emit(node.clickEvent,{button:0,down:false});},
      ()=>this.changed(),
    ]);
  }
}
