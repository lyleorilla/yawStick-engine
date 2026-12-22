import { wrapDeg, type Pose } from './pose.js';
import type { RigJoint, Vec3 } from './rig.js';

export type Seed = number;

export function mulberry32(seed: Seed): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type IdleSway = Partial<Record<RigJoint, Vec3>>;

export function idleSway(t: number, seed: Seed): IdleSway {
  if (!Number.isFinite(t) || !Number.isFinite(seed)) throw new Error('idleSway requires finite t and seed');
  const rng = mulberry32(seed);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const breathe = Math.sin(2 * Math.PI * (t / 3.4) + p1);
  const lean = Math.sin(2 * Math.PI * (t / 6.1) + p2);
  const headSway = Math.sin(2 * Math.PI * (t / 4.7) + p3);
  return {
    torso: [2.2 * breathe, 2.5 * lean, 1.6 * lean],
    head: [1.2 * breathe * breathe, 3.5 * headSway, 1.5 * headSway],
    upper_arm_l: [0, 0, 1.8 * breathe],
    upper_arm_r: [0, 0, -1.8 * breathe],
  };
}

export function blink(t: number, seed: Seed): boolean {
  if (!Number.isFinite(t) || !Number.isFinite(seed)) throw new Error('blink requires finite t and seed');
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const base = 2.4 + rng() * 2.6;
  const phase = rng();
  const w = (base + rng() * 0.9) / 5;
  const k = Math.floor((t / base + phase) / 1);
  const local = (t / base + phase) - k;
  const start = (k % 2 === 0 ? 0.15 : 0.45) + (k % 3) * 0.05;
  return local >= start && local <= start + w;
}

export const FACES = ['happy', 'sad', 'angry', 'shock', 'neutral'] as const;
export type EmoteFace = (typeof FACES)[number];

export type EyeShape = 'round' | 'flat' | 'wide' | 'angry' | 'soft';

export type FaceState = {
  face: EmoteFace;
  eyes: EyeShape;
  browAngle: number;
  restingMouthOpen: number;
  // Mouth corner curve: +1 corners up (happy), -1 corners down (sad),
  // 0 flat. Rendered as two thin angled boxes at the mouth ends.
  mouthCurve: number;
};

const FACE_TABLE: Record<EmoteFace, FaceState> = {
  happy: { face: 'happy', eyes: 'soft', browAngle: -8, restingMouthOpen: 0.14, mouthCurve: 1 },
  sad: { face: 'sad', eyes: 'flat', browAngle: 10, restingMouthOpen: 0.06, mouthCurve: -1 },
  angry: { face: 'angry', eyes: 'angry', browAngle: 16, restingMouthOpen: 0.1, mouthCurve: 0 },
  shock: { face: 'shock', eyes: 'wide', browAngle: -14, restingMouthOpen: 0.28, mouthCurve: 0 },
  neutral: { face: 'neutral', eyes: 'round', browAngle: 0, restingMouthOpen: 0.02, mouthCurve: 0 },
};

export function faceState(face: EmoteFace): FaceState {
  const state = FACE_TABLE[face];
  if (!state) throw new Error(`unknown face "${face}" (expected one of ${FACES.join(', ')})`);
  return state;
}

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function applyIdleLayer(pose: Pose, t: number, seed: Seed): Pose {
  const sway = idleSway(t, seed);
  const out: Pose = { yaw: wrapDeg(pose.yaw), rootOffset: [...pose.rootOffset], joints: {} };
  for (const joint of new Set([...Object.keys(pose.joints), ...Object.keys(sway)]) as Set<RigJoint>) {
    const base = pose.joints[joint] ?? [0, 0, 0];
    const add = sway[joint] ?? [0, 0, 0];
    out.joints[joint] = [base[0] + add[0], base[1] + add[1], base[2] + add[2]];
  }
  return out;
}