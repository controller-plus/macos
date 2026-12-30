import type { VolumeKeys } from './index.js';
export type { VolumeKeys } from './index.js';
/** Surface builders copy options. Call normalizeSurface before rendering untrusted data. */
export const SURFACE_VERSION: 1;
export const SURFACE_APPS: Readonly<{ ios: '1.0.0'; android: '1.0.0' }>;
export const SURFACE_TEXT_LIMITS: Readonly<{ title: 80; text: 512; sub: 256; label: 96; meterLabel: 24; tip: 256; flash: 120; cover: 80 }>;
export interface SurfaceTextWarning extends RangeError { code: 'surface_text_too_long'; path: string; limit: number; length: number }

/** The normalizer accepts six or eight hex digits. It checks the digits at runtime. */
export type SurfaceColor = `#${string}`;
export type SurfaceTone = 'normal' | 'good' | 'bad' | 'alert' | 'dim';
/** Omit badgeTone for the normal, dark badge. */
export type BadgeTone = 'alert' | 'good';
export type KeyShape = 'round' | 'square' | 'tile' | 'screen' | 'paddle';
export type KeyGesture = 'hold' | 'double';
export type KeyTool = 'color' | 'width' | 'undo' | 'clear';
export type ButtonIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export type KeyColumns = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type SurfaceIcon =
  | 'undo' | 'clear' | 'check' | 'cross' | 'back' | 'next' | 'play' | 'pause'
  | 'up' | 'down' | 'left' | 'right' | 'star' | 'heart' | 'eye' | 'lock' | 'bell'
  | 'mic' | 'mic-off' | 'speaker' | 'speaker-off' | 'volume-up' | 'volume-down'
  | 'plus' | 'minus' | 'skip-next' | 'skip-prev' | 'refresh' | 'gamepad' | 'tab'
  | 'home' | 'camera' | 'chat' | 'dot' | 'keyboard' | 'trackpad'
  /** Drawn by controllers that negotiated `surface-icons-2`; others show the key's label. */
  | 'search' | 'screenshot' | 'copy' | 'paste' | 'cut' | 'save' | 'folder' | 'windows' | 'desktop'
  | 'code' | 'slides' | 'hand' | 'share' | 'call-end' | 'globe' | 'settings' | 'trash' | 'music';
/** Icons drawn only by controllers that negotiated `surface-icons-2`. */
export declare const SURFACE_ICONS_2: readonly SurfaceIcon[];
export type SurfaceImage = `data:image/${'png' | 'gif' | 'jpeg' | 'webp'};base64,${string}`;
export type SurfaceValue = string | number | boolean | null | readonly SurfaceValue[] | { [key: string]: SurfaceValue };
export type SurfacePayload = { [key: string]: SurfaceValue };

