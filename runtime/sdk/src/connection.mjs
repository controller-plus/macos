const TRANSPORTS = new Set(["websocket", "webrtc", "native-udp", "native-tcp"]);
export function validateConnectionManifest(value) {
  if (
    !value ||
    value.v !== 1 ||
    !Array.isArray(value.routes) ||
    !value.routes.length ||
    value.routes.length > 12
  )
    throw new Error("Expected a version 1 connection manifest.");
  const ids = new Set();
  const routes = value.routes.map((r, index) => {
    if (
      !r ||
      typeof r.id !== "string" ||
      ids.has(r.id) ||
      !(
        TRANSPORTS.has(r.transport) ||
        /^x-[a-z0-9][a-z0-9.-]{1,30}$/.test(r.transport)
      ) ||
      typeof r.codec !== "string"
    )
      throw new Error("Invalid or duplicate connection route.");
    ids.add(r.id);
    if (r.endpoint) {
      const u = new URL(r.endpoint);
      if (
        u.username ||
        u.password ||
        !["ws:", "wss:", "http:", "https:", "udp:", "tcp:"].includes(u.protocol)
      )
        throw new Error("Invalid endpoint");
    }
    if (!["developer", "local", "peer", "relay"].includes(r.scope))
      throw new Error("A route must declare who hosts it.");
    if (r.scope === "relay" && value.policy?.allowOurRelay !== true)
      throw new Error("Relay route violates game policy.");
    return {
      ...r,
      priority: Number.isFinite(r.priority) ? r.priority : index,
      timeout: Math.min(15000, Math.max(500, r.timeout || 5000)),
    };
  });
  return {
    ...value,
    routes: routes.sort((a, b) => a.priority - b.priority),
    policy: { allowOurRelay: false, ...value.policy },
  };
}
export class TransportRegistry {
  constructor() {
    this.adapters = new Map();
    this.codecs = new Map();
    this.registerCodec("json-v1", {
      encode: (x) => JSON.stringify(x),
      decode: (x) => JSON.parse(x),
    });
  }
  register(name, adapter) {
    if (typeof adapter?.connect !== "function")
      throw new Error("A transport adapter needs connect().");
    this.adapters.set(name, adapter);
    return this;
  }
  registerCodec(name, codec) {
    if (
      typeof codec?.encode !== "function" ||
      typeof codec?.decode !== "function"
    )
      throw new Error("A codec needs encode/decode.");
    this.codecs.set(name, codec);
    return this;
  }
  async connect(manifest, options = {}) {
    const m = validateConnectionManifest(manifest),
      errors = [];
    for (const route of m.routes) {
      if (options.signal?.aborted) throw new Error("Connection cancelled.");
      const adapter = this.adapters.get(route.transport),
        codec = this.codecs.get(route.codec);
      if (!adapter || !codec) {
        errors.push({ route: route.id, reason: "unsupported_adapter" });
        continue;
      }
      if (
        globalThis.location?.protocol === "https:" &&
        /^ws:|^http:/.test(route.endpoint || "")
      ) {
        errors.push({ route: route.id, reason: "mixed_content" });
        continue;
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      let timer;
      try {
        const connection = await Promise.race([
          adapter.connect(route, {
            ...options,
            signal: controller.signal,
            codec,
          }),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("Route timed out."));
            }, route.timeout);
          }),
        ]);
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        return { connection, route, codec, attempts: errors };
      } catch (error) {
        clearTimeout(timer);
        controller.abort();
        options.signal?.removeEventListener("abort", abort);
        errors.push({ route: route.id, reason: error.message });
      }
    }
    throw Object.assign(new Error("No permitted connection route succeeded."), {
      attempts: errors,
    });
  }
}
export const websocketTransport = {
  connect(route, { signal, WebSocketImpl = globalThis.WebSocket } = {}) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocketImpl(route.endpoint);
      const cancel = () => {
        socket.close();
        reject(new Error("Connection cancelled."));
      };
      signal?.addEventListener("abort", cancel, { once: true });
      socket.addEventListener(
        "open",
        () => {
          signal?.removeEventListener("abort", cancel);
          resolve(socket);
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => reject(new Error("WebSocket connection failed.")),
        { once: true },
      );
    });
  },
};
// The game owns signaling and ICE servers. No vendor relay is inserted implicitly.
export const webRTCTransport = {
  async connect(
    route,
    {
      signal,
      signalOffer,
      RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
    } = {},
  ) {
    if (!signalOffer || !RTCPeerConnectionImpl)
      throw new Error("WebRTC signaling is unavailable.");
    const peer = new RTCPeerConnectionImpl({
        iceServers: route.iceServers || [],
        iceTransportPolicy: route.iceTransportPolicy || "all",
      }),
      channel = peer.createDataChannel("tap-input", {
        ordered: false,
        maxRetransmits: 0,
      });
    const close = () => {
      channel.close();
      peer.close();
    };
    signal?.addEventListener("abort", close, { once: true });
    try {
      await peer.setLocalDescription(await peer.createOffer());
      if (peer.iceGatheringState !== "complete")
        await new Promise((resolve, reject) => {
          const check = () => {
            if (peer.iceGatheringState === "complete") {
              peer.removeEventListener("icegatheringstatechange", check);
              resolve();
            }
          };
          peer.addEventListener("icegatheringstatechange", check);
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Cancelled")),
            { once: true },
          );
        });
      const answer = await signalOffer(route, peer.localDescription, {
        signal,
      });
      await peer.setRemoteDescription(answer);
      await new Promise((resolve, reject) => {
        channel.addEventListener("open", resolve, { once: true });
        channel.addEventListener(
          "error",
          () => reject(new Error("Data channel failed")),
          { once: true },
        );
        signal?.addEventListener(
          "abort",
          () => reject(new Error("Cancelled")),
          { once: true },
        );
      });
      return { peer, channel, send: (data) => channel.send(data), close };
    } catch (error) {
      close();
      throw error;
    }
  },
};
