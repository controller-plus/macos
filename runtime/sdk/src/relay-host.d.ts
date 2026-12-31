import type { Session, ControlState, FeedbackRequest, ControllerRequirements, PeerConnectionConstructor } from "./index.js";
import type { Cockpit, GamepadInstruments, InstrumentPatch, PhoneMenu, VolumeKeys } from "./index.js";
import type { Feature, ClockEstimate, MotionState, ViewResult } from "./index.js";
import type { PlayerConnection, PlayerConnectionEvent, PlayerDisconnect } from "./index.js";
export type { PlayerConnection, PlayerConnectionEvent, PlayerDisconnect } from "./index.js";
import type { SurfacePatch } from "./surface.js";
export type { Cockpit, CockpitButton, GamepadInstruments, InstrumentPatch, PhoneMenu, PhoneMenuRow, VolumeKeys, VolumeButton } from "./index.js";
export { movement, BUTTONS, NEUTRAL } from "./controls.js";
export { trackPlayers, hasVolumeKeys } from "./players.js";
export type { TrackedPlayer, TrackedPlayers, TrackPlayersOptions, TrackableRoom } from "./players.js";
export declare const DEFAULT_RELAY: string;
export type ControllerInput = ControlState;
export interface PlayerView { id?: string; kind: "remote" | "gamepad" | "choices" | "secret-role" | "waiting" | "surface" | string; notice?:import('./index.js').Notice; title?: string; text?: string; choices?: Array<{ id: string; label: string; event?: string }>; submitted?: boolean; instruments?: GamepadInstruments|null; /** Gamepad views: your one or two big buttons beside each pedal in Wheel and Flight. */ cockpit?: Cockpit|null; /** Gamepad views: your game's open menu, shown on this phone. */ menu?: PhoneMenu|null; /** Gamepad, Remote and surface views: the buttons (on a surface, the ids of its keys) that an Android phone's volume buttons press too. */ volumeKeys?: VolumeKeys<string>|null; /** Gamepad and Remote views: the game's name for this player ("P1 RED"), up to 16 printable ASCII characters, shown in place of the name the player typed. */ playerLabel?: string; /** Every kind of view: the game's color for this player as "#rrggbb". The light around the controller takes it. */ playerColor?: string; [key: string]: unknown }
export {remotePointer,remoteAngles,remoteSwing,createRemotePlayer} from './index.js';
export type {RemoteView,Notice,Swing,Flick,RemoteEvent} from './index.js';
/** The oldest Controller+ app this game works with, e.g. { controller: "0.2.0" }, or one per platform: { controller: { ios: "1.4.0", android: "1.5.0" } }. */
export type AppRequirement = ControllerRequirements;
export type RelayRoomLifecycle = "open" | "closing" | "closed";
export type RelaySeatLifecycle = "present" | "removal-pending" | "removed" | "retired";
export interface RelayPeerSignal { playerId: string; link: string; data: Record<string, unknown> }
export interface RelayDeviceInput { playerId: string; input: ControllerInput; seq?: number; wire?: number; at?: number; [field: string]: unknown }
/** Supported extension callbacks; the SDK retains transport and handoff ownership. */
export interface RelayPeerLink {
  readonly open: boolean;
  readonly closed: boolean;
  signal: (data: Record<string, unknown>) => unknown;
  onInput: (bytes: Uint8Array, source: { reliable: boolean }) => void;
  onControl: (frame: Record<string, unknown>) => void;
  onState: (state: string, link?: RelayPeerLink) => void;
  sendControl(frame: Record<string, unknown>): boolean;
  close(notify?: boolean): void;
}
export interface RelayPeerExtension {
  playerId: string;
  linkId: string;
  offer: Record<string, unknown>;
  /** Capabilities from the current accepted description; null before acceptance. */
  readonly extensions: ReadonlySet<string> | null;
  link: RelayPeerLink;
  isActive(): boolean;
  /** Native compatibility only; false for a path-handoff candidate or a stale owner. */
  activateLegacy(): boolean;
}
export interface CreateRoomOptions {
  game: { id: string; name: string; requires?: AppRequirement };
  maxPlayers?: number;
  /** A relay origin to open the room on. Without one, the nearest relay controller.plus lists. */
  relay?: string;
  /** A chooser to share between hosts (src/relays.mjs); by default one per page or program. */
  relays?: import("./relays.js").RelayChooser;
  allowedOrigins?: string[];
  WebSocketImpl?: typeof WebSocket;
  fetchImpl?: typeof fetch;
  /** Cancel pending room setup, including the socket handshake. Once opened, use room.close(). */
  signal?: AbortSignal;
  /** Direct phone links when both sides can (default true). */
  peer?: boolean;
  RTCPeerConnectionImpl?: PeerConnectionConstructor;
  /** Gamepads plugged into this computer become players too (default true). Phones still work if the browser blocks gamepads. */
  localControllers?: boolean;
  requires?: AppRequirement;
  features?: readonly string[];
  /** Additional synchronous validation before any peer ownership changes. Throws fail closed. */
  signalFilter?: (frame: RelayPeerSignal, existing: RelayPeerExtension | null) => boolean;
  /** Synchronous validation before relay input enters SDK history or relay-input callbacks. May normalize frame.input. Throws fail closed. */
  inputFilter?: (frame: RelayDeviceInput) => boolean;
}
export declare function createRoom(options: CreateRoomOptions): Promise<RelayRoom>;
export type Route = "relay" | "direct" | string;
export interface RelayPlayer {
  /** Present includes a disconnected, reserved seat. Old incarnation snapshots become retired. */
  readonly lifecycle: RelaySeatLifecycle;
  id: string;
  name: string;
  connected: boolean;
  source: "phone" | "gamepad";
  link?: number;
  app?: { platform: string; version: string } | null;
  motionRevision?: number | null;
  /** What the phone said it can do when it joined; empty where the relay does not pass it on. */
  capabilities?: readonly string[];
  network?: string;
  route?: Route;
  roundTripMs?: number | null;
  features?: ReadonlySet<Feature>;
  motion?: MotionState;
  connection: PlayerConnection;
  reservedUntil: number|null;
}
export type FeedbackStatus = "played" | "fallback" | "unavailable" | "rate_limited";
/** Hooks may remove seats, close peers or close the room. Retirement stops only work owned by that lifetime. */
export declare class RelayRoom {
  constructor(created: { room: string; joinURL: string; joinCode?: string | null; qrSVG?: string; expires?: string; hostToken: string; endpoint: string }, WebSocketImpl: unknown, options?: Omit<CreateRoomOptions, "game" | "RTCPeerConnectionImpl" | "signal"> & { game?: {id:string;name:string}; RTCPeerConnectionImpl?: unknown });
  /** The room's id on the relay. Not for players to type: show joinCode for that. */
  readonly code: string;
  /** The origin of the relay this room lives on (https://host). */
  readonly relay: string | null;
  readonly joinURL: string;
  /** Six characters a player can type under ENTER CODE instead of scanning; null from a relay that registers none. */
  readonly joinCode: string | null;
  readonly qrSVG: string;
  readonly expires: string;
  readonly players: Map<string, RelayPlayer>;
  readonly session: Session;
  readonly lifecycle: RelayRoomLifecycle;
  /** True once shutdown starts, including during retirement callbacks. */
  readonly closed: boolean;
  /** Runs once before the first signal reaches each new peer. */
  on(type: "peer", callback: (value: RelayPeerExtension) => void): () => void;
  /** Every promotion and retirement, after ownership changes and before old-peer closure. Also fires when the route string is unchanged. */
  on(type: "active-link", callback: (value: { playerId: string; previous: RelayPeerExtension | null; current: RelayPeerExtension | null }) => void): () => void;
  /** Validated socket snapshots, including binary input and duplicate refreshes. Runs before SDK input history changes, even while a peer owns input. */
  on(type: "relay-input", callback: (value: RelayDeviceInput) => void): () => void;
  /** Runs before old input and peer resources are retired for a new socket incarnation. */
  on(type: "reconnect", callback: (value: { playerId: string; previousLink?: number; link?: number }) => void): () => void;
  /** A phone (or a gamepad on this computer) connected; resumed is true when a phone came back to the seat this room kept for it. */
  on(type: "join", callback: (value: { playerId: string; name: string; source: "phone" | "gamepad"; resumed?: boolean; app?: { platform: string; version: string } | null; capabilities?: string[]; network?: string }) => void): () => void;
  /** A phone disconnected; its seat is kept for five minutes. */
  on(type: "leave", callback: (value: { playerId: string; name: string }) => void): () => void;
  /** The same seat is reserved. Pause only this player until join with resumed: true. */
  on(type: "disconnect", callback: (value: PlayerDisconnect) => void): () => void;
  on(type: "player-connection", callback: (value: PlayerConnectionEvent) => void): () => void;
  /** A seat is gone: removed by this room, or expired five minutes after its phone left. */
  on(type: "removed", callback: (value: { playerId: string; name: string; reason: "removed" | "expired" }) => void): () => void;
  /** A phone's answer to feedback sent with an id. Not proof of physical sound or vibration. */
  on(type: "feedback-result", callback: (value: { playerId: string; id: string; status: FeedbackStatus }) => void): () => void;
  on(type: "input", callback: (value: { playerId: string; name?: string; input: ControllerInput; source: "phone" | "gamepad"; time:number; recovered?:boolean }) => void): () => void;
  on(type: "event", callback: (value: { playerId: string; event: string; payload: Record<string, unknown> }) => void): () => void;
  /** How a phone's input travels now, and its measured round trip. */
  on(type: "route", callback: (value: { playerId: string; route: Route; roundTripMs: number | null }) => void): () => void;
  /** A phone switched between Wi-Fi and mobile data. */
  on(type: "status", callback: (value: { playerId: string; name?: string; network?: string; motion?:MotionState }) => void): () => void;
  on(type: "view-result", callback: (value: ViewResult & { playerId:string }) => void): () => void;
  /** A phone's app is older than this game needs; it was told to update. */
  on(type: "outdated", callback: (value: { name: string; app: { platform: string; version: string } | null; minimum: string; url?: string }) => void): () => void;
  on(type: "error", callback: (value: { code?: string; message?: string; [key: string]: unknown }) => void): () => void;
  on(type: "connection", callback: (value: Record<string, unknown>) => void): () => void;
  view(playerId: string, view: PlayerView): void;
  /** Merge into the saved gamepad view at most 20 times a second. False for unknown/non-phone seats. */
  instruments(playerId: string, patch: InstrumentPatch): boolean;
  patchSurface(playerId:string,patch:SurfacePatch):boolean;
  /** True when a retry request was sent for this connected, relayed phone. */
  retryDirect(playerId: string): boolean;
  clock(playerId:string):ClockEstimate|null;
  /** False leaves the state with the caller for retry. */
  state(value: unknown): boolean;
  /** A built-in cue. With options.id the phone answers with feedback-result. */
  feedback(playerId: string, cue: string, options?: { id?: string; volume?: number }): boolean;
  rumble(playerId: string, options?: { low?: number; high?: number; durationMs?: number; id?: string }): boolean;
  /** Tries the active peer first, then the relay. False retains retry responsibility with the caller. */
  stopFeedback(playerId: string, channel?: "all" | "sound" | "vibration"): boolean;
  /** Immediately blocks input, peers and output; retry removal until the roster confirms it. */
  remove(playerId: string): void;
  /**
   * Ends the room on the relay (its phones leave and it stops counting against your network's open
   * rooms), finishes all cleanup, then throws an AggregateError for listener/cleanup failures.
   * With keep: true the room stays open on the relay for a page that attaches to it again.
   * Reentrant and repeated calls are harmless.
   */
  close(options?: { keep?: boolean }): void;
}
