import type { ControlState } from './index.js';
import type { RelayRoom } from './relay-host.js';
export type Side = 0 | 1;
export interface PickerDevice {
  id: string;
  name: string;
  source: "keyboard" | "phone" | "gamepad";
  input: ControlState;
}
export declare class SidePicker {
  constructor(options?: { keyboard?: boolean; change?: (picker: SidePicker) => void });
  readonly devices: ReadonlyMap<string, PickerDevice>;
  readonly sides: readonly [string | null, string | null];
  readonly ready: boolean;
  readonly playing: boolean;
  get(side: Side): PickerDevice | null;
  input(side: Side): ControlState;
  isOpen(side: Side): boolean;
  join(device: { id: string; name: string; source?: "phone" | "gamepad" }): void;
  leave(id: string): void;
  optionsFor(side: Side): PickerDevice[];
  choose(side: Side, id: string): boolean;
  swap(): void;
  cycle(side: Side, step?: number): void;
  update(id: string, input: ControlState): void;
  start(): boolean;
  reopen(): void;
}
export interface PickerOptions {
  room?: RelayRoom;
  keyboard?: boolean;
  onPlay?: (picker: SidePicker) => void;
  onPause?: (picker: SidePicker) => void;
}
export declare function mountPicker(element: HTMLElement, options?: PickerOptions): SidePicker & { destroy(): void };
