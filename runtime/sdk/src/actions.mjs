import {
  BUTTONS,
  AXES,
  NEUTRAL,
  clamp,
  deadzone, physicalStick,
  fromGamepad,
} from "./controls.mjs";
import { browserGamepads } from "./browser-gamepads.mjs";

export const DEFAULT_BINDINGS = Object.freeze({
  move: {
    kind: "vector2",
    axes: ["stick.left.x", "stick.left.y"],
    digital: ["dpad.left", "dpad.right", "dpad.up", "dpad.down"],
  },
  aim: {
    kind: "vector2",
    axes: ["stick.right.x", "stick.right.y"],
  },
  primary: { kind: "button", buttons: ["face.south"] },
  secondary: { kind: "button", buttons: ["face.east"] },
  extra: { kind: "button", buttons: ["face.west"] },
  special: { kind: "button", buttons: ["face.north"] },
  pause: { kind: "button", buttons: ["menu.start"] },
  back: { kind: "button", buttons: ["menu.select"] },
  leftTrigger: { kind: "axis", positive: ["trigger.left"] },
  rightTrigger: { kind: "axis", positive: ["trigger.right"] },
});
const button = (state, id) => state.buttons[BUTTONS.indexOf(id)] || 0;
const axis = (state, id) => state.axes[AXES.indexOf(id)] || 0;
const maximum = (state, ids = []) =>
  Math.max(0, ...ids.map((id) => button(state, id)));
