import {NEUTRAL, movement} from '../../sdk/src/controls.mjs';
export {movement};
import {remoteCentre} from './remote-center.mjs';
export const PALETTE = ['#ef6b42','#54c2d1','#f2c94c','#b896ed','#68c88c','#ef8db6','#8dabef','#e2a260'];
export const inputFor = (inputs,id) => inputs[id] || NEUTRAL();
/** Optional view metadata; older controllers ignore it. */
export function withGameFeedback(view, definition) {
  const feedback = ['rumble','sound'].filter(channel=>definition?.features?.includes(channel));
  return feedback.length ? {...view,feedback} : view;
}
export const press = (input,index=0) => (input.buttons?.[index] || 0) > .5;
export const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
export const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
export const angleDiff = (a,b) => Math.atan2(Math.sin(a-b),Math.cos(a-b));
// xorshift32. The state lives in a plain object so a running game survives a JSON round trip
// (the hosted service hands live rooms to the next process during a deploy).
export function random(seed, box = {s: Number(seed) >>> 0 || 0x9e3779b9}) {
  const next = () => {let s = box.s;s ^= s<<13;s ^= s>>>17;s ^= s<<5;box.s = s>>>0;return box.s/4294967296;};
  next.box = box;
  return next;
}
export function shuffle(values,rng) {const a=[...values];for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
export function playersWithColor(players) {return players.map((p,i)=>({id:p.id,name:p.name,color:p.color||PALETTE[i%PALETTE.length],bot:!!p.bot,score:0,...(p.source ? {source:p.source} : {}),...(p.controllerMode ? {controllerMode:p.controllerMode} : {})}));}
export function base(id,players,seed) {const rng=random(seed);return {public:{id,phase:'countdown',time:0,countdown:3,players:playersWithColor(players),result:null},secret:{},rngBox:rng.box,rng,revision:0};}
// Rebuilds the functions a JSON-restored game state needs.
export function revive(state) {state.rng = random(0, state.rngBox);return state;}
export function countdown(game,dt) {const s=game.public;if(s.phase!=='countdown')return false;s.countdown=Math.max(0,s.countdown-dt);if(!s.countdown)s.phase='play';return true;}
export function end(game,result) {game.public.phase='end';game.public.result=result;game.revision++;}
export const gamepadView=(game,id,hint)=>({kind:'gamepad',labels:'classic',completeControls:game.public.id==='orbit-crew',title:game.public.id,playerId:id,hint,phase:game.public.phase,result:game.public.result});

// Press edges belong to the saved game, so a held key does not become another press on resume.
export function buttonEdges(game, id, input) {
  const held = game.secret.held ||= {};
  const previous = held[id] || 0;
  const mask = (input.buttons || []).reduce((bits, value, i) => value > .5 ? bits | (1 << i) : bits, 0);
  held[id] = mask;
  return index => !!((mask & ~previous) & (1 << index));
}

// Effects are private, bounded and serializable. A host drains them after each simulation step.
export function phoneCue(game, playerId, cue, rumble = null) {
  const queue = game.secret.feedback ||= [];
  const sequence = game.secret.feedbackSequence = (game.secret.feedbackSequence || 0) + 1;
  queue.push({playerId, cue, rumble, id: `${game.public.id}-${sequence}`});
  if (queue.length > 64) queue.shift();
}

export function deliverPhoneCues(game, host, connected = null) {
  const queue = game.secret.feedback?.splice(0) || [];
  for (const effect of queue) {
    if (connected && !connected.has(effect.playerId)) continue;
    if (effect.cue) {
      const send = host.playFeedback || host.feedback;
      send?.call(host, effect.playerId, effect.cue, {id: `${effect.id}-cue`, volume: .65});
    }
    if (effect.rumble) host.rumble?.(effect.playerId, {...effect.rumble, id: `${effect.id}-rumble`});
  }
}

/** Bind a demo to ControllerHost or RelayRoom using their public events and output methods.
 * Call the game's connect(host, state) after choosing the players; close it before a rematch.
 * With autoStart:false, call tick(dt) from an existing loop. No private sockets are accessed.
 */
export function connectGame(host, game, module, {autoStart = true, intervalMs = 1000 / 60, modes = {}} = {}) {
  const inputs = {}, connected = new Set(), views = new Map(), listeners = [];
  const sendView = host.setView || host.view;
  const publish = host.publish || host.state;
  const stop = id => {
    if (host.stopFeedback) host.stopFeedback(id);
    else host.session?.stopFeedback(id);
  };
  let timer = null, closed = false, ended = game.public.phase === 'end', last = performance.now(), elapsed = .1;
  function sync(force = false) {
    for (const p of game.public.players) {
      if (p.bot || !connected.has(p.id)) continue;
      const seat = host.players.get(p.id);
      const view = withGameFeedback(module.view(game, p.id, {mode: modes[p.id] || p.controllerMode || (seat?.source === 'keyboard' ? 'keyboard' : undefined), source: seat?.source || p.source, motion: seat?.motion}), module.definition), {instruments, ...settings} = view;
      const signature = JSON.stringify(settings);
      if (force || views.get(p.id) !== signature || !host.instruments) {
        sendView.call(host, p.id, view);
        views.set(p.id, signature);
      } else if (instruments && host.instruments(p.id, instruments) === false) {
        // The instruments patch API may only support gamepad views. Remote carries its LCD
        // in full views; a rejected patch must not silently freeze those live readouts.
        sendView.call(host, p.id, view);
      }
    }
    publish?.call(host, game.public);
  }
  const listen = (type, callback) => {
    const subscription = host.on(type, callback);
    listeners.push(typeof subscription === 'function' ? subscription : () => host.off(type, callback));
  };
  listen('join', ({playerId}) => {
    if (!game.public.players.some(p => p.id === playerId)) return;
    connected.add(playerId);
    inputs[playerId] ||= NEUTRAL();
    module.event(game, playerId, 'connection', {connected: true});
    views.delete(playerId);
    sync();
  });
  listen('input', ({playerId, input}) => {
    if (connected.has(playerId)) inputs[playerId] = {...input, centre:remoteCentre(input.motion,inputs[playerId]?.centre)};
  });
  listen('leave', ({playerId}) => {
    connected.delete(playerId);
    delete inputs[playerId];
    module.event(game, playerId, 'connection', {connected: false});
    stop(playerId);
    sync();
  });
  listen('removed', ({playerId}) => {
    connected.delete(playerId);
    delete inputs[playerId];
    module.event(game, playerId, 'retire', {});
    stop(playerId);
    sync();
  });
  listen('event', ({playerId, event, payload}) => {
    // Connection lifecycle comes from the host, never from a player-authored event.
    if (!connected.has(playerId)) return;
    if (event === 'controller-mode') {
      if (['gamepad', 'remote', 'wheel', 'flight'].includes(payload?.mode) &&
          (payload.hand === undefined || payload.mode === 'remote' && ['left', 'right'].includes(payload.hand)))
        binding.setMode?.(playerId, payload.mode, payload.mode === 'remote' ? {hand: payload.hand || 'right'} : {});
      return;
    }
    if (!['connection', 'retire', 'motion-state'].includes(event)) module.event(game, playerId, event, payload);
  });
  listen('status', ({playerId, motion}) => {
    if (connected.has(playerId) && motion) module.event(game, playerId, 'motion-state', motion);
  });
  const seats = host.publish ? host.state().room.players : [...host.players.values()];
  for (const p of game.public.players) {
    if (p.bot) continue;
    const seat = seats.find(seat => seat.id === p.id);
    if (seat?.connected !== false && seat) connected.add(p.id);
    module.event(game, p.id, 'connection', {connected: connected.has(p.id)});
    const input = host.players.get(p.id)?.input || NEUTRAL();
    inputs[p.id] = {...input,centre:remoteCentre(input.motion)};
  }
  // A restored round must not replay feedback that happened before this connection.
  if (game.secret.feedback) game.secret.feedback.length = 0;
  sync(true);
  function tick(dt) {
    if (closed || ended || !Number.isFinite(dt) || dt <= 0) return;
    let remaining = Math.min(dt, .25);
    while (remaining > 1e-8) {
      const slice = Math.min(remaining, 1 / 60);
      module.step(game, inputs, slice);
      remaining -= slice;
    }
    deliverPhoneCues(game, host, connected);
    elapsed += dt;
    if (elapsed >= .1 || game.public.phase === 'end') {elapsed = 0; sync();}
    if (game.public.phase === 'end') {
      ended = true;
      if (timer) clearInterval(timer);
      timer = null;
    }
  }
  if (autoStart && !ended) timer = setInterval(() => {
    const now = performance.now();
    tick((now - last) / 1000);
    last = now;
  }, intervalMs);
  const binding = {inputs, tick, sync, close() {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    for (const unsubscribe of listeners) unsubscribe();
    for (const id of connected) stop(id);
    if (game.secret.feedback) game.secret.feedback.length = 0;
  }};
  return binding;
}

// Optional shared-screen help for the motion demos' render() exports. Keep the original art.
export function motionHelp(ctx, state, definition, lines, options = {}) {
  const width = options.width ?? ctx.canvas.width, height = options.height ?? ctx.canvas.height;
  const scale = Math.min(width / 1280, height / 720);
  ctx.save();
  ctx.translate((width - 1280 * scale) / 2, (height - 720 * scale) / 2);
  ctx.scale(scale, scale);
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(4,8,18,.84)';
  ctx.fillRect(22, 116, 570, 28);
  ctx.fillStyle = '#d7e7f6';
  ctx.fillText('Tilt controls · Phone vibration and game sounds', 34, 135);
  if (state.phase === 'countdown' || (state.phase === 'play' && state.time < 9)) {
    ctx.fillStyle = 'rgba(4,8,18,.93)';
    ctx.fillRect(100, 540, 1080, 116);
    ctx.strokeStyle = '#6fbccc';
    ctx.lineWidth = 2;
    ctx.strokeRect(100, 540, 1080, 116);
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillStyle = '#f5e1a3';
    ctx.fillText(definition.name, 122, 564);
    ctx.font = '500 17px system-ui, sans-serif';
    ctx.fillStyle = '#f2f6fa';
    lines.forEach((line, index) => ctx.fillText(line, 122, 589 + index * 26));
  }
  if (state.paused && state.phase !== 'end') {
    ctx.fillStyle = 'rgba(4,8,18,.94)';
    ctx.fillRect(380, 285, 520, 122);
    ctx.fillStyle = '#f5e1a3';
    ctx.textAlign = 'center';
    ctx.font = '800 32px system-ui, sans-serif';
    ctx.fillText('PAUSED', 640, 333);
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Press Start or reconnect to continue.', 640, 374);
  }
  ctx.restore();
}
