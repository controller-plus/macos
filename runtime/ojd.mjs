// OpenJoystickDriver (MIT, notarized; https://github.com/xsyetopz/OpenJoystickDriver) holds Apple's
// virtual-HID entitlement and publishes gamepads for other programs through `ojd virtual feed`.
// When this app's own helper may not create a gamepad (a build without the entitlement), phones in
// gamepad mode are fed to OpenJoystickDriver instead, if the person installed it. One feed process
// per phone; OpenJoystickDriver runs at most four feeds.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_EXECUTABLE = "OpenJoystickDriver.app/Contents/MacOS/OpenJoystickDriver";

/** The `ojd` command: CONTROLLER_PLUS_OJD, the link the app installs, or the app itself. */
export function findOjd({ env = process.env, exists = fs.existsSync, home = os.homedir() } = {}) {
  if (env.CONTROLLER_PLUS_OJD) return exists(env.CONTROLLER_PLUS_OJD) ? env.CONTROLLER_PLUS_OJD : null;
  const candidates = [
    ...(env.PATH || "").split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, "ojd")),
    "/usr/local/bin/ojd",
    "/opt/homebrew/bin/ojd",
    path.join(home, ".local/bin/ojd"),
    path.join("/Applications", APP_EXECUTABLE),
    path.join(home, "Applications", APP_EXECUTABLE),
  ];
  return candidates.find((file) => exists(file)) || null;
}

// Our standard layout (W3C order): 0-3 face, 4-5 shoulders, 6-7 analog triggers, 8 back, 9 start,
// 10-11 stick clicks, 12-15 D-pad up/down/left/right. Names from OpenJoystickDriver's vocabulary.
const BUTTONS = ["South", "East", "West", "North", "LeftShoulder", "RightShoulder", null, null, "Back", "Start", "LeftStickClick", "RightStickClick"];
const DPAD = ["DpadUp", "DpadDown", "DpadLeft", "DpadRight"];
const STICKS = ["LeftStickX", "LeftStickY", "RightStickX", "RightStickY"];
const TRIGGERS = [["LeftTrigger", 6], ["RightTrigger", 7]];
const clamp = (value, low, high) => (Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : 0);
const round = (value) => Math.round(value * 1000) / 1000;

/** One `ojd virtual feed` line for a whole gamepad state; omitted controls are neutral. Y is down in both. */
export function ojdFrame(axes = [], buttons = []) {
  const frame = {},
    values = {};
  const pressed = BUTTONS.filter((name, index) => name && buttons[index] > 0.5);
  const dpad = DPAD.filter((_, index) => buttons[12 + index] > 0.5);
  STICKS.forEach((name, index) => {
    const value = round(clamp(axes[index], -1, 1));
    if (value) values[name] = value;
  });
  for (const [name, index] of TRIGGERS) {
    const value = round(clamp(buttons[index], 0, 1));
    if (value) values[name] = value;
  }
  if (pressed.length) frame.buttons = pressed;
  if (dpad.length) frame.dpad = dpad;
  if (Object.keys(values).length) frame.axes = values;
  return frame;
}

/** A rumble frame ({low, high} in 0..1) from one output line of `ojd virtual feed`, or null. */
export function ojdRumble(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (message?.kind !== "RumbleCommand") return null;
  if (message.type === "StopRumble") return { low: 0, high: 0 };
  if (message.type !== "SetRumble" || !message.intensities) return null;
  const level = (value) => clamp(Number(value) / 65535, 0, 1);
  return { low: level(message.intensities.lowFrequency), high: level(message.intensities.highFrequency) };
}

/**
 * Gamepads through OpenJoystickDriver. `handle` takes the helper messages input/neutral/remove;
 * `emit` receives helper-style frames (device, rumble, error) for the bridge.
 */
export function createOjdGamepads({ executable, emit, spawnProcess = spawn, maxFeeds = 4 }) {
  const feeds = new Map();
  function open(player) {
    if (feeds.has(player)) return feeds.get(player);
    if (feeds.size >= maxFeeds) {
      emit({ type: "error", code: "gamepad_create_failed", player, message: "OpenJoystickDriver runs at most four gamepads." });
      return null;
    }
    const child = spawnProcess(executable, ["virtual", "feed", "--as", "sdl-compatible", "--json"], {
      argv0: "ojd",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const feed = { child, last: "", closing: false };
    feeds.set(player, feed);
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > 65536) buffer = buffer.slice(-4096);
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const rumble = ojdRumble(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (rumble) emit({ type: "rumble", player, ...rumble });
      }
    });
    child.stderr.on("data", () => {});
    child.once("error", () => {});
    child.once("exit", () => {
      if (feeds.get(player) === feed) feeds.delete(player);
      emit({ type: "rumble", player, low: 0, high: 0 });
      emit({ type: "device", player, created: false });
      if (!feed.closing)
        emit({ type: "error", code: "gamepad_create_failed", player, message: "Open OpenJoystickDriver to use gamepad mode on this Mac." });
    });
    emit({ type: "device", player, created: true });
    return feed;
  }
  function write(feed, frame) {
    const line = JSON.stringify(frame);
    if (line === feed.last) return; // ojd keeps the gamepad alive between lines.
    feed.last = line;
    if (feed.child.stdin.writable) feed.child.stdin.write(line + "\n");
  }
  function end(player) {
    const feed = feeds.get(player);
    if (!feed) return;
    feed.closing = true;
    feeds.delete(player);
    feed.child.stdin.end(); // ojd plays what is queued, then removes the gamepad.
  }
  return {
    name: "OpenJoystickDriver",
    handle(message) {
      if (!Number.isInteger(message.player)) return;
      if (message.type === "input") {
        const feed = open(message.player);
        if (feed) write(feed, ojdFrame(message.axes, message.buttons));
      } else if (message.type === "neutral") {
        const feed = feeds.get(message.player);
        if (feed) write(feed, {});
      } else if (message.type === "remove") end(message.player);
    },
    close() {
      for (const player of [...feeds.keys()]) end(player);
    },
  };
}
