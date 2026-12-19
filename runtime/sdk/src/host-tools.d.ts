import type { ControlState } from "./index.js";
export { validateFeedback } from "./index.js";

export type WireBytes = ArrayBuffer | ArrayBufferView;
/** Additional native protocol constraints may be checked after this SDK check. */
export declare function validSignal(data: unknown): boolean;
export declare const KIND: Readonly<{ INPUT: 1; PING: 2; PONG: 3; RELAYED: 4 }>;
/** Flag 32 requires timing: true; malformed frames throw. */
export declare function decodeInput(data: WireBytes, options?: { timing?: boolean }): { seq: number; input: ControlState; at?: number };
export declare function encodeInput(input: ControlState, seq: number, options?: { at?: number }): Uint8Array;
export declare function decodePing(data: WireBytes): { id: number; roundTripMs: number | null };
export declare function encodePong(id: number): Uint8Array;
export declare function frameKind(data: WireBytes): number;
/** True when a is newer than b in the wrapping uint16 sequence. */
export declare function seqNewer(a: number, b: number): boolean;
