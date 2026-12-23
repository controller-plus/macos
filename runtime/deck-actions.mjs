import path from "node:path";
import { execFile as systemExecFile, spawn } from "node:child_process";
import { validateAction } from "./decks.mjs";

export function executeFile(execFile, file, args) {
  return new Promise((resolve, reject) => execFile(file, args, { shell: false, windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024, encoding: "utf8", ...(file === "pactl" ? { env: { ...process.env, LC_ALL: "C" } } : {}) }, (error, stdout = "") => error ? reject(error) : resolve(String(stdout))));
}
// Opens something on Linux, called like execFile. The app that starts inherits this command's
// output, so that is no pipe of ours: when a pipe closes, the app would end at its next message.
// Without a desktop's own opener, xdg-open stays as long as the app does: after 2 seconds it is open.
export function startDetached(file, args, options, done) {
  const child = spawn(file, args, { detached: true, stdio: "ignore" });
  let answered = false;
  const answer = (error) => { if (answered) return; answered = true; clearTimeout(timer); done(error); };
  const timer = setTimeout(answer, 2000, null);
  child.on("error", answer);
  child.on("exit", (code) => answer(code === 0 ? null : new Error("open_failed")));
  child.unref();
}
export async function audioState({ execFile = systemExecFile, onState = () => {} } = {}) {
  const results = await Promise.allSettled([
    executeFile(execFile, "pactl", ["get-sink-volume", "@DEFAULT_SINK@"]),
    executeFile(execFile, "pactl", ["get-sink-mute", "@DEFAULT_SINK@"]),
    executeFile(execFile, "pactl", ["get-source-mute", "@DEFAULT_SOURCE@"]),
  ]);
  const [volume, muted, mic] = results.map(r => r.status === "fulfilled" ? r.value : "");
  const percent = volume.match(/(\d+)%/)?.[1];
  const state = { type: "audio-state" };
  if (percent !== undefined) state.volume = Math.max(0, Math.min(1, Number(percent) / 100));
  if (/\b(yes|no)\s*$/i.test(muted.trim())) state.muted = /yes\s*$/i.test(muted);
  if (/\b(yes|no)\s*$/i.test(mic.trim())) state.micMuted = /yes\s*$/i.test(mic);
  if (Object.keys(state).length === 1) throw new Error("audio_state_unavailable");
  onState(state); return state;
}
export async function run(action, context = {}) {
  const { native, platform = process.platform, open, execFile = open ?? systemExecFile, startFile = open ?? context.execFile ?? startDetached, onState = () => {}, obs, streamerbot, lights, sounds, decks, deckId, isCurrent = () => true, canRun = () => true, onChange = () => {}, onPage } = context;
  let a; try { a = validateAction(action); } catch { return { ok: false, error: "invalid_action" }; }
  if (!isCurrent()) return { ok: true, cancelled: true };
  if (!canRun(a)) return { ok: false, error: "system_not_authorized" };
  if (platform === "darwin" && a.type === "hotkey" && a.keys.some(k => /^F2[1-4]$/.test(k))) return { ok: false, error: "unsupported_hotkey" };
  async function send(command) { if (typeof native !== "function") throw new Error("native_unavailable"); if (await native(command) === false) throw new Error("native_unavailable"); }
  async function launch(target) {
    if (platform === "win32") return send({ type: "open", target: target.value });
    if (platform === "darwin") {
      if (target.kind === "app") {
        if (path.isAbsolute(target.value)) return executeFile(execFile, "open", [target.value]);
        if (!/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/.test(target.value)) throw new Error("invalid_app_id");
        return executeFile(execFile, "open", ["-b", target.value]);
      }
      return executeFile(execFile, "open", [target.value]);
    }
    if (target.value.startsWith("-") || (target.kind !== "url" && !path.isAbsolute(target.value))) throw new Error("absolute_path_required");
    // An app is its .desktop launcher; xdg-open would open that file in an editor instead.
    if (target.kind === "app" && target.value.endsWith(".desktop")) return executeFile(startFile, "gio", ["launch", target.value]);
    return executeFile(startFile, "xdg-open", [target.value]);
  }
  // A key that is not set up yet does nothing.
  if ((a.type === "hotkey" && !a.keys.length) || (a.type === "text" && !a.text) || (a.type === "open" && !a.target.value) || (a.type === "steam" && a.op === "launch" && !a.appId)) return { ok: true, unset: true };
  try {
    switch (a.type) {
      case "multi":
        for (const step of a.steps) {
          const end = Date.now() + step.delay;
          while (Date.now() < end) { if (!isCurrent()) return { ok: true, cancelled: true }; await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(1, end - Date.now())))); }
          if (!isCurrent()) return { ok: true, cancelled: true };
          const result = await run(step.action, context); if (!result.ok || result.cancelled) return result;
        }
        break;
      case "obs": if (!obs) throw new Error("obs_disconnected"); await obs.run(a); break;
      case "streamerbot": if (!streamerbot) throw new Error("streamerbot_disconnected"); await streamerbot.run(a); break;
      case "light": if (!lights) throw new Error("light_not_found"); await lights.run(a); break;
      case "counter": case "timer": if (!decks || !deckId) throw new Error("missing_deck"); await decks.updateValue(deckId, a); onChange(); break;
      case "sound": {
        if (!sounds) throw new Error("sound_not_found"); const file = await sounds.resolve(a.file);
        if (!isCurrent()) return { ok: true, cancelled: true };
        await send({ type: "sound", id: a.file, file, mode: a.mode, volume: a.volume ?? 1 }); break;
      }
      case "hotkey": await send({ type: "system", action: "hotkey", keys: a.keys }); break;
      case "text": await send({ type: "system", action: "text", text: a.text }); break;
      case "media": {
        const key = { "play-pause": "MediaPlayPause", next: "MediaNext", previous: "MediaPrevious" }[a.key];
        await send({ type: "system", action: "key", key, down: true }); await send({ type: "system", action: "key", key, down: false }); break;
      }
      case "volume": case "mic":
        if (platform !== "linux") await send({ type: "audio", op: a.type + "-" + a.op, ...(a.op === "set" ? { value: a.value } : {}) });
        else {
          const args = a.type === "mic" ? ["set-source-mute", "@DEFAULT_SOURCE@", { toggle: "toggle", mute: "1", unmute: "0" }[a.op]] : a.op === "mute" ? ["set-sink-mute", "@DEFAULT_SINK@", "toggle"] : ["set-sink-volume", "@DEFAULT_SINK@", a.op === "up" ? "+5%" : a.op === "down" ? "-5%" : Math.round(a.value * 100) + "%"];
          await executeFile(execFile, "pactl", args); await audioState({ execFile, onState });
        }
        break;
      case "open": await launch(a.target); break;
      case "steam": await launch({ kind: "url", value: a.op === "launch" ? "steam://rungameid/" + a.appId : a.op === "library" ? "steam://open/games" : "steam://open/bigpicture" }); break;
      case "page": onPage?.(a.page); return { ok: true, page: a.page };
    }
    return { ok: true };
  } catch (error) { return { ok: false, error: ["native_unavailable", "invalid_app_id", "absolute_path_required", "audio_state_unavailable", "obs_disconnected", "streamerbot_disconnected", "light_not_found", "sound_not_found", "system_not_authorized"].includes(error.message) ? error.message : "action_failed" }; }
}
