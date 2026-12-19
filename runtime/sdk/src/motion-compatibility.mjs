import { applyInput } from "./protocol.mjs";

/** The meaning of motion on today's wire. Absence in an old hello means revision 1. */
export const MOTION_REVISION = 1;
export function motionRevision(value) {
  if (value === undefined) return MOTION_REVISION;
  return Number.isSafeInteger(value) && value >= 1 && value <= 65535 ? value : null;
}

/**
 * Return motion in the host's revision-1 units, or null for an unsupported revision.
 * Future conversions belong here, before games or the host-side hand model see input.
 * Never interpret an unknown coordinate system as today's one.
 */
export function normalizeMotion(motion, revision = MOTION_REVISION) {
  if (revision !== MOTION_REVISION || motion === undefined || motion === null) return null;
  return applyInput(null, { seq: 0, motion }).motion;
}

export function normalizeMotionInput(input, revision = MOTION_REVISION) {
  const { motion, ...controls } = input;
  const normalized = normalizeMotion(motion, revision);
  return normalized === null ? controls : { ...controls, motion: normalized };
}