export interface LayoutOptions {
  id?: string;
  /** Relative share, clamped to 0–50. */
  weight?: number;
  /** Fixed extent on the parent axis, clamped to 8–2000. */
  size?: number;
}
export interface GroupOptions extends LayoutOptions { gap?: number }
export interface SurfaceTurn { you?: boolean; name?: string; color?: SurfaceColor }
export interface SurfaceTimer { left?: number; total?: number }
export interface SurfaceMeter { label?: string; value?: number; max?: number }
export interface SurfaceFlash { text?: string; tone?: SurfaceTone; id?: string }
export interface SurfacePages { index?: number; count?: number }
export interface SurfaceQuick { id: string; label: string; icon: SurfaceIcon; event: string; payload?: SurfacePayload }
export interface LCDOptions extends LayoutOptions {
  /** A named round event key below MENU. Negotiate surface-quick before sending. */
  quick?: SurfaceQuick;
  title?: string;
  text?: string;
  sub?: string;
  timer?: SurfaceTimer;
  meter?: SurfaceMeter;
  tips?: readonly string[];
  flash?: SurfaceFlash;
  entry?: boolean;
  secret?: boolean;
  cover?: string;
  pages?: SurfacePages;
  tone?: SurfaceTone;
}
export interface KeyOptions {
  /** Defaults to key-N when normalized. */
  id?: string;
  label?: string;
  icon?: SurfaceIcon;
  color?: SurfaceColor;
  event?: string;
  payload?: SurfacePayload;
  button?: ButtonIndex;
  toggle?: string;
  send?: string;
  selected?: boolean;
  disabled?: boolean;
  /** Filled glass on screen keys only. Requires color. */
  fill?: boolean;
  badge?: string;
  badgeTone?: BadgeTone;
  gestures?: readonly KeyGesture[];
  /** Fire on press, then after 400 ms every 60 ms until released or cancelled. */
  repeat?: boolean;
  /** Brush-dot size, clamped to 1–24; this is not a layout extent. */
  size?: number;
  /** Accepted by normalization; current renderers do not draw key images. */
  image?: SurfaceImage;
}
export type SurfaceKey = KeyOptions & (
  | { tool?: undefined; value?: SurfaceValue }
  | { tool: 'color'; value?: SurfaceColor | null }
  | { tool: 'width' | 'undo' | 'clear'; value?: number }
);
export interface KeysOptions extends LayoutOptions { shape?: KeyShape; columns?: KeyColumns }
export interface CanvasInk { value?: number; max?: number }
export interface CanvasOptions extends LayoutOptions {
  aspect?: number;
  event?: string;
  enabled?: boolean;
  clearEvent?: string;
  undoEvent?: string;
  ink?: CanvasInk | null;
}
export type KeyboardCharset = 'letters' | 'text' | 'digits';
export interface KeyboardSubmit { event?: string; label?: string }
export interface KeyboardOptions extends LayoutOptions {
  language?: string;
  charset?: KeyboardCharset;
  maxLength?: number;
  slots?: number;
  submit?: KeyboardSubmit;
  /** Immediate ordered edits {deleteBefore, text} or real {key}; requires surface-keyboard-live. */
  input?: { event: string };
  enabled?: boolean;
}
export interface TrackpadOptions extends LayoutOptions {
  event?: string;
  clickEvent?: string;
  scrollEvent?: string;
  /** Optional contact lifecycle event: { fingers: 0..5, cancelled?: true }. */
  touchEvent?: string;
  enabled?: boolean;
}
export type RowNode = GroupOptions & { type: 'row'; children: readonly SurfaceNode[] };
export type ColumnNode = GroupOptions & { type: 'column'; children: readonly SurfaceNode[] };
export type SpacerNode = LayoutOptions & { type: 'spacer' };
export type LCDNode = LCDOptions & { type: 'lcd' };
export type KeysNode = KeysOptions & { type: 'keys'; keys: readonly SurfaceKey[] };
export type CanvasNode = CanvasOptions & { type: 'canvas' };
export type KeyboardNode = KeyboardOptions & { type: 'keyboard' };
export type TrackpadNode = TrackpadOptions & { type: 'trackpad' };
export type SurfaceLeaf = LCDNode | KeysNode | CanvasNode | KeyboardNode | TrackpadNode;
export type SurfaceNode = RowNode | ColumnNode | SpacerNode | SurfaceLeaf;
export interface SurfaceDescription<Node extends SurfaceNode = SurfaceNode> {
  v: 1;
  id: string;
  root: Node;
  turn?: SurfaceTurn;
  accent?: SurfaceColor;
}
export type LegacyView = { kind: string; [key: string]: unknown };
export type WaitingView = { kind: 'waiting'; title: string; text: string };
export interface SurfaceOptions {
  id: string | number;
  root: SurfaceNode;
  turn?: SurfaceTurn | null;
  accent?: SurfaceColor | null;
  /** Opaque metadata. No builder or compatibility helper enforces this field. */
  minApp?: unknown;
  /** Feedback used by this game; older controllers ignore this hint. */
  feedback?: Array<'rumble' | 'sound'>;
  /** Ids of keys on this surface that an Android phone's volume buttons press too. Browsers and iPhones ignore it. */
  volumeKeys?: VolumeKeys<string> | null;
}
export type SurfaceView = {
  /** Optional view receipt ID (1–64 characters), distinct from surface.id. */
  id?: string;
  kind: 'surface';
  surface: SurfaceDescription;
  minApp?: unknown;
  legacy?: LegacyView;
  feedback?: Array<'rumble' | 'sound'>;
  volumeKeys?: VolumeKeys<string> | null;
};
export interface DrawingToolsOptions {
  colors?: readonly SurfaceColor[];
  widths?: readonly number[];
  undo?: boolean;
  clear?: boolean;
}
export function surface(options: SurfaceOptions): SurfaceView;
export function row(children: readonly SurfaceNode[], options?: GroupOptions): RowNode;
export function column(children: readonly SurfaceNode[], options?: GroupOptions): ColumnNode;
export function spacer(options?: LayoutOptions): SpacerNode;
export function lcd(options?: LCDOptions): LCDNode;
export function keys(list: readonly SurfaceKey[], options?: KeysOptions): KeysNode;
export function canvas(options?: CanvasOptions): CanvasNode;
export function keyboard(options?: KeyboardOptions): KeyboardNode;
export function trackpad(options?: TrackpadOptions): TrackpadNode;
export function drawingTools(options?: DrawingToolsOptions): SurfaceKey[];

