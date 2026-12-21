import { RIG_JOINTS, RIG_OFFSETS, type RigJoint, type Vec3 } from './rig.js';

export type Pose = {
  yaw: number;
  rootOffset: Vec3;
  joints: Partial<Record<RigJoint, Vec3>>;
};

export type Keyframe = {
  t: number;
  yaw?: number;
  rootOffset?: Vec3;
  joints?: Partial<Record<RigJoint, Vec3>>;
  ease?: 'linear' | 'in' | 'out' | 'inOut';
};

export type PoseClip = {
  action: string;
  duration: number;
  frames: Keyframe[];
};

export type PoseSnapshot = {
  pose: Pose;
  positions: Record<RigJoint, Vec3>;
};

export const DEFAULT_BLEND_SECONDS = 0.15;
export const MAX_YAW_DEG = 180;

export function neutralPose(yaw = 0): Pose {
  return { yaw, rootOffset: [0, 0, 0], joints: {} };
}

export function isFiniteVec3(v: Vec3): boolean {
  return v.every((n) => Number.isFinite(n));
}

export function wrapDeg(a: number): number {
  let w = ((a + 180) % 360 + 360) % 360 - 180;
  if (w === -180) w = 180;
  return w;
}

function lerp(a: number, b: number, w: number): number {
  return a + (b - a) * w;
}

function lerpWrap(a: number, b: number, w: number): number {
  return wrapDeg(a + wrapDeg(b - a) * w);
}

function lerpVec3(a: Vec3, b: Vec3, w: number): Vec3 {
  return [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)];
}

export function applyEase(w: number, ease: Keyframe['ease']): number {
  if (!ease || ease === 'linear') return w;
  if (ease === 'in') return w * w;
  if (ease === 'out') return 1 - (1 - w) * (1 - w);
  return w < 0.5 ? 2 * w * w : 1 - Math.pow(-2 * w + 2, 2) / 2;
}

function rotateVec3(rot: Vec3, v: Vec3): Vec3 {
  const [sx, cx] = [Math.sin((rot[0] * Math.PI) / 180), Math.cos((rot[0] * Math.PI) / 180)];
  const [sy, cy] = [Math.sin((rot[1] * Math.PI) / 180), Math.cos((rot[1] * Math.PI) / 180)];
  const [sz, cz] = [Math.sin((rot[2] * Math.PI) / 180), Math.cos((rot[2] * Math.PI) / 180)];
  const x = cz * cy * v[0] + (cz * sy * sx - sz * cx) * v[1] + (cz * sy * cx + sz * sx) * v[2];
  const y = sz * cy * v[0] + (sz * sy * sx + cz * cx) * v[1] + (sz * sy * cx - cz * sx) * v[2];
  const z = -sy * v[0] + cy * sx * v[1] + cy * cx * v[2];
  return [x, y, z];
}

function chainRotations(parent: Vec3, child: Vec3): Vec3 {
  return [
    parent[0] + child[0],
    parent[1] + child[1],
    parent[2] + child[2],
  ];
}

export function evalKeyframes(clip: PoseClip, t: number): Pose {
  if (!(t >= 0 && t <= clip.duration)) throw new Error(`${clip.action}: t=${t} outside clip 0..${clip.duration}`);
  const frames = [...clip.frames].sort((a, b) => a.t - b.t);
  if (frames.length === 0) throw new Error(`${clip.action}: clip has no keyframes`);
  let i = 0;
  while (i < frames.length - 1 && frames[i + 1].t <= t) i++;
  const a = frames[i];
  const b = frames[Math.min(i + 1, frames.length - 1)];
  const span = b.t - a.t;
  const w = span <= 0 ? 0 : applyEase((t - a.t) / span, a.ease);
  const pose: Pose = {
    yaw: a.yaw !== undefined && b.yaw !== undefined ? lerpWrap(a.yaw, b.yaw, w) : (a.yaw ?? b.yaw ?? 0),
    rootOffset: a.rootOffset && b.rootOffset ? lerpVec3(a.rootOffset, b.rootOffset, w) : (a.rootOffset ?? b.rootOffset ?? [0, 0, 0]),
    joints: {},
  };
  const joints = new Set([...Object.keys(a.joints ?? {}), ...Object.keys(b.joints ?? {})] as RigJoint[]);
  for (const joint of joints) {
    const ja = a.joints?.[joint] ?? [0, 0, 0];
    const jb = b.joints?.[joint] ?? [0, 0, 0];
    pose.joints[joint] = lerpVec3(ja, jb, w);
  }
  return pose;
}

export function blendPose(a: Pose, b: Pose, w: number): Pose {
  const k = Math.min(1, Math.max(0, w));
  const out: Pose = {
    yaw: lerpWrap(a.yaw, b.yaw, k),
    rootOffset: lerpVec3(a.rootOffset, b.rootOffset, k),
    joints: {},
  };
  const joints = new Set([...Object.keys(a.joints), ...Object.keys(b.joints)] as RigJoint[]);
  for (const joint of joints) {
    out.joints[joint] = lerpVec3(a.joints[joint] ?? [0, 0, 0], b.joints[joint] ?? [0, 0, 0], k);
  }
  return out;
}

export const FK_ORDER: RigJoint[] = (() => {
  const done = new Set<RigJoint>();
  const order: RigJoint[] = [];
  while (order.length < RIG_JOINTS.length) {
    for (const joint of RIG_JOINTS) {
      if (done.has(joint)) continue;
      const parent = RIG_OFFSETS[joint].parent;
      if (parent === null || done.has(parent)) {
        done.add(joint);
        order.push(joint);
      }
    }
  }
  return order;
})();

export function forwardKinematics(pose: Pose, standingHeight: number, actorPos: Vec3): Record<RigJoint, Vec3> {
  const worldRot: Partial<Record<RigJoint, Vec3>> = {};
  const positions: Partial<Record<RigJoint, Vec3>> = {};
  const root: Vec3 = [
    actorPos[0],
    standingHeight + pose.rootOffset[1] + 0.87,
    actorPos[2],
  ];
  for (const joint of FK_ORDER) {
    const entry = RIG_OFFSETS[joint];
    const own = pose.joints[joint] ?? [0, 0, 0];
    if (entry.parent === null) {
      worldRot[joint] = chainRotations([0, pose.yaw, 0], own);
      positions[joint] = root;
      continue;
    }
    const parentRot = worldRot[entry.parent]!;
    worldRot[joint] = chainRotations(parentRot, rotateVec3(parentRot, own));
    positions[joint] = [
      positions[entry.parent]![0] + rotateVec3(parentRot, entry.offset)[0],
      positions[entry.parent]![1] + rotateVec3(parentRot, entry.offset)[1],
      positions[entry.parent]![2] + rotateVec3(parentRot, entry.offset)[2],
    ];
  }
  return positions as Record<RigJoint, Vec3>;
}

export function evalPoseClip(clip: PoseClip, t: number, actorPos: Vec3): PoseSnapshot {
  const pose = evalKeyframes(clip, t);
  return { pose, positions: forwardKinematics(pose, 0, actorPos) };
}

export function poseHasFiniteValues(pose: Pose): boolean {
  if (!Number.isFinite(pose.yaw) || !isFiniteVec3(pose.rootOffset)) return false;
  for (const rot of Object.values(pose.joints)) {
    if (!rot || !isFiniteVec3(rot)) return false;
  }
  return true;
}

export { lerp, lerpWrap, lerpVec3, rotateVec3 };