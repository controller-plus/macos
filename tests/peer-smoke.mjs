// Loads the built peer addon the way the packaged app does (process.dlopen) and opens a real
// peer link between two PeerLinks in this process: offer -> answer, both data channels open,
// wire-format input crosses the unreliable channel, JSON control crosses the reliable one.
// Usage: node tests/peer-smoke.mjs [path/to/peer.node]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PeerLink } from "../runtime/sdk/src/peer.mjs";
import { encodeInput, decodeInput } from "../runtime/sdk/src/wire.mjs";
import { nodePeerConnection } from "../runtime/sdk/adapters/node-peer.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const arch = process.arch === "arm64" ? "arm64" : "x64";
const file = path.resolve(process.argv[2] || path.join(here, `../build/peer/darwin-${arch}/peer.node`));
const addon = { exports: {} };
process.dlopen(addon, file);
const RTCPeerConnection = nodePeerConnection(addon.exports, { log: "Error" });

const deadline = setTimeout(() => {
  console.error("peer smoke: timed out");
  process.exit(1);
}, 15000);
let answer;
const opened = new Set();
const done = new Promise((resolve, reject) => {
  const check = (who, state) => {
    if (state === "failed") reject(new Error(who + " failed"));
    if (state === "open") opened.add(who);
    if (opened.size === 2) resolve();
  };
  const offer = new PeerLink({
    role: "offer",
    RTCPeerConnectionImpl: RTCPeerConnection,
    signal: (data) => setImmediate(() => answer.receive(data)),
    onState: (state) => check("offer", state),
  });
  answer = new PeerLink({
    role: "answer",
    RTCPeerConnectionImpl: RTCPeerConnection,
    signal: (data) => setImmediate(() => offer.receive(data)),
    onState: (state) => check("answer", state),
  });
  globalThis.links = { offer, answer };
  offer.start().catch(reject);
});
await done;
const { offer } = globalThis.links;
const received = new Promise((resolve) => {
  answer.onInput = (bytes) => resolve(decodeInput(bytes));
});
const control = new Promise((resolve) => {
  offer.onControl = (frame) => resolve(frame);
});
const input = { axes: [0.5, -1, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0)) };
offer.sendInput(encodeInput(input, 7));
answer.sendControl({ type: "feedback", mode: "cue", cue: "ui.confirm" });
const [got, frame] = await Promise.all([received, control]);
const route = await answer.refreshRoute();
if (got.seq !== 7 || got.input.buttons[0] !== 1 || Math.abs(got.input.axes[0] - 0.5) > 0.01) throw new Error("input did not survive the link");
if (frame.type !== "feedback") throw new Error("control frame did not survive the link");
if (route?.route !== "lan") throw new Error("expected a local route, got " + JSON.stringify(route));
offer.close(false);
answer.close(false);
clearTimeout(deadline);
RTCPeerConnection.cleanup();
console.log(JSON.stringify({ type: "peer-smoke", ok: true, route: route.route, local: route.local?.type, remote: route.remote?.type }));
