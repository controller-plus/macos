import { tr } from './locale.mjs';
import {renderGame} from './bumper-circuit-render.mjs';

export function mountPlayNow(host, {close, restart}) {
  const header = document.createElement('header');
  header.className = 'play-head';
  const title = document.createElement('div');
  const name = document.createElement('h1');
  name.textContent = 'Bumper Circuit';
  const hint = document.createElement('p');
  hint.textContent = tr('Steer with the left stick. A boosts. Your car speeds up by itself.');
  title.append(name, hint);
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'btn play-back'; back.textContent = tr('Back to setup');
  back.onclick = close;
  header.append(title, back);
  const screen = document.createElement('div'); screen.className = 'play-screen';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', tr('Bumper Circuit race, controlled by the connected phones'));
  screen.append(canvas);
  const foot = document.createElement('div'); foot.className = 'play-foot';
  const note = document.createElement('span');
  note.textContent = tr('Friends can scan the code and join this race.');
  const again = document.createElement('button');
  again.type = 'button'; again.className = 'btn primary'; again.textContent = tr('Race again'); again.hidden = true;
  again.onclick = restart;
  foot.append(note, again);
  host.replaceChildren(header, screen, foot);
  const events = new AbortController(), ctx = canvas.getContext('2d');
  let state;
  function draw() {
    if (!state) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(screen.clientWidth * dpr), h = Math.round(screen.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    renderGame(ctx, state, {time: state.time});
  }
  const observer = new ResizeObserver(draw); observer.observe(screen);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault(); close();
  }, {signal: events.signal});
  return {
    update(next) {state = next; again.hidden = next.phase !== 'end'; draw();},
    destroy() {events.abort(); observer.disconnect(); host.replaceChildren();},
  };
}
