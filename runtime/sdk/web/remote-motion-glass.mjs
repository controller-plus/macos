import { contrast, luminance } from "./look-mix.mjs";
import { remoteCentre, rotateVector } from "../src/remote.mjs";
import { CENTRE_CUES, centreCue } from "./remote-centre-feedback.mjs";

const COLORS = ["#8e201c", "#125127", "#20448b"], AXES = ["X", "Y", "Z"], WINDOW = 4000;
const GRID = { class: "remote-motion-grid", fill: "none", stroke: "var(--remote-ink,#203323)", "stroke-opacity": .14, "stroke-width": 1, "vector-effect": "non-scaling-stroke" };
/** X, Y and Z on a look's glass: lighter on a dark glass, and in its ink where a colour would not show. */
export const axisColors = t => {
  const dark = luminance(t.lcd) < .2;
  return t.mixed || dark ? (dark ? ["#ffaca6", "#b5ffd0", "#afd5ff"] : ["#6b0b08", "#063410", "#0b245a"]).map(c => contrast(c, t.lcd) >= 4.5 ? c : t.ink) : COLORS;
};
const RANGES = { gyro: [90, 180, 360, 720, 1440, 2880, 5760], accel: [.5, 1, 2, 5, 10, 20, 50, 100] };
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
// Shared orthographic basis. Screen Y is down; world Z is up. Apply the
// transmitted quaternion directly, without pointer scaling or another filter.
const CAMERA = [[.8660254, .5, 0], [.25, -.4330127, -.8660254], [.4330127, -.75, .5]];
const OUTWARD = [[0,0,-1],[0,-1,0],[1,0,0],[0,1,0],[-1,0,0],[0,0,1]];
export function visiblePhoneSides(q) {
  return OUTWARD.map((v, side) => ({ side, depth: dot(CAMERA[2], rotateVector(q, v)) }))
    .filter(({ depth }) => depth > 1e-9).sort((a, b) => a.depth - b.depth).map(({ side }) => side);
}

