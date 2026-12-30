import { ProtocolError, validateInstruments, validateViewId, validateRemoteView, validateNotice, validatePlayerLabel, validatePlayerColor } from "./protocol.mjs";
import { normalizeSurface } from "./surface.mjs";
import { usableCockpit, usableMenu } from "./cockpit.mjs";

export function mergeInstruments(current, patch) {
  const next = { ...validateInstruments(current ?? {}) };
  for (const [key, value] of Object.entries(validateInstruments(patch))) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** The valid fields of a full view's instruments. Clients have always ignored what they do not
 * understand (an extra key, an rpm of 1.02), so a full view keeps the valid fields rather than
 * failing; patches through instruments() stay strict, so mistakes show while developing. */
export function usableInstruments(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kept = {};
  for (const [key, field] of Object.entries(value)) {
    try { Object.assign(kept, validateInstruments({ [key]: field })); } catch {}
  }
  return kept;
}

const VOLUME_BUTTONS = new Set(["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select", "menu.start"]);
const keyIds = node => node?.type === "keys" ? node.keys.map(key => key.id) : (node?.children || []).flatMap(keyIds);
/** The usable part of a view's `volumeKeys`: the buttons that a phone's volume buttons press too. A gamepad
 * or a Remote names buttons, a surface (here in its normalized form) the ids of its keys. A wrong name never
 * breaks a view. It is left out, and the button keeps changing the volume. */
export function usableVolumeKeys(volumeKeys, surface = null) {
  if (!volumeKeys || typeof volumeKeys !== "object" || Array.isArray(volumeKeys)) return null;
  const names = surface ? new Set(keyIds(surface.root)) : VOLUME_BUTTONS, kept = {};
  for (const key of ["up", "down"]) if (typeof volumeKeys[key] === "string" && names.has(volumeKeys[key])) kept[key] = volumeKeys[key];
  return kept.up || kept.down ? kept : null;
}
// Validate before JSON serialization, which would otherwise turn NaN into null.
export function privateView(view, options) {
  if (!view || typeof view !== "object" || Array.isArray(view) || typeof view.kind !== "string")
    throw Object.assign(new ProtocolError("invalid_view", "view.kind: Expected a private view kind."), { path: "view.kind" });
  if (view.id !== undefined) validateViewId(view.id);
  if (view.kind === "remote") validateRemoteView(view);
  if (view.notice !== undefined) validateNotice(view.notice);
  if (view.playerLabel !== undefined) validatePlayerLabel(view.playerLabel);
  if (view.playerColor !== undefined) validatePlayerColor(view.playerColor);
  if (view.kind === "gamepad" && view.instruments != null) {
    const instruments = usableInstruments(view.instruments);
    view = { ...view };
    if (instruments) view.instruments = instruments;
    else delete view.instruments;
  }
  // A game's own wheel and its open menu: what is wrong is left out, so a view never fails over a button.
  if (view.kind === "gamepad" && (view.cockpit !== undefined || view.menu !== undefined)) {
    const { cockpit, menu, ...rest } = view, buttons = usableCockpit(cockpit), list = usableMenu(menu);
    view = { ...rest, ...(buttons ? { cockpit: buttons } : {}), ...(list ? { menu: list } : {}) };
  }
  let surface = null;
  if (view.kind === "surface") {
    // Keep the caller's description (patches use its stable IDs), but reject every part the
    // renderer would silently drop. Tolerant normalization remains available to receivers.
    surface = normalizeSurface(view.surface, { ...options, strict: true });
    if (!surface)
      throw Object.assign(new ProtocolError("invalid_view", "surface.root: Expected a drawable part."), { path: "surface.root" });
  }
  if (view.volumeKeys !== undefined && ["gamepad", "remote", "surface"].includes(view.kind)) {
    const { volumeKeys, ...rest } = view, kept = usableVolumeKeys(volumeKeys, surface);
    view = kept ? { ...rest, volumeKeys: kept } : rest;
  }
  const raw = JSON.stringify(view);
  if (new TextEncoder().encode(raw).length > 14000) throw new RangeError("Private view exceeds the message budget.");
  return JSON.parse(raw);
}

/** At most one update every 50 ms per player, including the final trailing value. */
export class InstrumentUpdates {
  // Timers are called through arrows: a browser throws "Illegal invocation" when setTimeout runs as a method.
  constructor(send, { now = () => performance.now(), later = (fn, ms) => setTimeout(fn, ms), cancel = (timer) => clearTimeout(timer) } = {}) {
    this.send = send; this.now = now; this.later = later; this.cancel = cancel;
    this.entries = new Map();
  }
  update(id) {
    let entry = this.entries.get(id);
    if (!entry) this.entries.set(id, entry = { at: -Infinity, timer: null });
    const remaining = 50 - (this.now() - entry.at);
    if (remaining <= 0) {
      this.cancelPending(id);
      entry.at = this.now();
      if (this.send(id) === false) {
        entry.timer = this.later(() => { entry.timer = null; this.update(id); }, 50);
        entry.timer.unref?.();
      }
    } else if (entry.timer === null) {
      entry.timer = this.later(() => { entry.timer = null; this.update(id); }, Math.ceil(remaining));
      entry.timer.unref?.();
    }
  }
  cancelPending(id) {
    const entry = this.entries.get(id);
    if (entry?.timer != null) { this.cancel(entry.timer); entry.timer = null; }
  }
  forget(id) { this.cancelPending(id); this.entries.delete(id); }
  close() { for (const id of this.entries.keys()) this.forget(id); }
}
