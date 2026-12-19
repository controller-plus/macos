import { createOBS } from "./obs.mjs";
import { createStreamerBot } from "./streamerbot.mjs";
import { createLights } from "./lights.mjs";
import { createSounds } from "./deck-sounds.mjs";
import { createSecretStore, privateJSON, readPrivateJSON } from "./deck-secrets.mjs";
import { connectionSettings, exact } from "./deck-settings.mjs";

export function createDeckServices({ directory, platform = process.platform, onChange = () => {}, secrets = createSecretStore({ directory, platform }), obsOptions = {}, streamerbotOptions = {}, lightOptions = {} } = {}) {
  const obs = createOBS({ ...obsOptions, onChange }), streamerbot = createStreamerBot({ ...streamerbotOptions, onChange }), lights = createLights({ ...lightOptions, onChange }), sounds = createSounds({ directory });
  let settings = { version: 1, lights: [] }, pending = Promise.resolve(), botStarted = false, closed = false;
  const save = next => directory ? privateJSON(directory, "deck-connections.json", next) : Promise.reject(new Error("state_directory_required"));
  function serial(task) { const p = pending.then(task); pending = p.catch(() => {}); return p; }
  return {
    obs, streamerbot, lights, sounds,
    async initialize() {
      if (!directory) return;
      try {
        const saved = await readPrivateJSON(directory, "deck-connections.json"); exact(saved, ["version", "lights"], ["obs", "streamerbot"]);
        if (saved.version !== 1 || !Array.isArray(saved.lights) || saved.lights.length > 32) throw new Error("invalid_settings");
        for (const name of ["obs", "streamerbot"]) if (saved[name]) {
          exact(saved[name], ["host", "port", "credential"]);
          if (!["none", "keychain", "secret-tool", "dpapi", "file"].includes(saved[name].credential)) throw new Error("invalid_settings");
          connectionSettings({ host: saved[name].host, port: saved[name].port, password: "" });
        }
        settings = saved;
        for (const value of settings.lights) lights.register(value);
        for (const name of ["obs", "streamerbot"]) if (settings[name]) {
          try { const password = await secrets.read(name, settings[name].credential); if (closed) return; const c = connectionSettings({ host: settings[name].host, port: settings[name].port, password }); (name === "obs" ? obs : streamerbot).configure(c); if (name === "streamerbot") botStarted = true; } catch { /* Owner can replace an unavailable credential. */ }
        }
      } catch (e) { if (e.code !== "ENOENT") onChange(); }
    },
    configure(name, value) {
      if (!["obs", "streamerbot"].includes(name)) throw new Error("invalid_settings");
      const c = connectionSettings(value);
      return serial(async () => {
        // No password: keep the saved one. An empty password clears it.
        const previous = settings[name]?.credential;
        let credential = previous ?? "none", password = "";
        if (c.password === undefined) password = await secrets.read(name, credential).catch(() => "");
        else { credential = await secrets.save(name, c.password, previous); password = c.password; }
        const next = { ...settings, [name]: { host: c.host, port: c.port, credential } };
        await save(next); settings = next;
        if (!closed) (name === "obs" ? obs : streamerbot).configure({ host: c.host, port: c.port, password });
        if (name === "streamerbot") botStarted = true;
      });
    },
    startStreamerBot() { if (!botStarted && !closed) { botStarted = true; streamerbot.configure(); } },
    /** Where the owner pointed OBS or Streamer.bot (never the password), for the editor's form. */
    address(name) { const v = settings[name]; return v ? { host: v.host, port: v.port, hasPassword: v.credential !== "none" } : null; },
    addLight(value) {
      return serial(async () => {
        const d = lights.register(value), entry = { host: d.host, port: d.port, name: d.name };
        const next = { ...settings, lights: [...settings.lights.filter(l => l.host !== d.host || (l.port ?? 9123) !== d.port), entry] };
        await save(next); settings = next; return d;
      });
    },
    async close() { closed = true; obs.close(); streamerbot.close(); lights.close(); await pending; },
  };
}
