// The deck's key shelf and its ready-made pages. Every action is described once here, as the key
// it makes (name, label, icon, colour, what it does on each computer). The runtime builds the
// starter decks from it and the studio draws its shelf from it, so a key picked from the shelf is
// exactly the key a starter page has. Pure data: imported by Node and by the browser.

/** Computers by the name decks use for them. */
export const OS = { darwin: "mac", win32: "windows", linux: "linux" };
export const osOf = (platform = "darwin") => OS[platform] || (["mac", "windows", "linux"].includes(platform) ? platform : "linux");

/**
 * Icons the deck uses that older phones cannot draw, and what they draw instead: the nearest old
 * icon where one says the same thing, otherwise nothing, so the key's name fills the glass in
 * large letters (a wrong picture is worse than a big word). A phone that announces
 * `surface-icons-2` draws the new ones (see qa/deck-redo/ICONS-CONTRACT.md).
 */
export const ICON_FALLBACKS = Object.freeze({
  search: null, screenshot: null, copy: null, paste: null, cut: null, save: "down", folder: null,
  windows: null, desktop: null, code: null, slides: null, hand: null, share: null, "call-end": "cross",
  globe: null, settings: null, trash: "cross", music: null,
});
export const NEW_ICONS = Object.freeze(Object.keys(ICON_FALLBACKS));
/** The icon a phone gets: the new one when it draws new icons, otherwise the fallback (maybe none). */
export const phoneIcon = (icon, newIcons = false) => !icon ? null : newIcons || !Object.hasOwn(ICON_FALLBACKS, icon) ? icon : ICON_FALLBACKS[icon];

// Colours by kind of action: sound green, volume orange, talk purple, the computer blue,
// apps teal, editing indigo, slides amber, danger red.
export const COLORS = Object.freeze({
  sound: "#22b46b", volume: "#f97316", talk: "#a855f7", system: "#3b82f6", capture: "#14b8a6", apps: "#14b8a6",
  edit: "#6366f1", nav: "#3b82f6", add: "#22b46b", close: "#ef4444", undo: "#f97316", tabs: "#8b5cf6", find: "#0ea5e9",
  slides: "#f59e0b", dark: "#334155", gold: "#eab308", share: "#22b46b", leave: "#ef4444", code: "#0ea5e9", files: "#1e88e5", steam: "#66c0f4", web: "#ec4899", text: "#ec4899", page: "#64748b",
});

const hot = (...keys) => ({ type: "hotkey", keys });
// A shortcut that differs by computer: [mac, windows, linux]; a missing linux uses windows.
const per = (mac, windows = mac, linux = windows) => ({ mac, windows, linux });
const cmd = (...keys) => per(hot("cmd", ...keys), hot("ctrl", ...keys));

/**
 * The shelf. `name` is what the shelf prints (a name per computer where it differs), `label` the
 * name on the key (at most 14 characters). `does` is the action, or one per computer; an entry
 * without an action for a computer is not shown there.
 */
