import { PARTS, candidateLook, needsPro, validPart, cleanSavedLooks } from "../sdk/web/look-mix.mjs";
// These IDs are the existing phone settings wire, shared by the bridge and studio.
export { FINISHES, FREE_FINISHES, FINISH_SHELVES, finishName } from "../sdk/web/finish-catalogue.mjs";
import { FREE_FINISHES } from "../sdk/web/finish-catalogue.mjs";
export const isColourKey = id => /^(?:(?:custom|controller|shell|lcd|button|accent|background|text)-colou?r|colou?r-(?:controller|shell|lcd|buttons|accent|background|text))$/.test(id);
export function proSetting(id, value, rows = [], changes = {}) {
  if (PARTS.some(p => id === "look-" + p) && !validPart(id.slice(5),value)) return true;
  if (id === "finish" && typeof value === "string" && value.startsWith("saved-") && !cleanSavedLooks(rows.find(r=>r.id==="finish")?.looks).some(l=>l.id===value)) return true;
  if (PARTS.some(p => id === "look-" + p) || id === "finish" && (value === "mix" || value.startsWith("saved-"))) return needsPro(candidateLook(rows, {...changes, [id]:value}));
  if (isColourKey(id)) return true;
  if (id === "finish") return !FREE_FINISHES.has(value);
  if (["effects", "pixel-fx"].includes(id)) return !["off", "none", "0"].includes(value);
  if (["button-sound", "sound-pack"].includes(id)) return !["off", "click", "retro", "default"].includes(value);
  return false;
}
export function settingsKeys(value) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 64 || value.some(k => typeof k !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(k)) || new Set(value).size !== value.length) throw new Error("Invalid settings keys.");
  return [...value];
}
export function supportedSettings(rows, keys) {
  return (rows || []).filter(row => keys ? keys.includes(row.id) : true);
}

// Older native apps filter their settings report to choices they already permit. Preserve that
// contract on an encrypted direct link; it grants no desktop entitlement or unreported choice.
export function legacySettingAllowed(phone, id, value) {
  if (id.startsWith("look-") || id === "finish" && (value === "mix" || value.startsWith("saved-"))) return false;
  return phone.pro == null && phone.settingsKeys == null &&
    (phone.inApp || ["ios", "android"].includes(phone.app?.platform)) &&
    (phone.secure ?? phone.ws?.secure) && !(phone.remote ?? phone.ws?.remote) &&
    phone.settings?.some(row => row.id === id && (row.type === "color" ? /^#[a-f0-9]{6}$/i.test(value) : row.options.some(([v]) => v === value)));
}
