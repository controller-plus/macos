/** The looks a big button beside a pedal can have. `plain` is the player's own finish. */
export const COCKPIT_LOOKS = Object.freeze(["plain", "boost", "tire", "fire"]);
/** The buttons a game may put there. The triggers are the pedals, START has its own key, the arrows belong to
 *  menus, and a stick's click has no key on the Wheel or in Flight. */
export const COCKPIT_BUTTONS = Object.freeze(["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "menu.select"]);
const words = (value, most) => typeof value === "string" && !/[\p{Cc}\p{Cf}]/u.test(value) && value.trim() && [...value.trim()].length <= most ? value.trim() : null;
const level = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

function cockpitButton(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !COCKPIT_BUTTONS.includes(value.button)) return null;
  const label = words(value.label, 10);
  if (!label) return null;
  const button = { button: value.button, label, look: COCKPIT_LOOKS.includes(value.look) ? value.look : "plain" };
  if (level(value.needs) && value.needs > 0) button.needs = value.needs;
  return button;
}
/** The usable part of a view's `cockpit`: the one or two buttons a game has beside each pedal of the
 *  Wheel, or beside the throttle and under the right thumb in Flight. The first on a side is the main
 *  one. A wrong button is left out and never breaks a view; without a usable one the answer is null
 *  and the phone shows the regular controls. */
export function usableCockpit(cockpit) {
  if (!cockpit || typeof cockpit !== "object" || Array.isArray(cockpit)) return null;
  const used = new Set(), side = value => {
    const kept = [];
    for (const item of Array.isArray(value) ? value : [value]) {
      const button = cockpitButton(item);
      if (!button || used.has(button.button) || kept.length === 2) continue;
      used.add(button.button); kept.push(button);
    }
    return kept;
  };
  const left = side(cockpit.left), right = side(cockpit.right);
  return left.length || right.length ? { left, right } : null;
}

/** The usable part of a view's `menu`: the list a game has open now, shown on the phone's menu pad with
 *  arrows, a check key and a back key. The game owns the list and the chosen row (`at`). */
export function usableMenu(menu) {
  if (!menu || typeof menu !== "object" || Array.isArray(menu) || !Array.isArray(menu.rows)) return null;
  const rows = [];
  for (const row of menu.rows.slice(0, 12)) {
    const label = words(typeof row === "string" ? row : row?.label, 28);
    if (!label) return null; // a hole would shift the rows a tap names
    const value = words(row?.value, 14), help = words(row?.help, 90);
    rows.push({ label, ...(value ? { value } : {}), ...(help ? { help } : {}) });
  }
  if (!rows.length) return null;
  const at = Number.isInteger(menu.at) ? Math.max(0, Math.min(rows.length - 1, menu.at)) : 0;
  return { title: words(menu.title, 20) || "Menu", rows, at };
}

/** How full the ring round each big button is: `{ "face.south": 0.4 }`, 0 to 1. */
export function validCharge(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 4 && entries.every(([id, v]) => COCKPIT_BUTTONS.includes(id) && level(v));
}
