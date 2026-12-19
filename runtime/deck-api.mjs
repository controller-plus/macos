import { validDeckId } from "./decks.mjs";
import { exact } from "./deck-settings.mjs";
import { MAX_SOUND_BYTES } from "./deck-sounds.mjs";
import { exportDeck, importDeck, streamingDeck, discordPreset } from "./deck-presets.mjs";

async function body(req, limit = 1048576) {
  if (!String(req.headers["content-type"]).startsWith("application/json")) throw new Error("json_required");
  let size = 0; const parts = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) { size += chunk.length; if (size > limit) throw new Error("too_large"); parts.push(chunk); }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new Error("invalid_json"); }
}
// Call only after the bridge's local-address, origin and owner-token checks.
export function createDeckAPI({ services, decks, platform, changed, json }) {
  return async (req, res, url) => {
    const route = url.pathname, method = req.method;
    const recognized = ["/api/obs", "/api/streamerbot", "/api/lights", "/api/sounds", "/api/decks/streaming", "/api/decks/import", "/api/decks/discord"].includes(route) || /^\/api\/decks\/[^/]+\/export$/.test(route);
    if (!recognized) return false;
    try {
      if (["/api/obs", "/api/streamerbot"].includes(route)) {
        const name = route.slice(5);
        if (method === "POST") await services.configure(name, await body(req, 8192));
        else if (method !== "GET") { json(res, 405, { error: "method_not_allowed" }); return true; }
        if (name === "streamerbot" && method === "GET") services.startStreamerBot();
        json(res, 200, { ...services[name].status(), saved: services.address?.(name) ?? null });
      } else if (route === "/api/lights" && method === "GET") json(res, 200, await services.lights.list());
      else if (route === "/api/lights" && method === "POST") json(res, 200, await services.addLight(await body(req, 8192)));
      else if (route === "/api/sounds" && method === "POST") {
        if (Number(req.headers["content-length"]) > MAX_SOUND_BYTES) throw new Error("sound_too_large");
        json(res, 201, await services.sounds.upload(req, req.headers["x-filename"] ?? req.headers.filename, req.headers["content-type"]));
      } else if (route === "/api/decks/streaming" && method === "POST") {
        const v = await body(req, 1024); exact(v, []);
        const status = services.obs.status(); if (!status.connected) throw new Error("obs_disconnected");
        await services.obs.refresh();
        const deck = await decks.save(streamingDeck(services.obs.status())); changed(deck); json(res, 200, deck);
      } else if (route === "/api/decks/import" && method === "POST") {
        const deck = await decks.save(importDeck(await body(req)), { source: "import" }); changed(deck); json(res, 200, deck);
      } else if (route === "/api/decks/discord" && method === "POST") {
        const v = await body(req, 1024); exact(v, ["op"]);
        // Free keys come from the saved decks only (the editor saves before asking), so keys
        // that were never kept do not use the F13-F20 range up.
        json(res, 200, discordPreset(decks.list(), v.op, platform, new Set()));
      } else if (route.endsWith("/export") && method === "GET") {
        const id = route.split("/")[3], deck = validDeckId(id) && decks.get(id);
        if (!deck) json(res, 404, { error: "not_found" });
        else { res.setHeader("Content-Disposition", `attachment; filename="controller-plus-${id}.json"`); json(res, 200, exportDeck(deck)); }
      } else json(res, 405, { error: "method_not_allowed" });
    } catch (e) {
      const status = ["sound_too_large", "too_large"].includes(e.message) ? 413 : e.message === "json_required" || e.message === "invalid_audio" ? 415 : e.message === "obs_disconnected" ? 409 : e.code ? 500 : 400;
      const errors = ["sound_too_large", "too_large", "json_required", "invalid_audio", "invalid_json", "obs_disconnected", "state_directory_required", "discord_hotkeys_exhausted"];
      // Drain without retaining bytes so the client can receive the error even while uploading.
      req.resume();
      json(res, status, { error: errors.includes(e.message) ? e.message : status === 500 ? "deck_save_failed" : "invalid_request" });
    }
    return true;
  };
}
