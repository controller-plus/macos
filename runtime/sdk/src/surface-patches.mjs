import { InstrumentUpdates } from "./instruments.mjs";
import { validateSurfacePatch } from "./surface.mjs";

/** Whether a phone accepted surface patches; one that did not gets the whole view instead. */
export function supportsSurfacePatch(features) {
  return features?.has?.("surface-patch") ?? features?.includes?.("surface-patch") ?? false;
}

/** Last write wins for each field, including null clears. Different surfaces never mix. */
export function combineSurfacePatches(previous, patch) {
  const next = validateSurfacePatch(patch);
  return validateSurfacePatch(mergeFields(previous, next));
}

function mergeFields(previous, next) {
  if (!previous || previous.surface !== next.surface) return next;
  for (const group of ["parts", "keys"]) {
    const fields = new Map(Object.entries(previous[group] || {}));
    for (const [id, value] of Object.entries(next[group] || {})) fields.set(id, { ...fields.get(id), ...value });
    if (fields.size) next[group] = Object.fromEntries(fields);
  }
  return next;
}

// Clears can be larger than the saved view. Pack the union by target instead of requiring
// the entire coalesced update to fit one frame. Every packet keeps the protocol's budget.
function packets(patch) {
  const result = [];
  let packet = { surface: patch.surface };
  for (const group of ["parts", "keys"]) for (const [id, fields] of Object.entries(patch[group] || {})) {
    const candidate = { ...packet, [group]: { ...packet[group], [id]: fields } };
    try { validateSurfacePatch(candidate); packet = candidate; }
    catch (error) {
      if (error.code !== "invalid_surface_patch") throw error;
      result.push(validateSurfacePatch(packet));
      packet = validateSurfacePatch({ surface: patch.surface, [group]: { [id]: fields } });
    }
  }
  result.push(validateSurfacePatch(packet));
  return result;
}

export class SurfacePatchUpdates {
  constructor(send, options) {
    this.pending = new Map();
    this.queue = new InstrumentUpdates(id => {
      const list = this.pending.get(id), patch = list?.shift();
      if (!list?.length) this.pending.delete(id);
      if (patch && send(id, patch) === false) {
        this.pending.set(id, [patch, ...(this.pending.get(id) || [])]);
        return false;
      }
      if (this.pending.has(id)) this.queue.update(id);
    }, options);
  }
  update(id, patch, commit = () => {}) {
    const next = validateSurfacePatch(patch);
    let combined = null;
    for (const previous of this.pending.get(id) || []) combined = mergeFields(combined, structuredClone(previous));
    const prepared = packets(mergeFields(combined, next));
    // All preparation that can reject a patch finishes before the caller changes its view.
    commit();
    this.pending.set(id, prepared);
    this.queue.update(id);
  }
  cancelPending(id) { this.pending.delete(id); this.queue.cancelPending(id); }
  forget(id) { this.pending.delete(id); this.queue.forget(id); }
  close() { this.pending.clear(); this.queue.close(); }
}
