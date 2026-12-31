import { tr } from './locale.mjs';
export const PRO_ACTIONS = new Set(["obs", "streamerbot", "light", "sound", "counter", "timer", "multi"]);
export const actionNeedsPro = action => PRO_ACTIONS.has(action?.type);

export function proPhoneReason(phone) {
  if (!phone) return tr("Connect a phone with the Controller+ app to get Pro.");
  if (!phone.inApp) return tr("Get Pro in the Controller+ app for iPhone or Android. Browser phones cannot open the store.");
  if (phone.pro === null || phone.pro === undefined) return tr("Update Controller+ on this phone to open Pro from here.");
  if (!phone.connected || phone.approved === false) return tr("Connect this phone and let it in first.");
  if (phone.remote && !phone.canOpenPro) return tr("Connect this phone directly on this Wi-Fi to open Pro from here.");
  return "";
}
