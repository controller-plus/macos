import { tr } from './locale.mjs';
// hello@controller.plus, in the rail, Settings, Connection details and Report a problem. The address is
// plain text and a blank mail link (no subject, no body, nothing filled in). Copy email puts the bare
// address on the clipboard, only when it is pressed. Where the clipboard is not allowed, the address is
// selected so the shortcut copies it. Nothing here is counted or sent.
export const CONTACT_EMAIL = "hello@controller.plus";
export const CONTACT_MAILTO = "mailto:" + CONTACT_EMAIL;

export function mountContact({ root = document, clipboard = () => globalThis.navigator?.clipboard, timers = globalThis, automated = () => !!globalThis.navigator?.webdriver } = {}) {
  const shortcut = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "") ? "⌘C" : "Ctrl+C";
  const said = new Map();
  function say(box, text, keep = false) {
    const line = box.querySelector(".contact-said");
    if (!line) return;
    line.textContent = text;
    timers.clearTimeout(said.get(box));
    if (!keep) said.set(box, timers.setTimeout(() => { line.textContent = ""; }, 4000));
  }
  function select(box) {
    const address = box.querySelector(".contact-mail"), range = root.createRange?.(), selection = root.getSelection?.();
    if (!address || !range || !selection) return false;
    range.selectNodeContents(address);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }
  async function copy(box) {
    try {
      const board = clipboard();
      if (!board?.writeText) throw new Error("no clipboard");
      await board.writeText(CONTACT_EMAIL);
      say(box, tr("Copied ") + CONTACT_EMAIL);
    } catch {
      say(box, select(box) ? tr("Selected. Press {0} to copy it.", shortcut()) : tr("Copy is not available here. The address is {0}", CONTACT_EMAIL), true);
    }
  }
  function onClick(event) {
    const key = event.target.closest?.("[data-copy-email]");
    if (key) { event.preventDefault(); const box = key.closest(".contact"); if (box) void copy(box); return; }
    const mail = event.target.closest?.(".contact .contact-mail");
    // A blank email to us. Automated browsers (tests, captures) never open a mail app.
    if (mail && automated()) { event.preventDefault(); say(mail.closest(".contact"), tr("Email is off in this test browser. Use Copy email.")); }
  }
  root.addEventListener("click", onClick);
  return { copy, stop() { root.removeEventListener("click", onClick); for (const t of said.values()) timers.clearTimeout(t); } };
}