const ENTRIES = [
  // Sound and music: the media keys work with whatever is playing.
  { id: "play-pause", group: "sound", name: "Play / pause", label: "Play / pause", icon: "play", color: COLORS.sound, does: { type: "media", key: "play-pause" } },
  { id: "previous", group: "sound", name: "Previous track", label: "Previous", icon: "skip-prev", color: COLORS.sound, does: { type: "media", key: "previous" } },
  { id: "next", group: "sound", name: "Next track", label: "Next", icon: "skip-next", color: COLORS.sound, does: { type: "media", key: "next" } },
  { id: "volume-down", group: "sound", name: "Volume down", label: "Volume down", icon: "volume-down", color: COLORS.volume, does: { type: "volume", op: "down" } },
  { id: "volume-up", group: "sound", name: "Volume up", label: "Volume up", icon: "volume-up", color: COLORS.volume, does: { type: "volume", op: "up" } },
  { id: "mute", group: "sound", name: "Mute the sound", label: "Mute", icon: "speaker-off", color: COLORS.volume, toggle: "mute", does: { type: "volume", op: "mute" } },
  { id: "mic", group: "sound", name: "Mute the microphone", label: "Mute mic", icon: "mic", color: COLORS.talk, toggle: "mic", does: { type: "mic", op: "toggle" } },
  // The computer itself.
  { id: "screenshot", group: "system", name: { mac: "Screenshot", windows: "Screenshot" }, label: "Screenshot", icon: "screenshot", color: COLORS.capture, does: { mac: hot("cmd", "shift", "Digit3"), windows: hot("win", "shift", "KeyS") } },
  { id: "capture-area", group: "system", name: "Screenshot of an area", label: "Capture area", icon: "screenshot", color: COLORS.capture, does: { mac: hot("cmd", "shift", "Digit4") } },
  { id: "screen-tools", group: "system", name: { mac: "Record the screen", windows: "Record the screen" }, label: "Record screen", icon: "dot", color: COLORS.close, does: { mac: hot("cmd", "shift", "Digit5"), windows: hot("win", "alt", "KeyR") } },
  { id: "all-windows", group: "system", name: { mac: "All windows (Mission Control)", windows: "All windows (Task view)" }, label: "All windows", icon: "windows", color: COLORS.system, does: { mac: hot("ctrl", "ArrowUp"), windows: hot("win", "Tab") } },
  { id: "search", group: "system", name: { mac: "Search (Spotlight)", windows: "Search" }, label: "Search", icon: "search", color: COLORS.system, does: { mac: hot("cmd", "Space"), windows: hot("win", "KeyS") } },
  { id: "desktop", group: "system", name: "Show the desktop", label: "Desktop", icon: "desktop", color: COLORS.system, does: { mac: hot("F11"), windows: hot("win", "KeyD"), linux: hot("ctrl", "alt", "KeyD") } },
  { id: "switch-app", group: "system", name: "Back to the last app", label: "Last app", icon: "refresh", color: COLORS.system, does: per(hot("cmd", "Tab"), hot("alt", "Tab")) },
  { id: "app-settings", group: "system", name: { mac: "This app's settings", windows: "Settings" }, label: "Settings", icon: "settings", color: COLORS.dark, does: { mac: hot("cmd", "Comma"), windows: hot("win", "KeyI") } },
  { id: "emoji", group: "system", name: "Emoji", label: "Emoji", icon: "heart", color: COLORS.gold, does: { mac: hot("ctrl", "cmd", "Space"), windows: hot("win", "Period") } },
  { id: "files", group: "system", name: { windows: "File Explorer", linux: "Files" }, label: "Files", icon: "folder", color: COLORS.files, does: { windows: hot("win", "KeyE"), linux: hot("win", "KeyE") } },
  { id: "task-manager", group: "system", name: { mac: "Force quit an app", windows: "Task Manager" }, label: { mac: "Force quit", windows: "Task Manager" }, icon: "windows", color: COLORS.close, does: { mac: hot("alt", "cmd", "Escape"), windows: hot("ctrl", "shift", "Escape") } },
  { id: "lock", group: "system", name: "Lock the screen", label: "Lock", icon: "lock", color: COLORS.close, does: { mac: hot("ctrl", "cmd", "KeyQ"), windows: hot("win", "KeyL"), linux: hot("win", "KeyL") } },
  // Editing, in any app.
  { id: "copy", group: "editing", name: "Copy", label: "Copy", icon: "copy", color: COLORS.edit, does: cmd("KeyC") },
  { id: "cut", group: "editing", name: "Cut", label: "Cut", icon: "cut", color: COLORS.edit, does: cmd("KeyX") },
  { id: "paste", group: "editing", name: "Paste", label: "Paste", icon: "paste", color: COLORS.edit, does: cmd("KeyV") },
  { id: "paste-plain", group: "editing", name: "Paste without formatting", label: "Paste plain", icon: "paste", color: COLORS.edit, does: per(hot("alt", "shift", "cmd", "KeyV"), hot("ctrl", "shift", "KeyV")) },
  { id: "undo", group: "editing", name: "Undo", label: "Undo", icon: "undo", color: COLORS.undo, does: cmd("KeyZ") },
  { id: "redo", group: "editing", name: "Redo", label: "Redo", icon: "refresh", color: COLORS.undo, does: per(hot("cmd", "shift", "KeyZ"), hot("ctrl", "KeyY")) },
  { id: "select-all", group: "editing", name: "Select all", label: "Select all", icon: "check", color: COLORS.edit, does: cmd("KeyA") },
  { id: "save", group: "editing", name: "Save", label: "Save", icon: "save", color: COLORS.add, does: cmd("KeyS") },
  { id: "find", group: "editing", name: "Find", label: "Find", icon: "search", color: COLORS.find, does: cmd("KeyF") },
  { id: "new", group: "editing", name: "New", label: "New", icon: "plus", color: COLORS.add, does: cmd("KeyN") },
  { id: "open", group: "editing", name: "Open a file", label: "Open", icon: "folder", color: COLORS.files, does: cmd("KeyO") },
  { id: "print", group: "editing", name: "Print", label: "Print", icon: "down", color: COLORS.dark, does: cmd("KeyP") },
  { id: "close-window", group: "editing", name: "Close the window", label: "Close", icon: "cross", color: COLORS.close, does: cmd("KeyW") },
  { id: "quit-app", group: "editing", name: { mac: "Quit the app", windows: "Close the app" }, label: { mac: "Quit app", windows: "Close app" }, icon: "cross", color: COLORS.close, does: per(hot("cmd", "KeyQ"), hot("alt", "F4")) },
  // Browsers (Chrome, Safari, Firefox, Edge, Arc and Brave share these).
  { id: "back", group: "browser", name: "Back", label: "Back", icon: "left", color: COLORS.nav, does: per(hot("cmd", "BracketLeft"), hot("alt", "ArrowLeft")) },
  { id: "forward", group: "browser", name: "Forward", label: "Forward", icon: "right", color: COLORS.nav, does: per(hot("cmd", "BracketRight"), hot("alt", "ArrowRight")) },
  { id: "reload", group: "browser", name: "Reload the page", label: "Reload", icon: "refresh", color: COLORS.nav, does: cmd("KeyR") },
  { id: "address", group: "browser", name: "Type an address", label: "Address", icon: "globe", color: COLORS.web, does: cmd("KeyL") },
  { id: "new-tab", group: "browser", name: "New tab", label: "New tab", icon: "plus", color: COLORS.add, does: cmd("KeyT") },
  { id: "close-tab", group: "browser", name: "Close the tab", label: "Close tab", icon: "cross", color: COLORS.close, does: cmd("KeyW") },
  { id: "reopen-tab", group: "browser", name: "Reopen the closed tab", label: "Reopen tab", icon: "undo", color: COLORS.undo, does: per(hot("cmd", "shift", "KeyT"), hot("ctrl", "shift", "KeyT")) },
  { id: "prev-tab", group: "browser", name: "Tab to the left", label: "Left tab", icon: "left", color: COLORS.tabs, does: per(hot("cmd", "shift", "BracketLeft"), hot("ctrl", "shift", "Tab")) },
  { id: "next-tab", group: "browser", name: "Tab to the right", label: "Right tab", icon: "right", color: COLORS.tabs, does: per(hot("cmd", "shift", "BracketRight"), hot("ctrl", "Tab")) },
  { id: "zoom-in", group: "browser", name: "Zoom in", label: "Zoom in", icon: "plus", color: COLORS.dark, does: cmd("Equal") },
  { id: "zoom-out", group: "browser", name: "Zoom out", label: "Zoom out", icon: "minus", color: COLORS.dark, does: cmd("Minus") },
  { id: "full-screen", group: "browser", name: "Full screen", label: "Full screen", icon: "desktop", color: COLORS.dark, does: per(hot("ctrl", "cmd", "KeyF"), hot("F11")) },
  { id: "bookmark", group: "browser", name: "Bookmark the page", label: "Bookmark", icon: "star", color: COLORS.gold, does: cmd("KeyD") },
  { id: "private", group: "browser", name: "Private window", label: "Private", icon: "eye", color: COLORS.dark, does: per(hot("cmd", "shift", "KeyN"), hot("ctrl", "shift", "KeyN")) },
  { id: "downloads", group: "browser", name: "Downloads", label: "Downloads", icon: "down", color: COLORS.files, does: per(hot("alt", "cmd", "KeyL"), hot("ctrl", "KeyJ")) },
  // Meetings: Zoom.
  { id: "zoom-mute", group: "meetings", app: "Zoom", name: "Zoom: mute", label: "Mute", icon: "mic", color: COLORS.talk, does: per(hot("cmd", "shift", "KeyA"), hot("alt", "KeyA"), null) },
  { id: "zoom-camera", group: "meetings", app: "Zoom", name: "Zoom: camera", label: "Camera", icon: "camera", color: COLORS.system, does: per(hot("cmd", "shift", "KeyV"), hot("alt", "KeyV"), null) },
  { id: "zoom-share", group: "meetings", app: "Zoom", name: "Zoom: share the screen", label: "Share screen", icon: "share", color: COLORS.share, does: per(hot("cmd", "shift", "KeyS"), hot("alt", "KeyS"), null) },
  { id: "zoom-hand", group: "meetings", app: "Zoom", name: "Zoom: raise your hand", label: "Raise hand", icon: "hand", color: COLORS.gold, does: per(hot("alt", "KeyY"), hot("alt", "KeyY"), null) },
  { id: "zoom-chat", group: "meetings", app: "Zoom", name: "Zoom: chat", label: "Chat", icon: "chat", color: COLORS.capture, does: per(hot("cmd", "shift", "KeyH"), hot("alt", "KeyH"), null) },
  { id: "zoom-people", group: "meetings", app: "Zoom", name: "Zoom: participants", label: "People", icon: "eye", color: COLORS.tabs, does: per(hot("cmd", "KeyU"), hot("alt", "KeyU"), null) },
  { id: "zoom-view", group: "meetings", app: "Zoom", name: "Zoom: gallery or speaker", label: "Switch view", icon: "windows", color: COLORS.dark, does: per(hot("cmd", "shift", "KeyW"), hot("alt", "F2"), null) },
  { id: "zoom-record", group: "meetings", app: "Zoom", name: "Zoom: record", label: "Record", icon: "dot", color: COLORS.close, does: per(hot("cmd", "shift", "KeyR"), hot("alt", "KeyR"), null) },
  { id: "zoom-full", group: "meetings", app: "Zoom", name: "Zoom: full screen", label: "Full screen", icon: "desktop", color: COLORS.dark, does: per(hot("cmd", "shift", "KeyF"), hot("alt", "KeyF"), null) },
  { id: "zoom-leave", group: "meetings", app: "Zoom", name: "Zoom: leave", label: "Leave", icon: "call-end", color: COLORS.leave, does: per(hot("cmd", "KeyW"), hot("alt", "KeyQ"), null) },
  // Meetings: Microsoft Teams.
  { id: "teams-mute", group: "meetings", app: "Teams", name: "Teams: mute", label: "Mute", icon: "mic", color: COLORS.talk, does: per(hot("cmd", "shift", "KeyM"), hot("ctrl", "shift", "KeyM"), null) },
  { id: "teams-camera", group: "meetings", app: "Teams", name: "Teams: camera", label: "Camera", icon: "camera", color: COLORS.system, does: per(hot("cmd", "shift", "KeyO"), hot("ctrl", "shift", "KeyO"), null) },
  { id: "teams-share", group: "meetings", app: "Teams", name: "Teams: share the screen", label: "Share screen", icon: "share", color: COLORS.share, does: per(hot("cmd", "shift", "KeyE"), hot("ctrl", "shift", "KeyE"), null) },
  { id: "teams-hand", group: "meetings", app: "Teams", name: "Teams: raise your hand", label: "Raise hand", icon: "hand", color: COLORS.gold, does: per(hot("cmd", "shift", "KeyK"), hot("ctrl", "shift", "KeyK"), null) },
  { id: "teams-full", group: "meetings", app: "Teams", name: "Teams: full screen", label: "Full screen", icon: "desktop", color: COLORS.dark, does: per(hot("cmd", "shift", "KeyF"), hot("ctrl", "shift", "KeyF"), null) },
  { id: "teams-leave", group: "meetings", app: "Teams", name: "Teams: leave", label: "Leave", icon: "call-end", color: COLORS.leave, does: per(hot("cmd", "shift", "KeyH"), hot("ctrl", "shift", "KeyH"), null) },
  // Slides: the phone as a presentation clicker.
  { id: "slide-next", group: "slides", name: "Next slide", label: "Next slide", icon: "right", color: COLORS.slides, does: hot("ArrowRight") },
  { id: "slide-prev", group: "slides", name: "Previous slide", label: "Back a slide", icon: "left", color: COLORS.slides, does: hot("ArrowLeft") },
  { id: "keynote-play", group: "slides", app: "Keynote", name: "Keynote: start the show", label: "Start show", icon: "play", color: COLORS.add, does: { mac: hot("alt", "cmd", "KeyP") } },
  { id: "powerpoint-play", group: "slides", app: "PowerPoint", name: "PowerPoint: start the show", label: "Start show", icon: "play", color: COLORS.add, does: { mac: hot("cmd", "shift", "Enter"), windows: hot("F5") } },
  { id: "show-end", group: "slides", name: "End the show", label: "End show", icon: "cross", color: COLORS.close, does: hot("Escape") },
  { id: "show-black", group: "slides", name: "Black screen", label: "Black screen", icon: "eye", color: COLORS.dark, does: hot("KeyB") },
  { id: "show-first", group: "slides", name: "First slide", label: "First slide", icon: "skip-prev", color: COLORS.slides, does: hot("Home") },
  { id: "show-last", group: "slides", name: "Last slide", label: "Last slide", icon: "skip-next", color: COLORS.slides, does: hot("End") },
  // Files: Finder and File Explorer.
  { id: "finder-window", group: "files", name: { mac: "New Finder window", windows: "New window" }, label: "New window", icon: "folder", color: COLORS.files, does: cmd("KeyN") },
  { id: "new-folder", group: "files", name: "New folder", label: "New folder", icon: "plus", color: COLORS.add, does: per(hot("cmd", "shift", "KeyN"), hot("ctrl", "shift", "KeyN")) },
  { id: "quick-look", group: "files", name: "Quick Look", label: "Quick Look", icon: "eye", color: COLORS.capture, does: { mac: hot("Space") } },
  { id: "get-info", group: "files", name: { mac: "Get info", windows: "Properties" }, label: { mac: "Get info", windows: "Properties" }, icon: "search", color: COLORS.dark, does: { mac: hot("cmd", "KeyI"), windows: hot("alt", "Enter") } },
  { id: "go-up", group: "files", name: "Up a folder", label: "Up a folder", icon: "up", color: COLORS.nav, does: per(hot("cmd", "ArrowUp"), hot("alt", "ArrowUp")) },
  { id: "go-downloads", group: "files", name: "Downloads folder", label: "Downloads", icon: "down", color: COLORS.files, does: { mac: hot("alt", "cmd", "KeyL") } },
  { id: "go-desktop", group: "files", name: "Desktop folder", label: "Desktop", icon: "desktop", color: COLORS.files, does: { mac: hot("cmd", "shift", "KeyD") } },
  { id: "go-home", group: "files", name: "Home folder", label: "Home", icon: "home", color: COLORS.files, does: { mac: hot("cmd", "shift", "KeyH") } },
  { id: "go-apps", group: "files", name: "Applications folder", label: "Applications", icon: "windows", color: COLORS.files, does: { mac: hot("cmd", "shift", "KeyA") } },
  { id: "trash", group: "files", name: { mac: "Move to the Trash", windows: "Delete" }, label: { mac: "To Trash", windows: "Delete" }, icon: "trash", color: COLORS.close, does: { mac: hot("cmd", "Backspace"), windows: hot("Delete") } },
  { id: "rename", group: "files", name: "Rename", label: "Rename", icon: "keyboard", color: COLORS.edit, does: { mac: hot("Enter"), windows: hot("F2") } },
  // Code: Visual Studio Code.
  { id: "code-commands", group: "code", app: "Code", name: "Code: all commands", label: "Commands", icon: "search", color: COLORS.code, does: per(hot("cmd", "shift", "KeyP"), hot("ctrl", "shift", "KeyP")) },
  { id: "code-open", group: "code", app: "Code", name: "Code: open a file", label: "Open file", icon: "folder", color: COLORS.files, does: cmd("KeyP") },
  { id: "code-terminal", group: "code", app: "Code", name: "Code: terminal", label: "Terminal", icon: "code", color: COLORS.dark, does: hot("ctrl", "Backquote") },
  { id: "code-sidebar", group: "code", app: "Code", name: "Code: sidebar", label: "Sidebar", icon: "windows", color: COLORS.dark, does: cmd("KeyB") },
  { id: "code-search", group: "code", app: "Code", name: "Code: search the files", label: "Search all", icon: "search", color: COLORS.find, does: per(hot("cmd", "shift", "KeyF"), hot("ctrl", "shift", "KeyF")) },
  { id: "code-comment", group: "code", app: "Code", name: "Code: comment the line", label: "Comment", icon: "chat", color: COLORS.edit, does: cmd("Slash") },
  { id: "code-format", group: "code", app: "Code", name: "Code: format", label: "Format", icon: "check", color: COLORS.add, does: per(hot("alt", "shift", "KeyF"), hot("alt", "shift", "KeyF")) },
  { id: "code-run", group: "code", app: "Code", name: "Code: run", label: "Run", icon: "play", color: COLORS.add, does: hot("F5") },
  { id: "code-split", group: "code", app: "Code", name: "Code: split the editor", label: "Split", icon: "windows", color: COLORS.tabs, does: cmd("Backslash") },
  { id: "code-line", group: "code", app: "Code", name: "Code: go to a line", label: "Go to line", icon: "down", color: COLORS.nav, does: hot("ctrl", "KeyG") },
  // Steam.
  { id: "steam-library", group: "steam", name: "Steam library", label: "Library", icon: "home", color: COLORS.steam, does: { type: "steam", op: "library" } },
  { id: "steam-bigpicture", group: "steam", name: "Steam Big Picture", label: "Big Picture", icon: "desktop", color: COLORS.steam, does: { type: "steam", op: "bigpicture" } },
  // Websites you may want one tap away.
  { id: "site-youtube", group: "web", name: "YouTube", label: "YouTube", icon: "play", color: "#ef4444", does: { type: "open", target: { kind: "url", value: "https://www.youtube.com/" } } },
  { id: "site-gmail", group: "web", name: "Gmail", label: "Gmail", icon: "chat", color: "#ea4335", does: { type: "open", target: { kind: "url", value: "https://mail.google.com/" } } },
  { id: "site-calendar", group: "web", name: "Google Calendar", label: "Calendar", icon: "bell", color: "#4285f4", does: { type: "open", target: { kind: "url", value: "https://calendar.google.com/" } } },
  { id: "site-twitch", group: "web", name: "Twitch", label: "Twitch", icon: "camera", color: "#9146ff", does: { type: "open", target: { kind: "url", value: "https://www.twitch.tv/" } } },
  // Streaming (Pro): each needs nothing else to choose.
  { id: "obs-live", group: "streaming", pro: true, name: "OBS: go live (hold to stop)", label: "Go live", icon: "camera", color: COLORS.close, light: "obs-live", does: { type: "obs", op: "stream-start" }, hold: { type: "obs", op: "stream-stop" } },
  { id: "obs-record", group: "streaming", pro: true, name: "OBS: start or stop recording", label: "Record", icon: "dot", color: COLORS.close, light: "obs-rec", does: { type: "obs", op: "record-toggle" } },
  { id: "obs-pause", group: "streaming", pro: true, name: "OBS: pause recording", label: "Pause", icon: "pause", color: COLORS.slides, light: "obs-rec", does: { type: "obs", op: "record-pause" } },
  { id: "obs-replay", group: "streaming", pro: true, name: "OBS: save the replay", label: "Replay", icon: "refresh", color: COLORS.tabs, light: "obs-replay", does: { type: "obs", op: "replay-save" } },
  { id: "obs-chapter", group: "streaming", pro: true, name: "OBS: chapter marker", label: "Chapter", icon: "plus", color: COLORS.gold, does: { type: "obs", op: "chapter", name: "Chapter" } },
  { id: "obs-camera", group: "streaming", pro: true, name: "OBS: virtual camera", label: "Virtual cam", icon: "camera", color: COLORS.system, does: { type: "obs", op: "virtualcam-toggle" } },
  { id: "obs-transition", group: "streaming", pro: true, name: "OBS: studio transition", label: "Transition", icon: "right", color: COLORS.dark, does: { type: "obs", op: "studio-transition" } },
  { id: "counter", group: "streaming", pro: true, name: "Counter (hold takes one off)", label: "Deaths", icon: "plus", color: "#22c55e", does: { type: "counter", id: "deaths", op: "add" }, hold: { type: "counter", id: "deaths", op: "sub" }, double: { type: "counter", id: "deaths", op: "reset" } },
  { id: "timer", group: "streaming", pro: true, name: "5-minute timer", label: "5 min", icon: "bell", color: "#06b6d4", does: { type: "timer", id: "break", op: "start", seconds: 300 }, double: { type: "timer", id: "break", op: "reset" } },
];

