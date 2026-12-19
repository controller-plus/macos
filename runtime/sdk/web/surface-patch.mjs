import { normalizeSurface, validateSurfacePatch } from "../src/surface.mjs";

/** Merge display-only fields in place. Node/key identity and touch geometry never change. */
export function applySurfacePatch(surface, patch) {
  if (!surface || patch?.surface !== surface.id) return false;
  try { patch = validateSurfacePatch(patch); } catch { return false; }
  const merge = (target, changes) => { for (const [key,value] of Object.entries(changes || {})) { if (value === null) delete target[key]; else target[key] = value; } };
  const walk = node => {
    const changes = node.type === "lcd" && typeof node.id === "string" && Object.hasOwn(patch.parts || {}, node.id) && patch.parts[node.id];
    if (changes) {
      const next = { ...node }; merge(next, changes);
      const clean = normalizeSurface({ v: 1, id: surface.id, root: next }).root;
      for (const key of Object.keys(changes)) {
        if (changes[key] === null) delete node[key];
        else node[key] = clean[key];
      }
    }
    for (const key of node.keys || []) if (Object.hasOwn(patch.keys || {},key.id)) merge(key,patch.keys[key.id]);
    for (const child of node.children || []) walk(child);
  };
  walk(surface.root); return true;
}
