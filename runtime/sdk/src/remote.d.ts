export {AIM_TARGETS,AIM_CORNERS,remoteAim,aimAxis,aimBarrel,aimMap,aimPoint,aimCentre,steadyAim,remoteCentre,RemoteMotion,createRemotePlayer,remotePointer,remoteAngles,remoteSwing,browserOrientation,browserMotion,multiplyQuaternion,rotateVector} from './index.js';
export type {RemoteCentre,RemoteView,GamepadView,Notice,Swing,Flick,RemoteEvent,RemoteSample,RemotePlayer,Quaternion,Vector3} from './index.js';

import type {Quaternion, Vector3, ControlState} from './index.js';
export interface RemoteHandOptions {hand?: 'left' | 'right'; scale?: number;}
/** JSON-serialisable estimate in metres, chest origin, +X right / +Y forward / +Z up. */
export interface RemoteHandState {
  hand: 'left' | 'right'; scale: number; time: number | null;
  shoulder: Vector3; elbow: Vector3; wrist: Vector3; phone: Vector3;
  /** Arm-only phone position, measured offset from it, and final phone velocity (m/s). */
  arm: Vector3; deviation: Vector3; velocity: Vector3; still: boolean;
  orientation: Quaternion; acceleration: Vector3 | null;
  /** Delayed measured-minus-arm acceleration, and the older sample for unequal time steps. */
  residualAcceleration: Vector3 | null;
  history: {time: number; arm: Vector3; phone: Vector3; acceleration: Vector3} | null;
  quietSince: number | null; driftVelocity: Vector3;
}
export function createRemoteHand(options?: RemoteHandOptions): RemoteHandState;
export function centerRemoteHand(state: RemoteHandState): RemoteHandState;
export function updateRemoteHand(state: RemoteHandState, sample: {input: Pick<ControlState, 'motion'>; time: number}): RemoteHandState;
