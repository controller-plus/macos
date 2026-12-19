import assert from "node:assert/strict";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
export const pause = ms => new Promise(r => setTimeout(r, ms));
export async function until(check, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await pause(10); } assert.fail("Expected event did not arrive"); }
export async function fakeOBS(t, port, { password = "test-only-password", authenticate = true } = {}) {
  const server = new WebSocketServer({ host: "127.0.0.1", port }); await new Promise(r => server.once("listening", r));
  const requests = [], identifications = [], sockets = new Set(); let connections = 0, duration = 123000, bytes = 100000;
  const hash = v => crypto.createHash("sha256").update(v).digest("base64");
  server.on("connection", ws => {
    connections++; sockets.add(ws); ws.on("error", () => {}); ws.on("close", () => sockets.delete(ws));
    const salt = "fixture-salt", challenge = "fixture-challenge";
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: "5.6.0", rpcVersion: 1, ...(authenticate ? { authentication: { salt, challenge } } : {}) } }));
    let identified = false;
    ws.on("message", raw => {
      const f = JSON.parse(raw);
      if (f.op === 1) {
        identifications.push(f.d);
        if (authenticate && f.d.authentication !== hash(hash(password + salt) + challenge)) return ws.close(4009);
        identified = true; ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } })); return;
      }
      if (!identified) return ws.close(4003);
      requests.push(f.d); let responseData = {};
      const { requestType } = f.d;
      if (requestType === "GetSceneList") responseData = { currentProgramSceneName: "Game", scenes: [{ sceneName: "Game" }, { sceneName: "BRB" }] };
      if (requestType === "GetInputList") responseData = { inputs: [{ inputName: "Microphone" }, { inputName: "Music" }] };
      if (requestType === "GetSceneItemList") responseData = { sceneItems: [{ sourceName: "Camera", sceneItemId: 7, sceneItemEnabled: true }] };
      if (requestType === "GetInputMute") responseData = { inputMuted: false };
      if (requestType === "GetStreamStatus") { duration += 2000; bytes += 100000; responseData = { outputActive: true, outputDuration: duration, outputBytes: bytes, outputSkippedFrames: 3, outputCongestion: .2 }; }
      if (requestType === "GetRecordStatus") responseData = { outputActive: true, outputPaused: false };
      if (requestType === "GetReplayBufferStatus") responseData = { outputActive: true };
      if (requestType === "GetStats") responseData = { activeFps: 60, cpuUsage: 12.5, renderSkippedFrames: 2, outputSkippedFrames: 1 };
      if (requestType === "GetSceneItemId") responseData = { sceneItemId: 7 };
      if (requestType === "GetSceneItemEnabled") responseData = { sceneItemEnabled: true };
      ws.send(JSON.stringify({ op: 7, d: { requestType, requestId: f.d.requestId, requestStatus: { result: requestType !== "FixtureFailure", code: 100 }, responseData } }));
    });
  });
  t.after(async () => { for (const ws of sockets) ws.terminate(); await new Promise(r => server.close(r)); });
  return { server, requests, identifications, sockets, get connections() { return connections; }, event(eventType, eventData) { for (const ws of sockets) ws.send(JSON.stringify({ op: 5, d: { eventType, eventData } })); }, disconnect() { for (const ws of sockets) ws.terminate(); } };
}