export function createMotionGlass(element) {
  const make = (tag, cls, parent = element) => { const e = document.createElement(tag); e.className = cls; parent.append(e); return e; };
  const svgNode = (tag, attrs, parent) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) e.setAttribute(key, value);
    parent.append(e); return e;
  };
  const title = make("div", "remote-motion-title"), pageNumber = make("span", "remote-motion-page");
  const drawing = svgNode("svg", { class: "remote-pose", "aria-label": "Phone orientation with X, Y and Z axes. X across the screen, Y toward the top, Z out of the screen.", role: "img" }, element);
  const floor = svgNode("path", GRID, drawing);
  const down = svgNode("path", { class: "remote-gravity", stroke: "var(--remote-ink,#203323)", "stroke-width": 1.3, fill: "none", "aria-label": "Gravity down" }, drawing);
  const downLabel = svgNode("text", { class: "remote-down-label", fill: "var(--remote-ink,#203323)", "font-family": "Pixel,monospace", "font-size": 10, "text-anchor": "middle" }, drawing); downLabel.textContent = "DOWN";
  const body = svgNode("g", { class: "remote-phone" }, drawing);
  const faces = Array.from({ length: 6 }, (_, i) => svgNode("path", { "data-face": i, stroke: "var(--remote-ink,#203323)", "stroke-width": .8, "stroke-linejoin": "round" }, body));
  const screen = svgNode("path", { class: "remote-phone-screen", fill: "#dce9bf", stroke: "var(--remote-ink,#203323)", "stroke-width": .8 }, body);
  const speaker = svgNode("path", { fill: "none", stroke: "var(--remote-ink,#203323)", "stroke-width": 2, "stroke-linecap": "round" }, body);
  const camera = svgNode("path", { fill: "var(--remote-ink,#203323)", stroke: "#91a17f", "stroke-width": 1 }, body);
  const tripod = svgNode("g", { class: "remote-axes" }, drawing);
  const axisLines = AXES.map((axis, i) => ({
    line: svgNode("path", { class: "remote-axis-line", stroke: COLORS[i], "stroke-width": 2, fill: "none" }, tripod),
    tip: svgNode("circle", { class: "remote-axis-tip", r: 2, fill: COLORS[i] }, tripod),
    leader: svgNode("path", { stroke: COLORS[i], "stroke-width": .7, fill: "none" }, tripod),
    label: svgNode("text", { fill: COLORS[i], "text-anchor": "middle", "dominant-baseline": "central", "data-axis": axis, "font-family": "Pixel,monospace", "font-size": 11, "font-weight": 700, "paint-order": "stroke", stroke: "#b8c6a2", "stroke-width": 3, "stroke-linejoin": "round" }, tripod),
  }));
  axisLines.forEach(({ label }, i) => { label.textContent = AXES[i]; });

  const graph = make("div", "remote-graph");
  const readings = make("div", "remote-motion-values", graph);
  const values = AXES.map((axis, i) => {
    const e = make("span", "", readings); e.dataset.axis = axis; e.style.color = COLORS[i];
    make("b", "", e).textContent = axis + " "; make("em", "", e).textContent = "--"; return e;
  });
  const plot = svgNode("svg", { class: "remote-motion-plot", viewBox: "0 0 240 80", preserveAspectRatio: "none", role: "img" }, graph);
  svgNode("path", { ...GRID, d: "M0 6H240M0 40H240M0 74H240M60 0V80M120 0V80M180 0V80" }, plot);
  const traces = AXES.map((axis, i) => svgNode("path", { class: "remote-motion-trace", "data-axis": axis, stroke: COLORS[i], fill: "none", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round", "stroke-linecap": "round" }, plot));
  const zero = make("span", "remote-motion-zero", graph); zero.textContent = "0";
  const range = make("span", "remote-motion-range", graph), duration = make("span", "remote-motion-duration", graph); duration.textContent = "−4s → NOW";
  const off = make("div", "remote-motion-off"); off.setAttribute("role", "status");
  let motionHint = "";
  const offTitle = make("span", "", off), instruction = make("span", "", off), drag = make("span", "", off); drag.textContent = "Drag here to aim.";
  const footer = make("div", "remote-motion-footer");
  const footerText = make("span", "", footer);
  const reticle = make("span", "remote-dot"); reticle.setAttribute("aria-hidden", "true");
  // A line-up (the game's aimAt): a person aiming the phone at the spot of the TV the game asks
  // for, from the hip and then held up like a gun, in the LCD's ink like an old handheld game.
  const INK = "var(--remote-ink,#203323)";
  const lineup = svgNode("svg", { class: "remote-lineup", role: "img" }, element);
  const tv = svgNode("rect", { fill: "none", stroke: INK, "stroke-width": 2, rx: 3 }, lineup);
  const stand = svgNode("path", { fill: "none", stroke: INK, "stroke-width": 2, "stroke-linecap": "round" }, lineup);
  const rings = [svgNode("circle", { fill: "none", stroke: INK, "stroke-width": 1.6 }, lineup), svgNode("circle", { fill: "none", stroke: INK, "stroke-width": 1.6 }, lineup), svgNode("circle", { fill: INK }, lineup)];
  const ray = svgNode("path", { fill: "none", stroke: INK, "stroke-width": 1.6, "stroke-dasharray": "4 4", "stroke-linecap": "round" }, lineup);
  // A sign's pictogram: a thick body, legs and arms with round ends.
  const [torso, legs, arms] = [0, 1, 2].map(() => svgNode("path", { fill: "none", stroke: INK, "stroke-linecap": "round", "stroke-linejoin": "round" }, lineup));
  const figureHead = svgNode("circle", { fill: INK }, lineup);
  const handset = svgNode("path", { fill: INK }, lineup);
  const caption = svgNode("text", { fill: INK, "font-family": "Pixel,monospace", "font-size": 10, "text-anchor": "end" }, lineup);
  let aimAt = null, ticker = 0;
  let page = 0, latest = null, samples = [], frame = 0, width = 0, height = 0, active = false, state = "off", dead = false;
  let centre = remoteCentre(null), cue = "upright", demonstration = false, pointing = false;
  function setCentre(value) { centre = value; cue = centreCue(value, cue); schedule(); }

  function phone(q) {
    const w = width;
    // Fit the full 1.35-unit rotation envelope and the world floor.
    const scale = Math.min((w - 36) / 2.7, (height - 44) / 2.9), cx = w / 2, cy = 22 + 1.35 * scale;
    drawing.setAttribute("viewBox", `0 0 ${w} ${height}`);
    const project = (v, rotated = true) => {
      const world = rotated ? rotateVector(q, v) : v;
      return [cx + dot(CAMERA[0], world) * scale, cy + dot(CAMERA[1], world) * scale, dot(CAMERA[2], world)];
    };
    const point = p => p.slice(0, 2).map(n => n.toFixed(2)).join(",");
    const path = vertices => vertices.map((v, i) => `${i ? "L" : "M"}${point(project(v))}`).join(" ") + "Z";
    const corners = [-.075, .075].flatMap(z => [[-.43, -.86, z], [.43, -.86, z], [.43, .86, z], [-.43, .86, z]]);
    const indices = [[0, 3, 2, 1], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]];
    const shades = ["#68776a", "#899581", "#899581", "#899581", "#899581", "#3d4941"];
    const visible = visiblePhoneSides(q);
    indices.forEach((ids, i) => {
      const vertices = ids.map(j => corners[j]);
      faces[i].setAttribute("d", path(vertices)); faces[i].setAttribute("fill", shades[i]);
      faces[i].toggleAttribute("hidden", !visible.includes(i));
    });
    screen.setAttribute("d", path([[-.35, -.70, .078], [.35, -.70, .078], [.35, .64, .078], [-.35, .64, .078]]));
    speaker.setAttribute("d", `M${point(project([-.13, .735, .079]))}L${point(project([.13, .735, .079]))}`);
    camera.setAttribute("d", path(Array.from({ length: 24 }, (_, i) => [-.215 + Math.cos(i * Math.PI / 12) * .10, .61 + Math.sin(i * Math.PI / 12) * .10, -.079])));
    for (const e of [screen, speaker]) e.toggleAttribute("hidden", !visible.includes(5));
    camera.toggleAttribute("hidden", !visible.includes(0));
    // Printed details belong to their side, never to an independent depth layer.
    for (const side of visible) {
      body.append(faces[side]);
      if (side === 5) body.append(screen, speaker);
      if (side === 0) body.append(camera);
    }
    const origin = project([0, 0, 0]);
    // Ease into each glass edge over four units; never switch placement based
    // on the phone, DOWN or another label. The existing halo keeps text legible.
    const clamp = (v, lo, hi) => {
      const ease = d => d <= -2 ? 0 : d >= 2 ? d : (d + 2) ** 2 / 8;
      return lo + ease(v - lo) - ease(v - hi);
    };
    axisLines.forEach(({ line, label, tip: dotTip, leader }, i) => {
      const v = [0, 0, 0]; v[i] = 1.35;
      const tip = project(v), dx = tip[0] - origin[0], dy = tip[1] - origin[1], length = Math.hypot(dx, dy);
      // Contract the offset as the axis disappears. Its direction stays
      // continuous even at zero length, where the label is already invisible.
      const directionLength = Math.max(11, length);
      const position = [clamp(tip[0] + dx / directionLength * 11, 11, w - 11),
        clamp(tip[1] + dy / directionLength * 11, 27, height - 27)];
      const fade = Math.max(0, Math.min(1, (length - 8) / 14)), opacity = fade * fade * (3 - 2 * fade);
      line.setAttribute("d", `M${point(origin)}L${point(tip)}`);
      dotTip.setAttribute("cx", tip[0]); dotTip.setAttribute("cy", tip[1]);
      leader.setAttribute("d", `M${point(tip)}L${point(position)}`);
      label.setAttribute("x", position[0]); label.setAttribute("y", position[1]);
      for (const e of [label, dotTip, leader]) e.setAttribute("opacity", opacity);
    });
    const grid = [];
    for (const n of [-.9, -.45, 0, .45, .9]) for (const horizontal of [true, false]) {
      const a = horizontal ? [-.9, n, -1] : [n, -.9, -1], b = horizontal ? [.9, n, -1] : [n, .9, -1];
      grid.push(`M${point(project(a, false))}L${point(project(b, false))}`);
    }
    floor.setAttribute("d", grid.join(" "));
    down.setAttribute("d", `M${w - 20},${height - 48}v13m-3,-4l3,4l3,-4`);
    downLabel.setAttribute("x", w-20); downLabel.setAttribute("y", height-23);
    drawing.dataset.orientation = JSON.stringify(q);
  }
  /** The line-up's picture at time `now` (seconds): the TV with the target at aimAt, the person
   *  aiming at it (two seconds and a half from the hip, as long up like a gun) and the dashed
   *  line from the phone to the target. */
  function drawLineup(now) {
    const w = width, top = 26, bottom = height - 24, room = Math.max(40, bottom - top);
    lineup.setAttribute("viewBox", `0 0 ${w} ${height}`);
    const tw = Math.min(w * .5, room * .6 * 16 / 9), th = tw * 9 / 16, tx = Math.max(8, w * .06), ty = top + room * .06;
    tv.setAttribute("x", tx); tv.setAttribute("y", ty); tv.setAttribute("width", tw); tv.setAttribute("height", th);
    stand.setAttribute("d", `M${tx + tw / 2},${ty + th}v${room * .07}m${-tw * .16},0h${tw * .32}`);
    const [ax, ay] = [tx + aimAt[0] * tw, ty + aimAt[1] * th], r = Math.max(4, th * .12), lit = Math.floor(now * 2.5) % 4 !== 3;
    [r, r * .55, r * .22].forEach((size, i) => { rings[i].setAttribute("cx", ax); rings[i].setAttribute("cy", ay); rings[i].setAttribute("r", size); rings[i].setAttribute("opacity", lit ? 1 : .25); });
    const gun = Math.floor(now / 2.5) % 2 === 1, P = room * .92, feet = bottom - 1, px = w - Math.max(18, P * .2);
    const at = (x, y) => [px + x * P, feet - y * P], line = (...pts) => pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join("");
    const elbow = gun ? at(-.15, .79) : at(-.03, .6), hands = gun ? at(-.3, .83) : at(-.19, .55);
    torso.setAttribute("d", line(at(0, .76), at(.01, .53))); torso.setAttribute("stroke-width", (P * .12).toFixed(1));
    legs.setAttribute("d", line(at(-.005, .5), at(-.04, .25), at(-.08, .03)) + line(at(.025, .5), at(.05, .25), at(.075, .03))); legs.setAttribute("stroke-width", (P * .07).toFixed(1));
    arms.setAttribute("d", line(at(-.01, .77), elbow, hands)); arms.setAttribute("stroke-width", (P * .06).toFixed(1));
    const head = at(-.01, .905); figureHead.setAttribute("cx", head[0]); figureHead.setAttribute("cy", head[1]); figureHead.setAttribute("r", Math.max(3, P * .072));
    // The phone in the hands, its far end towards the target.
    const turn = Math.atan2(ay - hands[1], ax - hands[0]), along = [Math.cos(turn), Math.sin(turn)], across = [-along[1], along[0]], long = P * .14, thick = P * .035;
    const corner = (u, v) => [hands[0] + along[0] * u + across[0] * v, hands[1] + along[1] * u + across[1] * v];
    handset.setAttribute("d", line(corner(-long * .2, -thick), corner(long * .8, -thick), corner(long * .8, thick), corner(-long * .2, thick)) + "Z");
    const tip = corner(long * .8, 0), gap = Math.hypot(ax - tip[0], ay - tip[1]), end = gap > r * 1.4 ? [ax + (tip[0] - ax) * r * 1.4 / gap, ay + (tip[1] - ay) * r * 1.4 / gap] : tip;
    ray.setAttribute("d", line(tip, end)); ray.setAttribute("stroke-dashoffset", (-now * 24).toFixed(1));
    caption.setAttribute("x", w - 8); caption.setAttribute("y", top + 4); caption.textContent = gun ? "OR LIKE A GUN" : "FROM THE HIP";
    lineup.setAttribute("aria-label", `A person aiming the phone at the target on the TV, ${gun ? "held up like a gun" : "from the hip"}.`);
  }
  function render() {
    frame = 0; if (dead || !width || !height) return;
    const live = active && !!latest;
    // A line-up with motion on takes the glass over: how to aim, whatever page it was on.
    const lining = live && !!aimAt;
    lineup.toggleAttribute("hidden", !lining);
    if (lining) {
      element.dataset.page = "lineup"; element.dataset.live = "true"; element.dataset.centred = "false";
      title.textContent = "AIM AT THE TV"; pageNumber.textContent = "";
      drawing.toggleAttribute("hidden", true); graph.hidden = true; off.hidden = true; reticle.hidden = true;
      footerText.textContent = "SHOOT IT HOW YOU'LL PLAY"; footerText.classList.remove("remote-centred-plate");
      drawLineup(performance.now() / 1000);
      return;
    }
    element.dataset.page = ["pose", "gyro", "accel"][page]; element.dataset.live = String(live);
    title.textContent = ["PHONE 3D", "TURN SPEED °/s", "ACCELERATION g"][page]; pageNumber.textContent = `${page + 1}/3`;
    drawing.toggleAttribute("hidden", page !== 0 || !live); graph.hidden = page === 0; off.hidden = live;
    reticle.hidden = page !== 0 || live;
    // A game that has the phone pointed at the screen (hold: 'point') has no upright pose to ask for.
    const centred = live && !demonstration && !pointing && centre.centred;
    element.dataset.centred = String(centred);
    footerText.textContent = live && page === 0 ? demonstration ? "PREVIEW / SENSORS OFF" : pointing ? "" : CENTRE_CUES[cue] : "";
    footerText.classList.toggle("remote-centred-plate", centred && page === 0);
    duration.textContent = centred ? "CENTERED" : "−4s → NOW";
    duration.classList.toggle("remote-centred-plate", centred);
    drawing.setAttribute("aria-label", `Phone orientation with X, Y and Z axes. X across the screen, Y toward the top, Z out of the screen. ${centred ? "Centered" : "Not centered"}.`);
    if (page === 0 && live) phone(latest.motion.orientation);
    else if (page) {
      const key = page === 1 ? "gyro" : "accel", factor = page === 1 ? 180 / Math.PI : 1, unit = page === 1 ? "°/s" : "g";
      const now = latest?.t ?? 0, history = samples.filter(s => now - s.t <= WINDOW);
      const bound = Math.max(0, ...history.flatMap(s => s.motion[key].map(v => Math.abs(v * factor))));
      const limit = RANGES[key].find(step => step >= bound) ?? RANGES[key].at(-1);
      values.forEach((e, i) => { const v = live ? latest.motion[key][i] * factor : null; e.lastChild.textContent = v === null ? "--" : (v < 0 ? "" : "+") + v.toFixed(page === 1 ? 1 : 2); });
      traces.forEach((path, axis) => {
        let previous = null;
        path.setAttribute("d", live ? history.map(s => {
          const command = previous === null || s.t - previous > 250 ? "M" : "L"; previous = s.t;
          return `${command}${(240 * (1 - (now - s.t) / WINDOW)).toFixed(2)},${(40 - s.motion[key][axis] * factor / limit * 34).toFixed(2)}`;
        }).join(" ") : "");
      });
      range.textContent = live ? `±${limit} ${unit}` : `-- ${unit}`;
      plot.setAttribute("aria-label", live ? `${page === 1 ? "Turn speed in degrees per second" : "Acceleration compared with gravity, in g"}. ${values.map(e => e.textContent).join(", ")}. Scale plus or minus ${limit} ${unit}. Last four seconds. ${centred ? "Centered" : "Not centered"}.` : "No motion samples");
    }
    offTitle.textContent = ({ denied: "MOTION BLOCKED", unavailable: "NO MOTION SENSOR", starting: "STARTING MOTION", stopped: "MOTION STOPPED", paused: "MOTION PAUSED" })[state] || "MOTION OFF";
    instruction.textContent = ({ denied: "Tap MOTION for settings.", unavailable: "", starting: "Move your phone.", stopped: "Tap MOTION to retry.", paused: "Return to resume motion." })[state] || (state === "unavailable" ? "" : "Tap MOTION to turn on.");
    if (motionHint && state !== "paused" && state !== "starting" && state !== "unavailable") instruction.textContent = motionHint;
    instruction.hidden = !instruction.textContent;
  }
  function schedule() { if (!frame && !dead) frame = requestAnimationFrame(render); }
  return {
    setTheme(t) {
      element.style.setProperty('--remote-ink',t.ink);element.style.setProperty('--remote-glass',t.lcd);
      const colors=axisColors(t);
      axisLines.forEach((axis,i)=>{axis.line.setAttribute('stroke',colors[i]);axis.leader.setAttribute('stroke',colors[i]);axis.tip.setAttribute('fill',colors[i]);axis.label.setAttribute('fill',colors[i]);axis.label.setAttribute('stroke',t.lcd);traces[i].setAttribute('stroke',colors[i]);values[i].style.color=colors[i];});
    },
    setCentre,
    setPointing(value) { if (pointing !== !!value) { pointing = !!value; schedule(); } },
    setDemonstration(value) { demonstration = !!value; schedule(); },
    /** The spot of the game's screen to aim at during a line-up ([u, v], 0 to 1), or null. */
    setAimAt(value) {
      const next = Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) ? [value[0], value[1]] : null;
      if (JSON.stringify(next) === JSON.stringify(aimAt)) return;
      aimAt = next; clearInterval(ticker); ticker = aimAt ? setInterval(schedule, 125) : 0; schedule();
    },
    pointer(x, y) { reticle.style.left = (50 + x * 43) + "%"; reticle.style.top = (50 + y * 39) + "%"; },
    resize(w, h) {
      if (width === w && height === h) return;
      width = w; height = h;
      element.style.setProperty("--remote-motion-value-size", Math.min(16, Math.max(12, w / 24)) + "px");
      schedule();
    },
    sample(t, motion, resultCentre = remoteCentre(motion, centre)) {
      latest = { t, motion: structuredClone(motion) }; active = true;
      setCentre(resultCentre);
      // Fixed bins keep high-rate sensors bounded without endlessly replacing
      // the last entry. Time gaps remain gaps in each real trace.
      if (samples.length && Math.floor(t / 8) === Math.floor(samples.at(-1).t / 8)) samples[samples.length - 1] = latest; else samples.push(latest);
      samples = samples.filter(s => t - s.t <= WINDOW).slice(-500); schedule();
    },
    orientation(q) { if (latest) latest = { ...latest, motion: { ...latest.motion, orientation: [...q] } }; schedule(); },
    setMotionHint(text) { motionHint = text; schedule(); },
    setState(value) { state = value; active = value === "on"; if (!active) { latest = null; samples = []; setCentre(remoteCentre(null)); delete drawing.dataset.orientation; } schedule(); },
    next() { page = (page + 1) % 3; schedule(); return ["Show turn speed in degrees per second", "Show acceleration in g", "Show phone orientation"][page]; },
    destroy() { dead = true; cancelAnimationFrame(frame); clearInterval(ticker); },
  };
}
