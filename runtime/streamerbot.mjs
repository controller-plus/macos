import { createDeckSocket } from "./deck-socket.mjs";
import { obsAuthentication } from "./obs.mjs";

export function createStreamerBot({ onChange = () => {}, retryMin, retryMax, timeout } = {}) {
  let connected = false, actions = [], password = "", helloTimer, authenticating = false, generation = 0;
  const request = (name, data = {}) => rpc.request(id => ({ request: name, id, ...data }));
  async function identify(auth) {
    if (authenticating || connected) return;
    authenticating = true; const g = generation;
    try {
      if (auth) await request("Authenticate", { authentication: obsAuthentication(password, auth.salt, auth.challenge) });
      const reply = await request("GetActions");
      if (g !== generation) return;
      actions = (reply.actions ?? []).filter(a => typeof a.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(a.id) && typeof a.name === "string" && a.name.length <= 256 && !/\p{C}/u.test(a.name)).slice(0, 2048).map(a => ({ id: a.id, name: a.name, group: typeof a.group === "string" ? a.group.slice(0, 256) : "" }));
      rpc.ready(); connected = true; onChange();
    } catch { if (g === generation) { connected = false; onChange(); } }
    finally { if (g === generation) authenticating = false; }
  }
  const rpc = createDeckSocket({ retryMin, retryMax, timeout,
    onOpen() { helloTimer = setTimeout(() => identify(null), 300); helloTimer.unref(); },
    onClose() { generation++; clearTimeout(helloTimer); connected = false; authenticating = false; onChange(); },
    onFrame(f) {
      if (f.event?.type === "Hello" || f.request === "Hello") { clearTimeout(helloTimer); identify(f.data?.authentication ?? f.authentication); }
      else if (typeof f.id === "string") rpc.reply(f.id, f, f.status !== "ok");
    },
  });
  return {
    configure({ host = "127.0.0.1", port = 8080, password: secret = "" } = {}) { generation++; clearTimeout(helloTimer); connected = false; authenticating = false; actions = []; password = secret; rpc.start(`ws://${host.includes(":") ? `[${host}]` : host}:${port}`); },
    status: () => structuredClone({ connected, actions }),
    async run(a) { if (!connected) throw new Error("streamerbot_disconnected"); return request("DoAction", { action: { id: a.action } }); },
    close() { generation++; clearTimeout(helloTimer); rpc.close(); connected = false; },
  };
}
