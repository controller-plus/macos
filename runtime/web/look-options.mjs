import { lookFromRows } from "../sdk/web/look-mix.mjs";
import { CLASSIC_LABELS, STANDARD_LABELS } from "../sdk/src/controls.mjs";
import { SHAPE_LABELS, shapeLabels } from "../sdk/web/face-shapes.mjs";
import { padLayout, padTargets } from "../sdk/web/gamepad-layout.mjs";
import { tr } from "./locale.mjs";

export function previewLabels(labels = "auto", view = {}, mode = "gamepad") {
  const faces = ["face.south", "face.east", "face.west", "face.north"];
  // The phone's own rule (qa/studio-one-page/CONTRACT.md): its choice, or for "auto" what the
  // computer suggests; letters the computer sends say what each button sends, and with shapes
  // shown A B X Y are drawn as their shapes.
  const set = labels === "auto" ? (["classic", "playstation"].includes(view.labels) ? view.labels : "standard") : labels;
  const given = faces.every(id => /^[A-Z0-9][A-Z0-9 -]{0,7}$/.test(view.faceLabels?.[id] || "")) ? view.faceLabels : null;
  if (given) return set === "playstation" ? shapeLabels(given) : given;
  const names = set === "playstation" ? SHAPE_LABELS : set === "classic" ? CLASSIC_LABELS : STANDARD_LABELS;
  // The flight stick's big key says FIRE until the computer names it, as on the phone.
  return mode === "flight" ? { ...names, "face.south": tr("FIRE") } : names;
}

export function previewLayout({ finish = "classic", layout = "auto", mode = "gamepad", view = {}, parts = null } = {}) {
  const compact = layout === "compact" || layout === "auto" && view.layout === "compact";
  const complete = !compact && (mode === "dual-stick" || mode === "dual" || (layout === "auto" ? view.completeControls !== false || ["classic_dual", "indigo", "crystal"].includes(finish) : layout === "full"));
  // A controller built from parts (gamepad-parts.mjs) is drawn from them; a named combination is
  // the built-in layout itself.
  return { complete, twoButtons: !complete && layout === "two", analog: !complete && layout === "stick", parts: compact ? null : parts,
    compact: compact ? { move: "dpad", buttons: [{ id: "face.south", label: "A" }, { id: "face.east", label: "B" }], start: true, ...view } : null };
}

export function previewPadLayout(options, screen) {
  const l = padLayout({ ...previewLayout(options), triggerStyle: options.triggers, screen });
  // The phone supports Off; the SDK browser currently normalizes it to Inner.
  // Adapt the preview's layout object without changing the vendored SDK.
  if (options.triggers === "off") { l.triggerStyle = "off"; l.triggers = false; }
  return l;
}
export const previewPadTargets = l => padTargets(l).filter(t => t.kind !== "dpad" &&
  (l.triggerStyle !== "off" || !t.id.startsWith("trigger.")));

export function phonePreview(phone) {
  const value = id => phone.settings?.find(row => row.id === id)?.value;
  return { ...(phone.settings?.some(r=>r.id==="look-body")?{look:lookFromRows(phone.settings)}:{}), mode: value("mode") || "gamepad", finish: value("finish") || "classic", layout: value("layout") || "auto",
    triggers: value("triggers") || "inner", effects: value("effects") !== "off", labels: value("labels") || "auto",
    colour: value("controller-color") || value("controller-colour") || value("shell-color"), lcdColour: value("lcd-color") || value("lcd-colour"),
    pixelFX: value("pixel-fx") || "off", hand: value("remote-hand") || "right",
    remoteButtons: value("remote-buttons") ?? "2", remoteStick: value("remote-stick") === "on",
    view: phone.previewView || { labels: "standard", completeControls: true } };
}