/** Every shelf entry that works on this computer, resolved: { id, group, name, label, key }. */
export function catalog(platform = "darwin") {
  const os = osOf(platform), pick = v => v && typeof v === "object" && !v.type && ("mac" in v || "windows" in v || "linux" in v) ? (Object.hasOwn(v, os) ? v[os] : undefined) : v;
  const out = [];
  for (const e of ENTRIES) {
    const does = pick(e.does);
    if (!does) continue;
    const name = pick(e.name) ?? e.name.mac ?? e.name.windows, label = pick(e.label) ?? e.label?.mac ?? name;
    const key = { label: String(label).slice(0, 14), icon: e.icon, color: e.color, action: structuredClone(does) };
    if (e.toggle) key.toggle = e.toggle;
    if (e.light) key.light = e.light;
    if (e.hold) key.hold = structuredClone(e.hold);
    if (e.double) key.double = structuredClone(e.double);
    out.push({ id: e.id, group: e.group, name, app: e.app || "", pro: !!e.pro, key });
  }
  return out;
}
export const entry = (id, platform) => catalog(platform).find(e => e.id === id) || null;

/** A key made from a shelf entry: a fresh copy with the given id. */
export function keyFrom(e, id) { return { id, ...structuredClone(e.key) }; }

const sameKeys = (a = [], b = []) => a.length === b.length && a.every(k => b.includes(k));
/** The shelf entry a recorded shortcut matches (⌘C is Copy), or null. */
export function shortcutEntry(keys, platform) {
  if (!keys?.length) return null;
  return catalog(platform).find(e => e.key.action.type === "hotkey" && sameKeys(e.key.action.keys, keys)) || null;
}

