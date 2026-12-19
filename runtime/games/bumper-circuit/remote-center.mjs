// Shared with the centre helpers in RemoteMotion.swift / RemoteMotion.kt. Degrees; quaternion xyzw, world Z up.
const DEG = 180 / Math.PI;
const norm = a => Math.hypot(...a);
const vector = (a,n) => Array.isArray(a) && a.length===n && Array.from(a).every(Number.isFinite);
const rotate = ([x,y,z,w],[a,b,c]) => [
  (1-2*(y*y+z*z))*a+2*(x*y-w*z)*b+2*(x*z+w*y)*c,
  2*(x*y+w*z)*a+(1-2*(x*x+z*z))*b+2*(y*z-w*x)*c,
  2*(x*z-w*y)*a+2*(y*z+w*x)*b+(1-2*(x*x+y*y))*c];
/** Upright handle, screen toward you. Carry the last result as options for 12°/18° hysteresis. */
export function remoteCentre(pose, options = {}) {
  const raw=Array.isArray(pose)?pose:pose?.orientation;
  if(!vector(raw,4) || Math.abs(norm(raw)-1)>.01)return {centred:false,tiltOff:180,headingOff:180,still:false};
  const q=raw.map(v=>v/norm(raw)),top=rotate(q,[0,1,0]),back=rotate(q,[0,0,-1]);
  const tiltOff=Math.acos(Math.max(-1,Math.min(1,top[2])))*DEG;
  const headingOff=Math.atan2(back[0],back[1])*DEG;
  const limit=options.centred?18:12;
  const still=vector(pose?.gyro,3) && vector(pose?.accel,3) && norm(pose.gyro)<15/DEG && norm(pose.accel)<.065;
  return {centred:tiltOff<=limit+1e-7 && Math.abs(headingOff)<=limit+1e-7,tiltOff,headingOff,still};
}
export function createCentreState() {return {centred:false,readySince:null,settleHeading:0,lastT:null,used:false};}
/** Returns the heading-reference correction in degrees. Call once per sensor sample.
 * A gyro gate below 0.8°/s and a 0.5° stability gate reject deliberate slow turns.
 * One correction per ready return; an actual stroke/tilt arms the next return.
 */
export function easeRemoteCentre(state, pose, t, enabled) {
  const dt=state.lastT===null?0:(t-state.lastT)/1000;
  const result=remoteCentre(pose,state);state.centred=result.centred;state.lastT=t;
  if(result.tiltOff>=18 || (vector(pose?.gyro,3) && norm(pose.gyro)>=15/DEG))state.used=false;
  const ready=enabled && !state.used && dt>0 && dt<=.25 && result.centred && result.tiltOff<=10 && result.still && norm(pose.gyro)<.8/DEG;
  if(!ready){state.readySince=null;return 0;}
  if(state.readySince===null || Math.abs(result.headingOff-state.settleHeading)>.5){state.readySince=t;state.settleHeading=result.headingOff;return 0;}
  if(t-state.readySince<600)return 0;
  const correction=Math.max(-20*dt,Math.min(20*dt,result.headingOff));
  state.settleHeading-=correction;
  if(Math.abs(result.headingOff)<.05)state.used=true;
  return correction;
}
