// At most one edit crosses the pipe before the helper acknowledges execution.
// Pending edits remain here, where changing/removing a controller can discard them.
export class TypingQueue {
  constructor({send,clock=Date.now,enabled=()=>true}) { Object.assign(this,{send,clock,enabled});this.pending=[];this.serial=0;this.inFlight=null;this.blocked=false; }
  submit(owner,data,work) {
    const bytes=Buffer.byteLength(JSON.stringify(data),'utf8');
    if(this.blocked || this.inFlight && this.clock()-this.inFlight.at>1000 || this.pending.length>=256 || this.pending.reduce((n,x)=>n+x.work,0)+work>12288 || this.pending.reduce((n,x)=>n+x.bytes,0)+bytes>65536)return false;
    this.pending.push({owner,data,work,bytes});this.flush();return true;
  }
  flush() {
    if(this.inFlight || this.blocked || !this.pending.length || !this.enabled())return;
    const next=this.pending.shift();this.inFlight={...next,id:++this.serial,at:this.clock()};
    this.blocked=this.send({...next.data,typingId:this.inFlight.id})===false;
  }
  acknowledge(id) { if(this.inFlight?.id!==id)return;this.inFlight=null;this.flush(); }
  drain() { this.blocked=false;this.flush(); }
  discard(owner) { this.pending=this.pending.filter(x=>x.owner!==owner); }
  reset() { this.pending=[];this.inFlight=null;this.blocked=false; }
}
