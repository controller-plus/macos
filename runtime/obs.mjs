import crypto from "node:crypto";
import { createDeckSocket } from "./deck-socket.mjs";
import { validateAction } from "./decks.mjs";

export const obsAuthentication = (password, salt, challenge) => {
  const hash = v => crypto.createHash("sha256").update(v).digest("base64");
  return hash(hash(password + salt) + challenge);
};
const freshState = () => ({ live: false, recording: false, recordPaused: false, scene: "", muted: {}, replayActive: false, stats: {} });
const cleanName = v => typeof v === "string" && v.length <= 256 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v) && v.trim();
export function createOBS({ onChange = () => {}, retryMin, retryMax, timeout, pollMs = 2000 } = {}) {
  let connected = false, version = "", error = "", password = "", scenes = [], inputs = [], sources = [], state = freshState(), polling, visible = false, generation = 0, refreshing = false, refreshAgain = false, statsBusy = false, lastBytes;
  let refreshPromise = Promise.resolve(), stateRevision = 0;
  const notify = () => onChange();
  const rpc = createDeckSocket({ retryMin, retryMax, timeout, onClose() {
    generation++; connected = false; error = "obs_disconnected"; state = freshState(); lastBytes = undefined; refreshing = false; refreshAgain = false; statsBusy = false; clearInterval(polling); notify();
  }, onFrame(f) {
    if (f.op === 0) {
      const d = f.d; if (!d || d.rpcVersion < 1) throw new Error("protocol");
      version = typeof d.obsWebSocketVersion === "string" ? d.obsWebSocketVersion.slice(0, 64) : "";
      rpc.send({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 1 | 2 | 4 | 8 | 16 | 64 | 128, ...(d.authentication ? { authentication: obsAuthentication(password, d.authentication.salt, d.authentication.challenge) } : {}) } });
    } else if (f.op === 2) {
      rpc.ready(); connected = true; error = ""; generation++; refresh(); pollStart(); notify();
    } else if (f.op === 7) rpc.reply(f.d?.requestId, f.d?.responseData ?? {}, f.d?.requestStatus?.result !== true);
    else if (f.op === 5 && connected) event(f.d?.eventType, f.d?.eventData ?? {});
  } });
  function request(requestType, requestData = {}) {
    if (!connected) return Promise.reject(new Error("obs_disconnected"));
    return rpc.request(requestId => ({ op: 6, d: { requestType, requestId, requestData } }));
  }
  function event(type, d) {
    stateRevision++;
    if (type === "StreamStateChanged") { state.live = d.outputActive === true; if (!state.live) { state.stats.streamDuration = 0; state.stats.kbps = 0; lastBytes = undefined; } }
    else if (type === "RecordStateChanged") { state.recording = d.outputActive === true; state.recordPaused = state.recording && d.outputState === "OBS_WEBSOCKET_OUTPUT_PAUSED"; }
    else if (type === "CurrentProgramSceneChanged" && cleanName(d.sceneName)) state.scene = d.sceneName;
    else if (type === "InputMuteStateChanged" && cleanName(d.inputName)) state.muted = { ...state.muted, [d.inputName]: d.inputMuted === true };
    else if (type === "ReplayBufferStateChanged") state.replayActive = d.outputActive === true;
    if (["SceneCreated", "SceneRemoved", "SceneNameChanged", "SceneListChanged", "InputCreated", "InputRemoved", "InputNameChanged", "SceneItemCreated", "SceneItemRemoved", "SceneItemListReindexed"].includes(type)) { if (refreshing) refreshAgain = true; else refresh(); }
    notify();
  }
  function refresh() {
    if (refreshing) return refreshPromise;
    refreshPromise = refreshState(); return refreshPromise;
  }
  async function refreshState() {
    if (!connected) return;
    refreshing = true; const g = generation, revision = stateRevision;
    try {
      const [sceneList, inputList, stream, record, replay, versions] = await Promise.all([
        request("GetSceneList"), request("GetInputList"), request("GetStreamStatus"), request("GetRecordStatus"), request("GetReplayBufferStatus").catch(() => ({})),
        request("GetVersion").catch(() => ({})),
      ]);
      if (g !== generation) return;
      if (typeof versions.obsVersion === "string") version = versions.obsVersion.slice(0, 64);
      scenes = (sceneList.scenes ?? []).filter(s => cleanName(s.sceneName)).slice(0, 384).map(s => s.sceneName);
      inputs = (inputList.inputs ?? []).filter(i => cleanName(i.inputName)).slice(0, 384).map(i => i.inputName);
      if (revision === stateRevision) {
        state.scene = cleanName(sceneList.currentProgramSceneName) ? sceneList.currentProgramSceneName : "";
        state.live = stream.outputActive === true; state.recording = record.outputActive === true; state.recordPaused = record.outputPaused === true; state.replayActive = replay.outputActive === true;
      }
      const muted = {}, listed = [];
      // Bound outstanding work even for a very large OBS installation.
      for (let i = 0; i < Math.max(inputs.length, scenes.length); i += 16) {
        await Promise.all([
          ...inputs.slice(i, i + 16).map(async input => { try { const r = await request("GetInputMute", { inputName: input }); Object.defineProperty(muted, input, { value: r.inputMuted === true, enumerable: true, configurable: true }); } catch {} }),
          ...scenes.slice(i, i + 16).map(async scene => { try { const r = await request("GetSceneItemList", { sceneName: scene }); for (const s of (r.sceneItems ?? []).slice(0, 384)) if (cleanName(s.sourceName)) listed.push({ scene, source: s.sourceName, id: s.sceneItemId, enabled: s.sceneItemEnabled === true }); } catch {} }),
        ]);
        if (g !== generation) return;
      }
      if (revision === stateRevision) state.muted = muted;
      sources = listed; error = ""; notify();
    } catch { if (g === generation) { error = "obs_refresh_failed"; notify(); } }
    finally { if (g === generation) { refreshing = false; if (refreshAgain) { refreshAgain = false; refresh(); } } }
  }
  async function poll() {
    if (!visible || !connected || statsBusy) return;
    statsBusy = true; const g = generation, revision = stateRevision;
    try {
      const [s, stream] = await Promise.all([request("GetStats"), request("GetStreamStatus")]);
      if (g !== generation) return;
      const number = v => Number.isFinite(v) && v >= 0 ? v : 0;
      const duration = number(stream.outputDuration), bytes = number(stream.outputBytes);
      const kbps = lastBytes && duration > lastBytes.duration && bytes >= lastBytes.bytes ? (bytes - lastBytes.bytes) * 8 / (duration - lastBytes.duration) : 0;
      lastBytes = { bytes, duration };
      if (revision === stateRevision) state.live = stream.outputActive === true;
      state.stats = { fps: number(s.activeFps), cpu: number(s.cpuUsage), droppedFrames: number(stream.outputSkippedFrames), streamDuration: duration / 1000, congestion: number(stream.outputCongestion), kbps, renderSkippedFrames: number(s.renderSkippedFrames), outputSkippedFrames: number(s.outputSkippedFrames) };
      notify();
    } catch { /* A missing stats response does not discard live event state. */ }
    finally { if (g === generation) statsBusy = false; }
  }
  function pollStart() { clearInterval(polling); if (visible && connected) { poll(); polling = setInterval(poll, pollMs); polling.unref(); } }
  return {
    configure({ host = "127.0.0.1", port = 4455, password: secret = "" }) {
      generation++; password = secret; connected = false; state = freshState(); scenes = []; inputs = []; sources = []; version = ""; error = ""; refreshing = false; refreshAgain = false; statsBusy = false; lastBytes = undefined; clearInterval(polling);
      rpc.start(`ws://${host.includes(":") ? `[${host}]` : host}:${port}`); notify();
    },
    status: () => structuredClone({ connected, version, scenes, inputs, sources, error }),
    state: () => structuredClone(state),
    setVisible(value) { if (visible !== value) { visible = value; pollStart(); } },
    request, refresh,
    async run(action) {
      const a = validateAction(action); if (a.type !== "obs") throw new Error("invalid_action");
      const types = { "stream-toggle": "ToggleStream", "stream-start": "StartStream", "stream-stop": "StopStream", "record-toggle": "ToggleRecord", "record-pause": "ToggleRecordPause", "replay-save": "SaveReplayBuffer", "virtualcam-toggle": "ToggleVirtualCam", "studio-transition": "TriggerStudioModeTransition" };
      if (a.op === "scene") return request("SetCurrentProgramScene", { sceneName: a.scene });
      if (a.op === "mute-toggle") return request("ToggleInputMute", { inputName: a.input });
      if (a.op === "chapter") return request("CreateRecordChapter", { chapterName: a.name });
      if (a.op === "source-toggle") {
        const { sceneItemId } = await request("GetSceneItemId", { sceneName: a.scene, sourceName: a.source });
        const { sceneItemEnabled } = await request("GetSceneItemEnabled", { sceneName: a.scene, sceneItemId });
        return request("SetSceneItemEnabled", { sceneName: a.scene, sceneItemId, sceneItemEnabled: !sceneItemEnabled });
      }
      return request(types[a.op]);
    },
    close() { generation++; clearInterval(polling); rpc.close(); connected = false; },
  };
}