const MAC_NAMES = { cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", win: "⊞" };
const PC_NAMES = { cmd: "Cmd", ctrl: "Ctrl", alt: "Alt", shift: "Shift", win: "Win" };
const KEY_NAMES = { Space: "Space", Enter: "Return", Escape: "Esc", Backspace: "Delete", Delete: "Del", Tab: "Tab", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`", PageUp: "Page up", PageDown: "Page down", Home: "Home", End: "End" };
/** A shortcut as people write it: ⌘⇧T on a Mac, Ctrl+Shift+T elsewhere. */
export function shortcutText(keys = [], platform = "darwin") {
  if (!keys.length) return "";
  const mac = osOf(platform) === "mac", names = mac ? MAC_NAMES : PC_NAMES;
  const order = ["ctrl", "alt", "shift", "cmd", "win"], mods = keys.filter(k => order.includes(k)).sort((a, b) => order.indexOf(a) - order.indexOf(b)), main = keys.filter(k => !order.includes(k));
  const words = main.map(k => KEY_NAMES[k] || k.replace(/^Key|^Digit|^Numpad/, ""));
  return mac ? mods.map(m => names[m]).join("") + words.join("") : [...mods.map(m => names[m]), ...words].join("+");
}

// ---------------------------------------------------------------------------------------------
// Ready-made pages. `apps` are what the computer reports for the app in front (a bundle ID on a
// Mac, the program on Windows, the launcher on Linux); a page with apps shows by itself while one
// of them is in front.

export const APPS = Object.freeze({
  chrome: { name: "Chrome", mac: "com.google.Chrome", windows: "chrome.exe", linux: "google-chrome", path: "Google Chrome.app", color: "#4285f4" },
  safari: { name: "Safari", mac: "com.apple.Safari", path: "Safari.app", always: true, color: "#1e90ff" },
  firefox: { name: "Firefox", mac: "org.mozilla.firefox", windows: "firefox.exe", linux: "firefox", path: "Firefox.app", color: "#ff7139" },
  edge: { name: "Edge", mac: "com.microsoft.edgemac", windows: "msedge.exe", linux: "microsoft-edge", path: "Microsoft Edge.app", color: "#0c8ce9" },
  arc: { name: "Arc", mac: "company.thebrowser.Browser", path: "Arc.app", color: "#ff5f57" },
  brave: { name: "Brave", mac: "com.brave.Browser", windows: "brave.exe", linux: "brave-browser", path: "Brave Browser.app", color: "#fb542b" },
  chromium: { name: "Chromium", linux: "chromium", color: "#4285f4" },
  spotify: { name: "Spotify", mac: "com.spotify.client", windows: "Spotify.exe", linux: "spotify", path: "Spotify.app", color: "#1db954" },
  music: { name: "Music", mac: "com.apple.Music", always: true, color: "#fa2d48" },
  finder: { name: "Finder", mac: "com.apple.finder", always: true, color: "#1e88e5" },
  explorer: { name: "File Explorer", windows: "explorer.exe", color: "#f2b51d" },
  nautilus: { name: "Files", linux: "org.gnome.Nautilus", color: "#3584e4" },
  zoom: { name: "Zoom", mac: "us.zoom.xos", windows: "Zoom.exe", linux: "zoom", path: "zoom.us.app", color: "#2d8cff" },
  teams: { name: "Teams", mac: "com.microsoft.teams2", windows: "ms-teams.exe", path: "Microsoft Teams.app", color: "#6264a7" },
  keynote: { name: "Keynote", mac: "com.apple.iWork.Keynote", path: "Keynote.app", color: "#2f7bf6" },
  powerpoint: { name: "PowerPoint", mac: "com.microsoft.Powerpoint", windows: "POWERPNT.EXE", path: "Microsoft PowerPoint.app", color: "#d24726" },
  code: { name: "Code", mac: "com.microsoft.VSCode", windows: "Code.exe", linux: "code", path: "Visual Studio Code.app", color: "#007acc" },
});

/** The pages: which apps they follow, and their keys by shelf id (in order). */
export const RECIPES = Object.freeze({
  home: { name: "Home", keys: {
    mac: ["play-pause", "previous", "next", "volume-down", "volume-up", "mute", "mic", "screenshot", "all-windows", "search", "@browser", "@music", "@finder", "desktop", "lock"],
    windows: ["play-pause", "previous", "next", "volume-down", "volume-up", "mute", "mic", "screenshot", "all-windows", "search", "files", "app-settings", "task-manager", "desktop", "lock"],
    linux: ["play-pause", "previous", "next", "volume-down", "volume-up", "mute", "mic", "switch-app", "copy", "paste", "files", "undo", "find", "desktop", "lock"],
  } },
  browser: { name: "Browser", apps: ["chrome", "safari", "firefox", "edge", "arc", "brave", "chromium"], keys: ["back", "forward", "reload", "address", "find", "new-tab", "close-tab", "reopen-tab", "prev-tab", "next-tab", "zoom-out", "zoom-in", "full-screen", "bookmark", "private"] },
  zoom: { name: "Zoom", apps: ["zoom"], keys: ["zoom-mute", "zoom-camera", "zoom-share", "zoom-hand", "zoom-leave", "zoom-chat", "zoom-people", "zoom-view", "zoom-record", "zoom-full"] },
  teams: { name: "Teams", apps: ["teams"], keys: ["teams-mute", "teams-camera", "teams-share", "teams-hand", "teams-leave", "teams-full", "volume-down", "volume-up", "screenshot", "mute"] },
  keynote: { name: "Keynote", apps: ["keynote"], keys: ["slide-prev", "slide-next", "keynote-play", "show-end", "show-black", "show-first", "show-last"] },
  powerpoint: { name: "PowerPoint", apps: ["powerpoint"], keys: ["slide-prev", "slide-next", "powerpoint-play", "show-end", "show-black", "show-first", "show-last"] },
  code: { name: "Code", apps: ["code"], keys: ["code-commands", "code-open", "code-terminal", "code-sidebar", "code-search", "code-comment", "code-format", "code-run", "code-split", "save"] },
  finder: { name: "Finder", apps: ["finder"], keys: ["finder-window", "new-folder", "quick-look", "get-info", "go-up", "go-downloads", "go-desktop", "go-home", "go-apps", "trash"] },
  files: { name: "Files", apps: ["explorer", "nautilus"], keys: ["finder-window", "new-folder", "go-up", "get-info", "rename", "trash", "copy", "paste", "undo", "find"] },
  // For an app we know nothing about: the shortcuts nearly every app has.
  editing: { name: "Editing", keys: ["copy", "cut", "paste", "undo", "redo", "select-all", "save", "find", "new", "close-window"] },
});
/** Which ready-made page an app gets (by what the computer reports for it), or "editing". */
export function recipeForApp(appId, platform = "darwin") {
  const os = osOf(platform), id = String(appId || "").toLowerCase();
  for (const [name, r] of Object.entries(RECIPES)) if (r.apps?.some(a => String(APPS[a]?.[os] || "").toLowerCase() === id && id)) return name;
  return "editing";
}

/** The apps of this computer a recipe follows: all it knows, or (with `installed`) those found. */
export function recipeApps(recipe, platform = "darwin", installed = null) {
  const os = osOf(platform);
  return (RECIPES[recipe]?.apps || []).map(a => APPS[a]).filter(a => a?.[os] && (!installed || a.always || installed.has(a[os]))).map(a => a[os]);
}

const short = s => Array.from(String(s)).slice(0, 14).join("");
/** An "open this app" key for a known app (Mac only: other computers need the app's launcher). */
function appKey(name, platform, installed) {
  if (osOf(platform) !== "mac") return null;
  const choices = { "@browser": ["chrome", "safari"], "@music": ["spotify", "music"], "@finder": ["finder"] }[name] || [];
  const app = choices.map(c => APPS[c]).find(a => a.always || installed?.has(a.mac));
  return app ? { label: short(app.name), icon: name === "@finder" ? "folder" : name === "@music" ? "music" : "globe", color: app.color, action: { type: "open", target: { kind: "app", value: app.mac } } } : null;
}

/**
 * A ready-made page's keys for this computer. Ids are the shelf ids, so keys are stable across
 * starts. `installed` (a Set of app ids) picks Chrome over Safari and Spotify over Music.
 */
export function recipeKeys(recipe, platform = "darwin", installed = null) {
  const r = RECIPES[recipe], os = osOf(platform), list = Array.isArray(r.keys) ? r.keys : r.keys[os] || r.keys.mac, all = catalog(platform), out = [];
  for (const id of list) {
    if (id.startsWith("@")) { const k = appKey(id, platform, installed); if (k) out.push({ id: id.slice(1), ...k }); continue; }
    const e = all.find(x => x.id === id);
    if (e) out.push(keyFrom(e, id));
  }
  return out;
}

/** The pages of the Everyday deck: Home, then a page for each known app this computer has. */
export function everydayPages(platform = "darwin", installed = null) {
  const os = osOf(platform), pages = [{ id: "home", name: "Home", keys: recipeKeys("home", platform, installed) }];
  const order = os === "mac" ? ["browser", "zoom", "teams", "keynote", "powerpoint", "code", "finder"] : ["browser", "zoom", "teams", "powerpoint", "code", "files"];
  for (const recipe of order) {
    const apps = recipeApps(recipe, platform, os === "mac" ? installed || new Set() : null);
    // Without a list of what is installed, a Mac gets only what every Mac has (Safari, Finder).
    if (!apps.length || os !== "mac" && ["zoom", "teams", "powerpoint", "code"].includes(recipe)) continue;
    const keys = recipeKeys(recipe, platform, installed);
    if (keys.length) pages.push({ id: recipe, name: RECIPES[recipe].name, followApp: { [os]: apps.length === 1 ? apps[0] : apps }, keys });
  }
  return pages;
}

/** The shelves, in the order the studio shows them. */
export const SHELVES = Object.freeze([
  ["suggested", "Suggested"], ["sound", "Sound and music"], ["system", "This computer"], ["editing", "Editing"], ["browser", "Browser"],
  ["meetings", "Meetings"], ["slides", "Slides"], ["files", "Files"], ["code", "Code"], ["apps", "Apps"], ["web", "Websites"], ["steam", "Steam"], ["streaming", "Streaming"],
]);
