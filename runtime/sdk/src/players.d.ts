import type { ControlState, Network, ConnectionRoute } from "./index.js";
/** One seat as trackPlayers keeps it. The game's own fields (from `create`) sit beside these. */
export interface TrackedPlayer {
  readonly id: string;
  name: string;
  source: "phone" | "gamepad" | string;
  /** False while the phone is away or awaiting removal. Keep the seat until the removed event. */
  connected: boolean;
  /** The newest input; neutral whenever the phone is away. */
  input: ControlState;
  network: Network;
  route: ConnectionRoute;
  reservedUntil: number | null;
}
export interface TrackPlayersOptions<T extends object> {
  /** The game's fields for a new seat; they stay through every return. */
  create?: (player: { id: string; name: string }) => T;
  /** A phone took a seat or came back to it (resumed): send its view here. */
  joined?: (player: TrackedPlayer & T, info: { resumed: boolean }) => void;
  /** Who is here, or how, changed. Never for input. */
  changed?: (players: ReadonlyMap<string, TrackedPlayer & T>) => void;
}
export interface TrackedPlayers<T extends object> extends ReadonlyMap<string, TrackedPlayer & T> {
  /** False while a room's page has lost its own connection to the relay; a ControllerHost is always online. */
  readonly online: boolean;
  /** Stop listening to the room or host. */
  close(): void;
}
/** A room from createRoom or a ControllerHost. */
export interface TrackableRoom {
  readonly players: ReadonlyMap<string, unknown>;
  on(type: string, listener: (frame: any) => void): unknown;
  off?(type: string, listener: (frame: any) => void): unknown;
  readonly session?: unknown;
}
/** One record per seat, kept through phones leaving and coming back and a room's own reconnects. */
export declare function trackPlayers<T extends object = {}>(room: TrackableRoom, options?: TrackPlayersOptions<T>): TrackedPlayers<T>;
