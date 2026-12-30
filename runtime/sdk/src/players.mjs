import { NEUTRAL } from "./controls.mjs";

/** Whether a phone gives its volume buttons to a game that asks with a view's `volumeKeys`. The phone says so when
 * it joins. The Android app does. An iPhone and a browser never can. Takes what a `join` event brings, one of
 * the `players` of a room or a ControllerHost, or a record of trackPlayers. */
export const hasVolumeKeys = (player) => Array.isArray(player?.capabilities) && player.capabilities.includes("input.volume-keys");

/**
 * One record per seat of a room (`createRoom`) or a `ControllerHost`, kept through every way a
 * seat comes and goes: a phone joins, drops out (its seat stays for five minutes) and comes back
 * with the same id, the game removes it or the seat expires, and, in a room, the page's own
 * connection to the relay drops and comes back. Each record has `id`, `name`, `source`,
 * `connected`, `input` (neutral whenever the phone is away), `capabilities`, `network`, `route` and
 * `reservedUntil`.
 *
 * The game keeps its own state on the same record: `create(player)` returns the fields for a new
 * seat, and they stay through every return. `joined(record, { resumed })` runs when a phone takes
 * a seat or comes back (send its view there). `changed(players)` runs after every change to who is
 * here, never for input. `online` is false while a room's page has lost its own connection to
 * the relay (a ControllerHost is always online). `close()` stops listening.
 *
 *   const players = trackPlayers(room, { create: () => ({ x: 80, y: 200 }), changed: showRoster });
 *   for (const p of players.values()) if (p.connected) move(p, movement(p.input));
 */
export function trackPlayers(room, { create = () => ({}), joined = () => {}, changed = () => {} } = {}) {
  const players = new Map(), unsubscribe = [];
  let shown = "", online = true;
  Object.defineProperty(players, "online", { get: () => online });
  Object.defineProperty(players, "close", { value: () => { for (const off of unsubscribe.splice(0)) off(); } });
  const listen = (target, type, listener) => {
    const off = target.on(type, listener);
    unsubscribe.push(typeof off === "function" ? off : () => target.off?.(type, listener));
  };
  // A room's players say `connected`; a ControllerHost's say it through `connection.state`.
  const isConnected = (remote) => remote.connected ?? (remote.connection ? remote.connection.state === "connected" : remote.socket != null);
  function update(remote) {
    let record = players.get(remote.id);
    if (!record) {
      record = { ...create(remote), id: remote.id, input: NEUTRAL() };
      players.set(remote.id, record);
    }
    record.name = remote.name;
    record.source = remote.source ?? "phone";
    record.capabilities = [...(remote.capabilities ?? [])];
    record.connected = !!isConnected(remote);
    record.network = remote.connection?.network ?? remote.network ?? "unknown";
    record.route = remote.connection?.route ?? "unknown";
    record.reservedUntil = remote.reservedUntil ?? null;
    if (!record.connected) record.input = NEUTRAL();
    return record;
  }
  const away = (record) => { record.connected = false; record.input = NEUTRAL(); };
  // `changed` only when something a roster shows has changed: a room's state arrives many times a second.
  function notify() {
    const now = JSON.stringify([online, ...[...players.values()].map((p) => [p.id, p.name, p.connected, p.network, p.route])]);
    if (now === shown) return;
    shown = now;
    changed(players);
  }
  function reconcile() {
    for (const id of [...players.keys()]) if (!room.players.has(id)) players.delete(id);
    for (const remote of room.players.values()) update(remote);
  }
  const refresh = ({ playerId }) => {
    const remote = room.players.get(playerId);
    if (remote) update(remote);
    notify();
  };
  listen(room, "join", ({ playerId, resumed }) => {
    const remote = room.players.get(playerId);
    if (!remote) return;
    const record = update(remote);
    record.connected = true; // a join is the phone arriving, whatever the snapshot says yet
    notify();
    joined(record, { resumed: !!resumed });
  });
  listen(room, "input", ({ playerId, input }) => {
    const record = players.get(playerId);
    if (record?.connected) record.input = input;
  });
  for (const type of ["leave", "disconnect"]) listen(room, type, ({ playerId }) => {
    const record = players.get(playerId);
    if (record) away(record);
    notify();
  });
  listen(room, "removed", ({ playerId }) => { players.delete(playerId); notify(); });
  listen(room, "player-connection", refresh);
  // A room's page loses its own connection to the relay: nobody's input arrives until it returns,
  // and the roster it gets back may have changed in between.
  if (room.session?.on) {
    listen(room.session, "disconnected", () => { online = false; for (const record of players.values()) away(record); notify(); });
    listen(room.session, "state", () => { online = true; reconcile(); notify(); });
  }
  reconcile();
  for (const record of players.values()) if (record.connected) joined(record, { resumed: false });
  notify();
  return players;
}
