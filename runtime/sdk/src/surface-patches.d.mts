import type { SurfacePatch } from './surface.js';
export function supportsSurfacePatch(features: Set<string> | readonly string[], patch?: SurfacePatch): boolean;
export function combineSurfacePatches(previous: SurfacePatch | null | undefined, patch: SurfacePatch): SurfacePatch;
export class SurfacePatchUpdates {
  constructor(send: (playerId: string, patch: SurfacePatch) => void, options?: {
    now?: () => number;
    later?: (callback: () => void, delay: number) => unknown;
    cancel?: (timer: unknown) => void;
  });
  update(playerId: string, patch: SurfacePatch, commit?: () => void): void;
  cancelPending(playerId: string): void;
  forget(playerId: string): void;
  close(): void;
}