export function validateBindings(bindings) {
  if (
    !bindings ||
    typeof bindings !== "object" ||
    Array.isArray(bindings) ||
    Object.keys(bindings).length > 64
  )
    throw new Error("Expected at most 64 named actions.");
  for (const [name, b] of Object.entries(bindings)) {
    if (
      !/^[A-Za-z][A-Za-z0-9_.-]{0,47}$/.test(name) ||
      !b ||
      !["button", "axis", "vector2"].includes(b.kind)
    )
      throw new Error("Invalid action binding.");
    for (const key of ["buttons", "positive", "negative", "digital"])
      if (
        b[key] &&
        (!Array.isArray(b[key]) ||
          b[key].length > 16 ||
          b[key].some((id) => !BUTTONS.includes(id)))
      )
        throw new Error("Unknown button in " + name);
    if (
      b.axes &&
      (!Array.isArray(b.axes) ||
        b.axes.length > 2 ||
        b.axes.some((id) => !AXES.includes(id)))
    )
      throw new Error("Unknown axis in " + name);
    if (
      b.deadzone !== undefined &&
      (!Number.isFinite(b.deadzone) || b.deadzone < 0 || b.deadzone > 0.8)
    )
      throw new Error("Invalid deadzone.");
  }
  return structuredClone(bindings);
}
export function evaluateActions(state, bindings = DEFAULT_BINDINGS) {
  const out = {};
  for (const [name, b] of Object.entries(bindings)) {
    if (b.kind === "button")
      out[name] = maximum(state, b.buttons) >= (b.threshold ?? 0.5);
    else if (b.kind === "axis") {
      const raw =
        (b.axes?.[0] ? axis(state, b.axes[0]) : 0) +
        maximum(state, b.positive) -
        maximum(state, b.negative);
      out[name] = deadzone(clamp(raw), b.deadzone ?? 0) * (b.invert ? -1 : 1);
    } else {
      const d = b.digital || [],
        x =
          deadzone(axis(state, b.axes?.[0]), b.deadzone ?? 0) +
          button(state, d[1]) -
          button(state, d[0]),
        y =
          deadzone(axis(state, b.axes?.[1]), b.deadzone ?? 0) +
          button(state, d[3]) -
          button(state, d[2]),
        length = Math.max(1, Math.hypot(x, y));
      out[name] = [
        clamp(x / length) * (b.invertX ? -1 : 1),
        clamp(y / length) * (b.invertY ? -1 : 1),
      ];
    }
  }
  return out;
}
// A known device is back after `disconnected`: listeners hear about it, like the first time.
function resume(manager, d) {
  if (d.connected) return;
  d.connected = true;
  manager.emit({ type: "connected", device: d, resumed: true });
}
export class ControllerManager {
  constructor({
    bindings = DEFAULT_BINDINGS,
    timeout = 1000,
    now = () => performance.now(),
  } = {}) {
    this.bindings = validateBindings(bindings);
    this.timeout = timeout;
    this.now = now;
    this.devices = new Map();
    this.players = new Map();
    this.listeners = new Set();
  }
  onChange(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  emit(event) {
    this.listeners.forEach((fn) => fn(event));
  }
  connect(id, { name = id, source = "phone", player = null } = {}) {
    if (typeof id !== "string" || id.length > 128)
      throw new Error("Invalid controller ID");
    let d = this.devices.get(id);
    if (!d) {
      d = {
        id,
        name,
        source,
        input: NEUTRAL(),
        lastSeen: this.now(),
        connected: true,
        profile: {
          // Each dead zone is applied once, by the device that needs it. Physical sticks
          // drift, so they start at 12%. Phones send shaped input (a touch stick rests at
          // zero; the wheel and flight stick have their own dead zone and smoothing), and a
          // second dead zone would swallow small steering movements.
          deadzone: source === "physical" ? 0.12 : 0,
          axes: [0, 1, 2, 3],
          buttons: Array.from({ length: 16 }, (_, i) => i),
        },
      };
      this.devices.set(id, d);
      this.emit({ type: "connected", device: d });
    } else resume(this, d);
    if (player !== null) this.assign(id, player);
    return d;
  }
  assign(id, player) {
    if (!this.devices.has(id)) throw new Error("Unknown controller");
    for (const [slot, set] of this.players) {
      set.delete(id);
      if (!set.size) this.players.delete(slot);
    }
    if (player !== null) {
      if (!this.players.has(player)) this.players.set(player, new Set());
      this.players.get(player).add(id);
    }
    this.emit({ type: "assigned", id, player });
  }
  update(id, input) {
    const d = this.devices.get(id) || this.connect(id);
    if (
      !Array.isArray(input.axes) ||
      input.axes.length !== 4 ||
      !Array.isArray(input.buttons) ||
      input.buttons.length !== 16 ||
      input.axes.some((v) => !Number.isFinite(v) || Math.abs(v) > 1) ||
      input.buttons.some((v) => !Number.isFinite(v) || v < 0 || v > 1)
    )
      throw new Error("Invalid controller state");
    d.input = { axes: [...input.axes], buttons: [...input.buttons] };
    d.lastSeen = this.now();
    resume(this, d);
  }
  configure(id, profile) {
    const d = this.devices.get(id);
    if (!d) throw new Error("Unknown controller");
    const next = { ...d.profile, ...profile };
    if (
      (next.axisMode !== undefined && !["paired","independent"].includes(next.axisMode)) ||
      !Number.isFinite(next.deadzone) ||
      next.deadzone < 0 ||
      next.deadzone > 0.8 ||
      !Array.isArray(next.axes) ||
      next.axes.length !== 4 ||
      next.axes.some((x) => !Number.isInteger(x) || x < 0 || x > 3) ||
      !Array.isArray(next.buttons) ||
      next.buttons.length !== 16 ||
      next.buttons.some((x) => !Number.isInteger(x) || x < 0 || x > 15)
    )
      throw new Error("Invalid profile");
    d.profile = structuredClone(next);
    d.input = NEUTRAL();
  }
  disconnect(id) {
    const d = this.devices.get(id);
    if (d) {
      d.input = NEUTRAL();
      d.connected = false;
      this.emit({ type: "disconnected", id });
    }
  }
  state(player) {
    const result = NEUTRAL();
    for (const id of this.players.get(player) || []) {
      const d = this.devices.get(id);
      if (!d?.connected || this.now() - d.lastSeen > this.timeout) continue;
      for (const i of [0,2]) {
        const [u,v] = d.profile.axes.slice(i,i+2);
        const x = d.input.axes[u], y = d.input.axes[v], zone = d.profile.deadzone;
        if (d.profile.axisMode === "independent") {
          for (const [n,value] of [[i,deadzone(x,zone)],[i+1,deadzone(y,zone)]])
            if (Math.abs(value)>Math.abs(result.axes[n])) result.axes[n]=value;
          continue;
        }
        const [sx,sy] = d.source === "physical" && (u ^ v) === 1
          ? physicalStick(x,y,zone) : [deadzone(x,zone),deadzone(y,zone)];
        // An assigned device owns a whole stick. The first one keeps ties.
        if (Math.hypot(sx,sy) > Math.hypot(result.axes[i],result.axes[i+1])) {
          result.axes[i] = sx; result.axes[i+1] = sy;
        }
      }
      for (let i = 0; i < 16; i++)
        result.buttons[i] = Math.max(
          result.buttons[i],
          d.input.buttons[d.profile.buttons[i]],
        );
    }
    return result;
  }
  actions(player) {
    return evaluateActions(this.state(player), this.bindings);
  }
  pollGamepads(gamepads = browserGamepads()) {
    const seen = new Set();
    for (const gamepad of gamepads) {
      if (!gamepad || gamepad.connected === false) continue;
      const id = "gamepad:" + gamepad.index;
      seen.add(id);
      if (!this.devices.has(id))
        this.connect(id, {
          name: gamepad.id,
          source: "physical",
          player: "physical-" + gamepad.index,
        });
      this.update(id, fromGamepad(gamepad, 0));
    }
    for (const d of this.devices.values())
      if (d.source === "physical" && d.connected && !seen.has(d.id))
        this.disconnect(d.id);
  }
  bindSession(session) {
    const remove = [
      session.on("device-input", (f) => {
        if (!this.devices.has(f.playerId))
          this.connect(f.playerId, {
            name: f.name || f.playerId,
            source: "phone",
            player: f.playerId,
          });
        this.update(f.playerId, f.input);
      }),
      session.on("device-left", (f) => this.disconnect(f.playerId)),
      session.on("disconnected", () => {
        for (const d of this.devices.values())
          if (d.source === "phone") this.disconnect(d.id);
      }),
    ];
    return () => remove.forEach((fn) => fn());
  }
  neutralize() {
    for (const d of this.devices.values()) d.input = NEUTRAL();
  }
}
