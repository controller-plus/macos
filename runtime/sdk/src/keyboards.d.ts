export type LayoutID =
  | 'en' | 'tr' | 'de' | 'fr' | 'es' | 'pt' | 'it' | 'nl' | 'sv' | 'no' | 'da' | 'fi'
  | 'pl' | 'cs' | 'sk' | 'hu' | 'ro' | 'hr' | 'sl' | 'sr-Latn' | 'lt' | 'lv' | 'et'
  | 'is' | 'ga' | 'cy' | 'mt' | 'vi' | 'id' | 'ms' | 'tl' | 'sw' | 'ha' | 'yo' | 'az'
  | 'uz-Latn' | 'ru' | 'uk' | 'be' | 'bg' | 'sr' | 'mk' | 'kk' | 'ky' | 'mn' | 'el'
  | 'he' | 'ar' | 'fa' | 'ur' | 'hy' | 'ka' | 'hi' | 'mr' | 'bn' | 'ta' | 'te' | 'gu'
  | 'pa' | 'kn' | 'ml' | 'th' | 'ko' | 'ja' | 'zh';
export type KeyboardScript = 'Latn' | 'Cyrl' | 'Grek' | 'Hebr' | 'Arab' | 'Armn' | 'Geor' | 'Deva' | 'Beng' | 'Taml' | 'Telu' | 'Gujr' | 'Guru' | 'Knda' | 'Mlym' | 'Thai' | 'Hang' | 'Jpan';
export type KeyboardDirection = 'ltr' | 'rtl';
export type KeyboardPage = 'letters' | 'symbols';
export type KeyboardCharset = 'letters' | 'text' | 'digits';
export interface LayoutMetadata {
  readonly id: LayoutID;
  readonly name: string;
  readonly nativeName: string;
  readonly script: KeyboardScript;
  readonly direction: KeyboardDirection;
  readonly needsCandidates?: true;
}
export const LAYOUTS: readonly LayoutMetadata[];
export interface CharacterKey { kind: 'char'; text: string; alt?: readonly string[] }
export interface ControlKey { kind: 'shift' | 'delete' | 'enter' | 'page' | 'language' | 'space'; width?: number }
export type KeyboardKey = CharacterKey | ControlKey;
export interface KeyRowsOptions { charset?: KeyboardCharset; shift?: boolean; page?: KeyboardPage }
export interface KeyboardRows { id: LayoutID; direction: KeyboardDirection; rows: KeyboardKey[][]; pages: KeyboardPage[] }
export interface HangulComposition { initial?: string; medial?: string; final?: string }
export interface TextState { text: string; composing?: { shift?: true; hangul?: HangulComposition } }
/** Non-string and unsupported language tags resolve to English. */
export function layoutFor(language: unknown): LayoutID;
export function keyRows(layoutId?: string, options?: KeyRowsOptions): KeyboardRows;
export function textOf(state?: TextState | null): string;
export function applyKey(state: TextState | null | undefined, key: KeyboardKey | null | undefined, options?: { maxLength?: number }): TextState;
