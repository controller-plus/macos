/** controller.plus: always trusted, the default when no list is known. */
export declare const BUILT_IN_RELAY: "https://controller.plus";
/** The only address a relay list is trusted from. */
export declare const RELAY_DIRECTORY_URL: "https://controller.plus/api/relays";
export declare const RELAY_SOCKET_PATH: "/relay/ws";
export declare const RELAY_HEALTH_PATH: "/relay/health";
export declare const MAX_RELAYS: 64;
export interface RelayTiming {
  maxAgeSeconds: number;
  directoryTimeoutMs: number;
  onDemandMs: number;
  tries: number;
  healthTimeoutMs: number;
  tieMs: number;
  recheckMs: number;
  slowerMs: number;
  strikes: number;
}
export declare const RELAY_TIMING: Readonly<RelayTiming>;
export interface RelayEntry {
  /** 1-32 of a-z, 0-9 and -. */
  readonly id: string;
  /** 1-16 of a-z and -. */
  readonly region: string;
  /** Up to 40 printable characters. */
  readonly name?: string;
  /** https://host[:port] */
  readonly origin: string;
}
export interface RelayDirectoryData {
  readonly v: 1;
  readonly relays: readonly RelayEntry[];
  /** The id of the default relay, or null when the list names none it has. */
  readonly default: string | null;
  readonly maxAgeSeconds: number;
}
/** Text kept between runs: localStorage in a browser, a file on a computer. */
export interface RelayStorage {
  read(): string | null | undefined | Promise<string | null | undefined>;
  write(text: string): void | Promise<void>;
}
export declare function relayOrigin(value: unknown): string | null;
export declare function parseRelayDirectory(value: unknown): RelayDirectoryData | null;
/** wss://host/relay/ws for a relay origin; throws for anything that is not one. */
export declare function relaySocketURL(origin: string): string;
export declare function browserRelayStorage(key?: string): RelayStorage;
export declare function memoryRelayStorage(text?: string | null): RelayStorage;
export interface RelayDirectoryOptions {
  fetchImpl?: typeof fetch;
  storage?: RelayStorage | null;
  now?: () => number;
  timeoutMs?: number;
  onDemandMs?: number;
}
export declare class RelayDirectory {
  constructor(options?: RelayDirectoryOptions);
  load(): Promise<void>;
  readonly directory: RelayDirectoryData | null;
  readonly fetchedAt: number | null;
  readonly relays: readonly RelayEntry[];
  /** No saved list, or one older than its maxAgeSeconds. */
  readonly stale: boolean;
  isTrusted(origin: string): boolean;
  /** At launch: fetch the list when the saved copy is missing or too old. */
  refresh(): Promise<boolean>;
  /** Trusted now, or after fetching the list at once (at most once a minute). */
  trust(origin: string): Promise<boolean>;
  update(options?: { onDemand?: boolean }): Promise<boolean>;
}
export interface MeasureOptions {
  fetchImpl?: typeof fetch;
  tries?: number;
  timeoutMs?: number;
  clock?: () => number;
}
/** The best of `tries` health checks answered with 200, in milliseconds, or null. */
export declare function timeRelayHealth(origin: string, options?: MeasureOptions): Promise<number | null>;
export declare function measureRelays(relays: readonly { origin: string }[], options?: MeasureOptions): Promise<Map<string, number | null>>;
export declare function fastestRelay(relays: readonly { origin: string }[], times: Map<string, number | null>): { origin: string; ms: number } | null;
/** The fastest relay that answered; ties and failures go to defaultOrigin. */
export declare function pickRelay(relays: readonly { origin: string }[], times: Map<string, number | null>, defaultOrigin: string, options?: { tieMs?: number }): string;
export interface RelayChooserOptions {
  directory?: RelayDirectory;
  fetchImpl?: typeof fetch;
  storage?: RelayStorage | null;
  now?: () => number;
  measure?: (relays: readonly RelayEntry[]) => Promise<Map<string, number | null>>;
  timing?: Partial<RelayTiming>;
}
/** The relay a host opens its rooms on: the nearest, kept while it answers. */
export declare class RelayChooser {
  constructor(options?: RelayChooserOptions);
  readonly directory: RelayDirectory;
  readonly current: string | null;
  /** A faster relay to move to once the host's room is empty, or null. */
  readonly due: string | null;
  load(): Promise<void>;
  candidates(): RelayEntry[] | readonly RelayEntry[];
  defaultOrigin(candidates?: readonly RelayEntry[]): string;
  /** The relay for a new room; exclude names one that just failed to open it. */
  choose(options?: { exclude?: string | null }): Promise<string>;
  failed(origin: string): void;
  answered(origin: string): void;
  /** At most every ten minutes: the relay that is due, or null. */
  check(): Promise<string | null>;
}
export declare function sharedRelayDirectory(fetchImpl?: typeof fetch): RelayDirectory;
export declare function sharedRelayChooser(fetchImpl?: typeof fetch): RelayChooser;