/** Normalized nodes have defaults that builders alone do not supply. */
export type NormalizedSurfaceKey = Omit<KeyOptions, 'id' | 'label' | 'payload'> & {
  id: string;
  label: string;
  /** Payload objects are retained without validation, including arrays. */
  payload?: object;
} & (
  | { tool?: undefined; value?: string }
  | { tool: 'color'; value: SurfaceColor | null }
  | { tool: 'width' | 'undo' | 'clear'; value: number }
);
export type NormalizedLayout = LayoutOptions & { weight: number };
export type NormalizedLCDNode = NormalizedLayout & Omit<LCDNode, 'timer' | 'meter' | 'flash' | 'pages'> & {
  title: string; text: string; sub: string;
  timer?: Required<SurfaceTimer>;
  meter?: Required<SurfaceMeter>;
  flash?: Required<SurfaceFlash>;
  pages?: Required<SurfacePages>;
};
export type NormalizedKeysNode = NormalizedLayout & Omit<KeysNode, 'keys'> & {
  keys: NormalizedSurfaceKey[];
  shape: KeyShape;
};
export type NormalizedCanvasNode = NormalizedLayout & CanvasNode & {
  aspect: number; event: string; enabled: boolean; ink: Required<CanvasInk> | null;
};
export type NormalizedKeyboardNode = NormalizedLayout & KeyboardNode & {
  language: string; charset: KeyboardCharset; maxLength: number;
  submit: Required<KeyboardSubmit>; enabled: boolean;
};
export type NormalizedTrackpadNode = NormalizedLayout & TrackpadNode & {
  event: string; clickEvent: string; scrollEvent: string; enabled: boolean;
};
export type NormalizedSurfaceLeaf = NormalizedLCDNode | NormalizedKeysNode | NormalizedCanvasNode | NormalizedKeyboardNode | NormalizedTrackpadNode;
export type NormalizedSurfaceNode =
  | (NormalizedLayout & { type: 'row' | 'column'; gap: number; children: NormalizedSurfaceNode[] })
  | (NormalizedLayout & { type: 'spacer' })
  | NormalizedSurfaceLeaf;
export interface NormalizedSurfaceDescription {
  v: 1;
  id: string;
  root: NormalizedSurfaceNode;
  turn?: Required<SurfaceTurn>;
  accent?: SurfaceColor;
}
export function normalizeSurface(input: unknown, options?: { onWarning?: ((warning: SurfaceTextWarning) => void) | null; strict?: boolean }): NormalizedSurfaceDescription | null;

export type Rect = [x: number, y: number, width: number, height: number];
export type Point = [x: number, y: number];
export interface SurfaceFit { size: readonly [width: number, height: number]; side: number; bottom: number }
/** `square` marks a nearly square phone, such as an opened foldable. */
export function surfaceFit(width: number, height: number, insets?: { left?: number; right?: number; bottom?: number }): SurfaceFit & { scale: number; corner: number; square: boolean };
/** The controller's body around every part, with black all round it. */
export function surfaceBody(fit: SurfaceFit): Rect;
export interface SurfacePart<Node = SurfaceLeaf> { node: Node; rect: Rect; path: string; menu?: true }
export interface SurfaceLayout<Node = SurfaceLeaf> { content: Rect; parts: SurfacePart<Node>[] }
export function layoutSurface(desc: NormalizedSurfaceDescription, fit: SurfaceFit): SurfaceLayout<NormalizedSurfaceLeaf>;
export function layoutSurface(desc: SurfaceDescription, fit: SurfaceFit): SurfaceLayout;
export interface KeyPlacement<Key = SurfaceKey> { key: Key; rect: Rect }
export function keyboardGrid<Key extends { kind: string; width?: number }>(rows: readonly (readonly Key[])[], rect: readonly [number, number, number, number], options?: { direction?: 'ltr' | 'rtl' }): KeyPlacement<Key>[];
export function keyGrid<Key>(part: { keys: readonly Key[]; columns?: number; shape?: KeyShape }, rect: readonly [number, number, number, number]): KeyPlacement<Key>[];
export function keyTray(part: { keys: readonly unknown[]; columns?: number; shape?: KeyShape }, rect: readonly [number, number, number, number]): Rect;
export function hitSurface<Node>(layout: SurfaceLayout<Node>, point: readonly [number, number]): SurfacePart<Node> | null;
export function timerLeft(timer: { left: number }, receivedAt: number, now: number): number;
export interface SurfaceApp { platform?: string; version?: string }
export function supportsSurfaces(app?: SurfaceApp | null): boolean;
export type AsSurface<View> = View extends { kind: infer Kind }
  ? Kind extends 'waiting' | 'choices' ? SurfaceView & { legacy: View }
    : 'waiting' extends Kind ? View | (SurfaceView & { legacy: View })
      : 'choices' extends Kind ? View | (SurfaceView & { legacy: View }) : View
  : View;
export type CompatibleView<View> = View extends { kind: 'surface' }
  ? Omit<View, 'legacy'> | (View extends { legacy?: infer Legacy } ? NonNullable<Legacy> : never) | WaitingView
  : View | AsSurface<View>;
export function viewFor<const View>(view: View, app?: SurfaceApp | null, options?: { viewResults?: boolean }): CompatibleView<View>;
export function asSurface<const View>(view: View): AsSurface<View>;

export interface SurfacePartPatch {
  title?: string | null; text?: string | null; sub?: string | null;
  meter?: SurfaceMeter | null; flash?: SurfaceFlash | null;
}
export interface SurfaceKeyPatch {
  label?: string | null; badge?: string | null; badgeTone?: BadgeTone | 'normal' | null;
  selected?: boolean | null; disabled?: boolean | null; color?: SurfaceColor | null;
}
export interface SurfacePatch {
  surface: string;
  parts?: Record<string, SurfacePartPatch>;
  keys?: Record<string, SurfaceKeyPatch>;
}
export function validateSurfacePatch(value: unknown): SurfacePatch;
export function mergeSurfacePatch<View>(view: View, patch: SurfacePatch): View | null;
