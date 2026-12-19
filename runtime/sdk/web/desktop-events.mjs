// Legacy computers cap key, text and deck actions at twenty per second.
export class DesktopEventQueue {
  constructor({emit, canSend = () => true, overflow = () => {}, now = () => performance.now(), schedule = (fn,ms) => setTimeout(fn,ms), cancel = id => clearTimeout(id)}) {
    Object.assign(this, {emit, canSend, overflow, now, schedule, cancel});this.interval=70;this.frames=[];this.next=0;this.timer=null;
  }
  reset() { if(this.timer!==null)this.cancel(this.timer);this.timer=null;this.frames=[];this.next=0; }
  configure(rate) { this.reset();this.interval=Number(rate)>20?0:70; }
  send(frame) {
    if(!this.canSend())return;
    const now=this.now();
    if(!this.frames.length&&now>=this.next){this.emit(frame);this.next=now+this.interval;return;}
    if(this.frames.length>=64){this.overflow();return;}
    this.frames.push(structuredClone(frame));this.arm();
  }
  arm() { if(this.timer!==null)return;this.timer=this.schedule(()=>{this.timer=null;this.flush();},Math.max(1,this.next-this.now())); }
  flush() {
    if(!this.canSend()){this.reset();return;}
    const now=this.now();if(this.frames.length&&now>=this.next){this.emit(this.frames.shift());this.next=now+this.interval;}
    if(this.frames.length)this.arm();
  }
}
