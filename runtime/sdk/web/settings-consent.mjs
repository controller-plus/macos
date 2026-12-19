// Who may change this phone's own settings, and how a game screen says where it is connected.
//
// A game may ask for temporary things through its view (layout, mode, which screen), which end
// with the game. The player's saved settings (sound, vibration, effects, looks, layout choices)
// change only on this phone, or from a computer the player allowed here with a local tap during
// the current connection. A welcome's `computer`, its display name or `settings: 1` only lets a
// computer ask; it is never consent by itself.
//
// Permission lives only in memory for one connection. The browser has no OS credential that
// proves a computer is the one allowed before, and an address or room (relay included) can be
// reused by anyone, so nothing is saved or restored: every new connection asks again.

/**
 * The peer a permission belongs to: the actual address this phone connected to (scheme, host and
 * port, never a path, query or fragment), plus the room. Used only to tell connections apart.
 */
export function settingsPeer(endpoint, room) {
  let origin;
  try { const url = new URL(endpoint); origin = url.protocol.replace(/^ws/, "http") + "//" + url.host; } catch { return null; }
  return origin + "|" + String(room ?? "");
}

/** The connection's host for display: host and port only, so a token in the address never shows. */
export function connectionHost(endpoint) {
  try { return new URL(endpoint).host; } catch { return ""; }
}

// Control, bidirectional override/isolate and other invisible formatting characters a game name
// could use to reorder or hide the real host. Built from code points so the source stays plain ASCII.
const UNSAFE = new RegExp("[" + [[0x0, 0x1f], [0x7f, 0x9f], [0xad], [0x61c], [0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff], [0xfff9, 0xfffb]]
  .map(([from, to = from]) => String.fromCharCode(from) + "-" + String.fromCharCode(to)).join("") + "]", "g");

/** A game's own name, cleaned and bounded: it is only the game's claim, never an identity. */
export function gameLabel(name, max = 24) {
  const clean = String(name ?? "").replace(/[\t\n\v\f\r]+/g, " ").replace(UNSAFE, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return chars.length > max ? chars.slice(0, max - 1).join("").trimEnd() + "..." : clean;
}

/**
 * The small line a game-drawn screen shows outside the game's content. The verified host always
 * leads. Typing screens say where text goes; others say where the game is. Relay games name the
 * server and mark the game's own name as its claim. A welcome's `computer` or desktop flags do not
 * change this line.
 */
export function originLine({ endpoint, relay = false, gameName = "", typing = false } = {}) {
  const host = connectionHost(endpoint);
  const lead = (typing ? "Text goes to " : "Game at ") + (relay ? "server " : "") + host;
  const name = relay ? gameLabel(gameName) : "";
  return lead + (name ? " · game says: " + name : "");
}

/** The current connection's permission. Nothing is stored; `end` forgets everything. */
export function createSettingsConsent() {
  let peer = null, asking = false, allowed = false, denied = false, pending = null;
  return {
    /** A new welcome is a new connection: authority always starts at nothing and must be asked. */
    begin(next, { canAsk = false } = {}) {
      peer = next || null; asking = !!(canAsk && peer); allowed = false; denied = false; pending = null;
      return { allowed, needsConsent: asking };
    },
    /** Disconnect, leave, close, a replacement or a failed join. */
    end() { peer = null; asking = false; allowed = false; denied = false; pending = null; },
    get allowed() { return allowed; },
    get peer() { return peer; },
    get needsConsent() { return asking && !allowed && !denied; },
    /** A settings frame: applied when allowed, held while the player decides, dropped after Not now. */
    receive(set) {
      if (!asking || denied || !set || typeof set !== "object") return null;
      if (allowed) return set;
      pending = { ...(pending || {}), ...set };
      return null;
    },
    /** The player tapped Allow on this phone: for this connection only. */
    allow() {
      if (!asking || denied || !peer) return null;
      allowed = true;
      const held = pending; pending = null;
      return held;
    },
    /** Not now: held settings are dropped and the computer cannot change anything this connection. */
    deny() { pending = null; allowed = false; denied = !!asking; },
  };
}
