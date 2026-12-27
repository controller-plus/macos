import type { ControlState, InputOptions } from './index.js';
export const WIRE_VERSION: 1;
export const KIND: Readonly<{ INPUT: 1; PING: 2; PONG: 3; RELAYED: 4 }>;
export class WireError extends Error { readonly code: 'invalid_binary'; constructor(message: string) }
export type BinaryData = ArrayBuffer | ArrayBufferView;
export function isBinaryFrame(data: string | BinaryData): boolean;
export function frameKind(data: BinaryData): number;
export function encodeInput(input: ControlState, seq: number, options?: InputOptions): Uint8Array;
export function decodeInput(data: BinaryData, options?: { timing?: boolean }): { seq: number; input: ControlState; at?: number };
export function encodePing(id: number, roundTripMs?: number | null): Uint8Array;
export function decodePing(data: BinaryData): { id: number; roundTripMs: number | null };
export function encodePong(id: number): Uint8Array;
export function decodePong(data: BinaryData): { id: number };
export function encodeRelayed(playerId: string, frame: BinaryData): Uint8Array;
export function decodeRelayed(data: BinaryData): { playerId: string; frame: Uint8Array };
export function recoveryState(previous: ControlState | null, next: ControlState): ControlState | undefined;
export function seqNewer(a: number, b: number): boolean;
export const RELEASE_COPIES_MS: readonly number[];
export interface PacerTimers {
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}
export class InputPacer {
  constructor(options: PacerTimers & { send: (bytes: Uint8Array, options: { repeat: boolean; edge: boolean }) => void });
  readonly state: ControlState;
  readonly sentAt?: number;
  configure(options?: { minIntervalMs?: number; repeatsMs?: readonly number[]; refreshMs?: number; settleMs?: number }): void;
  update(input: ControlState, options?: InputOptions): boolean;
  flush(options?: InputOptions): void;
  reset(): void;
  stop(): void;
}
export class InputTrack {
  constructor(options?: { staleMs?: number; now?: () => number });
  readonly seq: number | null;
  readonly input: ControlState;
  readonly recovered: boolean;
  readonly recoveryInput: ControlState | undefined;
  apply(seq: number, input: ControlState): boolean;
  set(input: ControlState): void;
  restart(): void;
  stale(): boolean;
}
