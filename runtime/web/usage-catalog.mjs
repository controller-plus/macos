// What the desktop app may count, as fixed words. Every event property is checked against these
// lists before it is queued: nothing is ever taken from a name (phone, profile, deck, page or
// computer), a key, a typed text, a path, an address, a pairing or a token. The runtime and the
// studio share this file, so a word the studio sends that is not listed here is dropped.

export const OS = Object.freeze(["mac", "windows", "linux", "other"]);
// How a phone reached this computer (bridge state "route").
export const ROUTES = Object.freeze(["local", "lan", "p2p", "turn", "relay"]);
// Which Controller+ the phone runs.
export const APPS = Object.freeze(["ios", "android", "web", "other"]);
// What a phone is on this computer.
export const MODES = Object.freeze(["gamepad", "trackpad", "keyboard", "deck"]);
// A phone's own settings the studio can change, by the row id the phone reports (the iPhone
// and Android apps' settings rows); the value chosen is not sent.
export const PHONE_SETTINGS = Object.freeze(["mode", "layout", "triggers", "finish", "effects", "pixel-fx", "button-sound", "button-haptics", "game-rumble", "game-sounds",
  "labels", "steering", "wheel-turn", "flying", "pitch", "sensitivity", "smoothing", "dead-zone", "hand", "buttons", "stick", "remote-motion",
  "look-body", "look-buttons", "look-screen", "look-effect", "controller-color", "lcd-color"]);
// Deck button kinds, counted when a phone presses one (never the keys, text or target).
export const DECK_ACTIONS = Object.freeze(["hotkey", "text", "media", "volume", "mic", "open", "steam", "page", "counter", "timer", "multi", "sound", "obs", "streamerbot", "light"]);

export const FEATURES = Object.freeze({
  // Phones joining and leaving this computer.
  phones: Object.freeze(["let-in", "remove", "forget", "new-code", "ask-new-on", "ask-new-off", "allow-mouse", "deny-mouse", "allow-layout", "away-code", "try-without-phone", "qr-enlarge"]),
  // Profiles of every kind (the Controller's buttons, Trackpad, Keyboard, Deck). Profiles that
  // switch by game: a game linked (from the apps, from Steam, or the one in front) or unlinked,
  // a switch to a game's profile and back (at most once a minute each), and a profile chosen by
  // hand while a game's profile was in use. Never which game.
  profiles: Object.freeze(["choose", "edit", "edit-keys", "edit-gamepad", "copy", "rename", "delete", "reset", "import", "give", "follow-app", "default", "page",
    "game-link-app", "game-link-steam", "game-link-front", "game-unlink", "game-switch", "game-return", "game-keep"]),
  // A phone's own setting changed from the studio (row id only).
  settings: PHONE_SETTINGS,
  // Mix and match in the Look studio (these carry the four catalog part ids).
  look: Object.freeze(["mix-preview", "mix-set", "surprise", "saved"]),
  // Get Pro opened on a phone from the studio.
  pro: Object.freeze(["open"]),
  // Deck buttons pressed on a phone, and deck edits.
  deck: Object.freeze([...DECK_ACTIONS.map((a) => "press-" + a), "save", "delete"]),
  // The game in the studio.
  play: Object.freeze(["open", "restart", "close"]),
  // Computer setup the studio offers.
  setup: Object.freeze(["accessibility-open", "accessibility-fix", "install-driver"]),
  updates: Object.freeze(["check", "install"]),
  // Connection details and Report a problem.
  support: Object.freeze(["details-open", "details-copy", "report-open", "report-copy", "report-email"]),
  // Sharing usage data was turned on again (turning it off is never reported).
  usage: Object.freeze(["on"]),
});

export const knownFeature = (area, action) => typeof area === "string" && typeof action === "string" && Object.hasOwn(FEATURES, area) && FEATURES[area].includes(action);
export const oneOf = (value, list, fallback = null) => list.includes(value) ? value : fallback;
