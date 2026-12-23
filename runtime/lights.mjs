import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { exact, validHost } from "./deck-settings.mjs";

function collect(file, args, ms = 1800) {
  return new Promise(resolve => {
    const child = spawn(file, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); let output = "", done = false;
    const end = () => { if (done) return; done = true; clearTimeout(timer); child.kill(); resolve(output); };
    const timer = setTimeout(end, ms); timer.unref(); child.on("error", end); child.on("close", end);
    child.stdout.on("data", b => { output += b; if (output.length > 65536) end(); });
  });
}
// avahi-browse writes a space or any other byte of a name that is not a letter, a digit, _ or - as a backslash and three decimal digits.
const plainName = name => Buffer.from(name.replace(/\\(\d{3}|.)/g, (_, c) => String.fromCharCode(c.length === 3 ? Number(c) & 255 : c.charCodeAt(0))), "latin1").toString("utf8");
export async function discoverLights({ platform = process.platform, command = collect } = {}) {
  if (platform === "linux") {
    const raw = await command("avahi-browse", ["-rtp", "_elg._tcp"]);
    return raw.split("\n").filter(l => l.startsWith("=;")).map(l => l.split(";")).filter(p => validHost(p[7]) && Number(p[8]) > 0 && Number(p[8]) <= 65535).slice(0, 32).map(p => ({ name: plainName(p[3]).slice(0, 64), host: p[7], port: Number(p[8]) }));
  }
  if (platform !== "darwin") return [];
  const raw = await command("dns-sd", ["-B", "_elg._tcp", "local."]);
  const names = [...new Set(raw.split("\n").map(l => /\bAdd\b.*?_elg\._tcp\.?\s+(.+)$/.exec(l)?.[1]?.trim()).filter(Boolean))].slice(0, 32);
  const found = [];
  for (let i = 0; i < names.length; i += 8) await Promise.all(names.slice(i, i + 8).map(async name => {
    const answer = await command("dns-sd", ["-L", name, "_elg._tcp", "local."]);
    const match = /can be reached at ([A-Za-z0-9.-]+):(\d+)/.exec(answer), host = match?.[1].replace(/\.$/, ""), port = Number(match?.[2]);
    if (validHost(host) && port > 0 && port <= 65535) found.push({ name: name.slice(0, 64), host, port });
  }));
  return found;
}
export function lightHTTP(device, data) {
  return new Promise((resolve, reject) => {
    const body = data ? JSON.stringify(data) : null;
    const req = http.request({ hostname: device.host, port: device.port, path: "/elgato/lights", method: body ? "PUT" : "GET", timeout: 2500, ...(body ? { headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } } : {}) }, res => {
      let raw = "";
      res.on("data", b => { raw += b; if (raw.length > 65536) req.destroy(new Error("light_response_limit")); });
      res.on("end", () => { try { if (res.statusCode !== 200) throw new Error(); const r = JSON.parse(raw); if (!Array.isArray(r.lights) || !r.lights.length || r.lights.length > 16) throw new Error(); resolve(r); } catch { reject(new Error("light_unavailable")); } });
      res.on("error", () => reject(new Error("light_unavailable")));
    });
    req.on("timeout", () => req.destroy()); req.on("error", () => reject(new Error("light_unavailable"))); req.end(body);
  });
}
export function createLights({ discover = discoverLights, request = lightHTTP, onChange = () => {} } = {}) {
  const devices = new Map(); let discovery;
  function register(value) {
    exact(value, ["host"], ["port", "name"]);
    if (!validHost(value.host) || value.port !== undefined && (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535) || value.name !== undefined && (typeof value.name !== "string" || value.name.length > 64 || /\p{C}/u.test(value.name))) throw new Error("invalid_light");
    const port = value.port ?? 9123, id = crypto.createHash("sha256").update(`${value.host.toLowerCase()}:${port}`).digest("hex").slice(0, 24);
    if (!devices.has(id) && devices.size >= 32) throw new Error("light_limit");
    const device = { id, name: value.name || value.host, host: value.host, port };
    devices.set(id, device); return { ...device };
  }
  return {
    register,
    async list({ scan = true } = {}) {
      if (scan) {
        discovery ??= Promise.resolve().then(discover).then(list => { for (const d of list.slice(0, 32)) { try { register(d); } catch {} } }).finally(() => { discovery = null; });
        await discovery;
      }
      return Promise.all([...devices.values()].map(async d => { try { const r = await request(d); return { ...d, connected: true, on: r.lights[0].on === 1, brightness: r.lights[0].brightness }; } catch { return { ...d, connected: false }; } }));
    },
    async run(a) {
      if (!devices.has(a.device)) await this.list();
      const d = devices.get(a.device); if (!d) throw new Error("light_not_found");
      const current = await request(d), lights = current.lights.map(l => ({ ...l, ...(a.op === "brightness" ? { brightness: a.value } : { on: a.op === "toggle" ? (l.on ? 0 : 1) : a.op === "on" ? 1 : 0 }) }));
      await request(d, { numberOfLights: lights.length, lights }); onChange();
    },
    close() {},
  };
}
