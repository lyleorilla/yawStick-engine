import {
  evalKeyframes,
  wrapDeg,
  type PoseClip,
  type Keyframe,
  type Pose,
} from './pose.js';
import type { RigJoint, Vec3 } from './rig.js';

export const ALLOWED_ACTIONS = [
  'idle',
  'walk',
  'run',
  'turn',
  'look',
  'wave',
  'point',
  'talk',
  'sit',
  'stand',
  'jump',
  'fall',
  'cheer',
  'shrug',
  'emote',
] as const;

export type AllowedAction = (typeof ALLOWED_ACTIONS)[number];

export type ClipParams = {
  dur?: number;
  disp?: [number, number];
  yaw0?: number;
  faceYaw?: number;
  headYaw?: number;
  headPitch?: number;
  aimYaw?: number;
  aimPitch?: number;
  to?: Vec3;
  at?: Vec3;
  from?: Vec3;
};

export type WalkMotion = {
  speed: number;
  suggestedDur: number;
  targetYaw: number;
  cycles: number;
  cycle: number;
};

const SPEED = { walk: 1.4, run: 3.0 } as const;
const BASE_CYCLE = { walk: 0.8, run: 0.6 } as const;

function fail(action: string, msg: string): never {
  throw new Error(`${action}: ${msg}`);
}

export function computeWalkMotion(action: 'walk' | 'run', params: ClipParams): WalkMotion {
  if (!params.disp) fail(action, 'missing disp');
  const [dx, dz] = params.disp;
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) fail(action, 'disp must be finite');
  const dist = Math.hypot(dx, dz);
  const speed = SPEED[action];
  const suggestedDur = Math.max(0.5, Math.ceil((dist / speed) * 2) / 2);
  const targetYaw = dist < 1e-9 ? (params.yaw0 ?? 0) : wrapDeg((Math.atan2(-dx, -dz) * 180) / Math.PI);
  const dur = params.dur ?? suggestedDur;
  const cycle = BASE_CYCLE[action];
  const cycles = Math.max(1, Math.round(dur / cycle));
  return { speed, suggestedDur, targetYaw, cycles, cycle };
}

function cycleFrames(dur: number, cycles: number, cycle: number, limb: (ph: number) => Partial<Record<RigJoint, Vec3>>): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let c = 0; c < cycles; c++) {
    for (let s = 0; s < 4; s++) {
      const t = c * cycle + (s * cycle) / 4;
      if (t > dur + 1e-9) break;
      if (c === cycles - 1 && s === 3) continue;
      frames.push({ t, joints: limb(s / 4) });
    }
  }
  const last = frames[frames.length - 1];
  if (last && last.t < dur - 1e-9) {
    frames.push({ t: dur, joints: limb(dur % cycle) });
  } else if (last && Math.abs(last.t - dur) <= 1e-9) {
    last.joints = limb(dur % cycle);
  }
  return frames;
}

const LEG_A = 0.4;
const LEG_B = 0.35;
const DEG = Math.PI / 180;

export function walkTurnSeconds(dur: number): number {
  return Math.min(0.15, dur / 2);
}

function legReach(kDeg: number): number {
  const k = kDeg * DEG;
  return Math.sqrt(LEG_A * LEG_A + LEG_B * LEG_B + 2 * LEG_A * LEG_B * Math.cos(k));
}

function legTurn(kDeg: number): number {
  const k = kDeg * DEG;
  return Math.atan2((LEG_B - LEG_A) * Math.sin(k / 2), (LEG_A + LEG_B) * Math.cos(k / 2));
}

type LegAngles = { thigh: number; knee: number; foot: number };

function stanceLockedLeg(v: number, cycle: number, sag: number, flex: number, psi: number): LegAngles {
  const S = v * cycle / 2;
  let xi: number;
  let kDeg: number;
  if (psi < 0.5) {
    xi = S / 2 - 2 * S * psi;
    kDeg = sag;
  } else {
    const u = (psi - 0.5) * 2;
    xi = -S / 2 + S * u - (S / Math.PI) * Math.sin(2 * Math.PI * u);
    kDeg = sag + flex * Math.sin(Math.PI * u);
  }
  const reach = legReach(kDeg);
  const h = Math.sqrt(Math.max(1e-9, reach * reach - xi * xi));
  const thigh = Math.atan2(xi, h) - kDeg * DEG / 2 - legTurn(kDeg);
  const foot = Math.max(-40, Math.min(40, -(thigh / DEG + kDeg)));
  return { thigh: thigh / DEG, knee: kDeg, foot };
}

function walkClip(action: 'walk' | 'run', params: ClipParams): PoseClip {
  const motion = computeWalkMotion(action, params);
  const dur = params.dur ?? motion.suggestedDur;
  const v = Math.hypot(params.disp?.[0] ?? 0, params.disp?.[1] ?? 0) / Math.max(dur, 1e-6);
  const sag = action === 'walk' ? 8 : 12;
  const flex = action === 'walk' ? 42 : 55;
  const cap = Math.min(BASE_CYCLE[action], (3.0 * legReach(sag)) / Math.max(v, 0.3));
  const cycles = Math.max(1, Math.ceil(dur / cap));
  const cycle = dur / cycles;
  const arm = action === 'walk' ? Math.min(26, 8 + 12 * v) : Math.min(48, 22 + 6 * v);
  const armZ = action === 'walk' ? 6 : 8;
  const y0 = params.yaw0 ?? 0;
  const targetYaw = motion.targetYaw;
  const turnT = walkTurnSeconds(dur);
  const limb = (psi: number): Partial<Record<RigJoint, Vec3>> => {
    const L = stanceLockedLeg(v, cycle, sag, flex, psi);
    const R = stanceLockedLeg(v, cycle, sag, flex, (psi + 0.5) % 1);
    return {
      upper_leg_l: [L.thigh, 0, 0],
      upper_leg_r: [R.thigh, 0, 0],
      lower_leg_l: [L.knee, 0, 0],
      lower_leg_r: [R.knee, 0, 0],
      foot_l: [L.foot, 0, 0],
      foot_r: [R.foot, 0, 0],
      upper_arm_l: [arm * Math.cos(2 * Math.PI * psi), 0, armZ],
      upper_arm_r: [-arm * Math.cos(2 * Math.PI * psi), 0, -armZ],
      lower_arm_l: [10, 0, 0],
      lower_arm_r: [10, 0, 0],
    };
  };
  const frames: Keyframe[] = [];
  for (let s = 0; s < cycles * 16; s++) {
    frames.push({ t: (s * cycle) / 16, joints: limb((s % 16) / 16) });
  }
  const psiEnd = (dur / cycle) % 1;
  frames.push({ t: dur, joints: limb(psiEnd < 1e-9 ? 0 : psiEnd) });
  for (const f of frames) {
    const w = Math.min(1, f.t / turnT);
    f.yaw = wrapDeg(y0 + wrapDeg(targetYaw - y0) * w);
  }
  return { action, duration: dur, frames };
}

function turnClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 0.7;
  const y0 = params.yaw0 ?? 0;
  const target = params.faceYaw ?? fail('turn', 'missing faceYaw');
  const headLead = Math.max(-80, Math.min(80, wrapDeg(target - y0) * 0.25));
  const frames: Keyframe[] = [
    { t: 0, yaw: y0, joints: { head: [0, 0, 0], upper_arm_l: [0, 0, 8], upper_arm_r: [0, 0, -8] }, ease: 'inOut' },
    { t: dur, yaw: wrapDeg(target), joints: { head: [0, headLead, 0], upper_arm_l: [0, 0, 8], upper_arm_r: [0, 0, -8] } },
  ];
  return { action: 'turn', duration: dur, frames };
}

function lookClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 0.6;
  const hy = Math.max(-80, Math.min(80, params.headYaw ?? fail('look', 'missing headYaw')));
  const hp = Math.max(-50, Math.min(50, params.headPitch ?? 0));
  return {
    action: 'look',
    duration: dur,
    frames: [
      { t: 0, joints: { head: [0, 0, 0] }, ease: 'in' },
      { t: dur, joints: { head: [hp, hy, 0] } },
    ],
  };
}

function pointClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.0;
  if (params.aimYaw === undefined || params.aimPitch === undefined) fail('point', 'missing aimYaw/aimPitch');
  const armYaw = wrapDeg(params.aimYaw);
  const pitch = Math.max(-15, Math.min(60, params.aimPitch));
  const upperX = -90 + pitch;
  const lowerX = 0;
  const sideSign = armYaw < 0 ? -1 : 1;
  const upperZ = Math.max(-20, Math.min(30, sideSign * (90 - Math.abs(armYaw))));
  const torsoYaw = Math.max(-35, Math.min(35, armYaw));
  const headYaw = Math.max(-80, Math.min(80, armYaw));
  const pose: Partial<Record<RigJoint, Vec3>> = {
    torso: [0, torsoYaw, 0],
    head: [0, headYaw, 0],
    upper_arm_l: [upperX, 0, upperZ],
    lower_arm_l: [lowerX, 0, 0],
    upper_arm_r: [0, 0, -8],
  };
  return {
    action: 'point',
    duration: dur,
    frames: [
      { t: 0, joints: { upper_arm_l: [0, 0, 8], upper_arm_r: [0, 0, -8] }, ease: 'inOut' },
      { t: dur * 0.3, joints: pose, ease: 'out' },
      { t: dur, joints: pose },
    ],
  };
}

function waveClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  const cycles = Math.max(1, Math.round(dur / 0.4));
  const step = dur / (cycles * 4);
  const frames: Keyframe[] = [];
  for (let s = 0; s <= cycles * 4; s++) {
    const t = s * step;
    if (s > 0 && s % 4 === 0) continue;
    const ph = (t % 0.4) / 0.4;
    const z = 75 + 18 * Math.sin(2 * Math.PI * ph);
    const elbow = 70 + 35 * Math.sin(2 * Math.PI * ph);
    frames.push({
      t,
      joints: {
        upper_arm_l: [0, 0, z],
        lower_arm_l: [elbow, 0, 0],
        upper_arm_r: [0, 0, -6],
      },
    });
  }
  if (frames[frames.length - 1].t < dur) frames.push({ t: dur, joints: frames[0].joints });
  return { action: 'wave', duration: dur, frames };
}

function talkClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  const cycles = Math.max(1, Math.round(dur / 0.5));
  return {
    action: 'talk',
    duration: dur,
    frames: cycleFrames(dur, cycles, 0.5, (ph) => {
      const g = 8 + 6 * Math.sin(2 * Math.PI * ph);
      return {
        head: [2 * Math.sin(2 * Math.PI * ph), 0, 0],
        upper_arm_l: [-g * 0.6, 0, 14],
        lower_arm_l: [55 + g, 0, 0],
        upper_arm_r: [0, 0, -6],
      };
    }),
  };
}

function sitClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.0;
  const seated = {
    rootOffset: [0, -0.24, 0] as Vec3,
    joints: {
      torso: [8, 0, 0],
      upper_leg_l: [-80, 0, 4],
      upper_leg_r: [-80, 0, -4],
      lower_leg_l: [95, 0, 0],
      lower_leg_r: [95, 0, 0],
      foot_l: [15, 0, 0],
      foot_r: [15, 0, 0],
      upper_arm_l: [12, 0, 10],
      lower_arm_l: [35, 0, 0],
      upper_arm_r: [12, 0, -10],
      lower_arm_r: [35, 0, 0],
    } as Partial<Record<RigJoint, Vec3>>,
  };
  return {
    action: 'sit',
    duration: dur,
    frames: [
      { t: 0, rootOffset: [0, 0, 0], joints: {}, ease: 'inOut' },
      { t: dur, rootOffset: seated.rootOffset, joints: seated.joints },
    ],
  };
}

function standClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  return {
    action: 'stand',
    duration: dur,
    frames: [
      { t: 0, rootOffset: [0, -0.24, 0], joints: sitClip({ dur: 0.1 }).frames[1].joints, ease: 'out' },
      { t: dur * 0.6, rootOffset: [0, 0.02, 0], joints: { upper_leg_l: [-6, 0, 0], upper_leg_r: [-6, 0, 0] }, ease: 'inOut' },
      { t: dur, rootOffset: [0, 0, 0], joints: {} },
    ],
  };
}

function jumpClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  const tPeak = dur / 2;
  const h = 0.45;
  return {
    action: 'jump',
    duration: dur,
    frames: [
      { t: 0, rootOffset: [0, 0, 0], joints: {}, ease: 'out' },
      { t: 0.15 * dur, rootOffset: [0, -0.08, 0], joints: { upper_leg_l: [-18, 0, 0], upper_leg_r: [-18, 0, 0], lower_leg_l: [52, 0, 0], lower_leg_r: [52, 0, 0], upper_arm_l: [-35, 0, 8], upper_arm_r: [-35, 0, -8] }, ease: 'out' },
      { t: tPeak, rootOffset: [0, h, 0], joints: { upper_leg_l: [-40, 0, 0], upper_leg_r: [-40, 0, 0], lower_leg_l: [80, 0, 0], lower_leg_r: [80, 0, 0], upper_arm_l: [-120, 0, 12], upper_arm_r: [-120, 0, -12] } },
      { t: 0.85 * dur, rootOffset: [0, 0, 0], joints: { upper_leg_l: [-10, 0, 0], upper_leg_r: [-10, 0, 0], lower_leg_l: [20, 0, 0], lower_leg_r: [20, 0, 0] }, ease: 'in' },
      { t: dur, rootOffset: [0, 0, 0], joints: {} },
    ],
  };
}

function fallClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  const rest = {
    rootOffset: [0, -0.42, 0] as Vec3,
    joints: {
      torso: [45, 0, 0],
      upper_leg_l: [-55, 0, 6],
      upper_leg_r: [-55, 0, -6],
      lower_leg_l: [108, 0, 0],
      lower_leg_r: [108, 0, 0],
      upper_arm_l: [-150, 0, 20],
      lower_arm_l: [30, 0, 0],
      upper_arm_r: [-150, 0, -20],
      lower_arm_r: [30, 0, 0],
      head: [20, 0, 0],
    } as Partial<Record<RigJoint, Vec3>>,
  };
  return {
    action: 'fall',
    duration: dur,
    frames: [
      { t: 0, rootOffset: [0, 0, 0], joints: {}, ease: 'in' },
      { t: 0.45 * dur, rootOffset: [0, -0.2, 0], joints: { torso: [20, 0, 0], upper_leg_l: [-30, 0, 0], upper_leg_r: [-30, 0, 0], lower_leg_l: [55, 0, 0], lower_leg_r: [55, 0, 0] }, ease: 'inOut' },
      { t: dur, rootOffset: rest.rootOffset, joints: rest.joints },
    ],
  };
}

function cheerClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  const cycles = Math.max(1, Math.round(dur / 0.6));
  return {
    action: 'cheer',
    duration: dur,
    frames: cycleFrames(dur, cycles, 0.6, (ph) => {
      const raise = 155 + 20 * Math.sin(2 * Math.PI * ph);
      return {
        torso: [-6, 0, 0],
        head: [-12, 0, 0],
        upper_arm_l: [-raise, 0, 20],
        upper_arm_r: [-raise, 0, -20],
        lower_arm_l: [12, 0, 0],
        lower_arm_r: [12, 0, 0],
      };
    }),
  };
}

function shrugClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.0;
  const cycles = Math.max(1, Math.round(dur / 0.5));
  return {
    action: 'shrug',
    duration: dur,
    frames: cycleFrames(dur, cycles, 0.5, (ph) => {
      const z = 25 + 8 * Math.sin(2 * Math.PI * ph);
      const elbow = 85 + 10 * Math.sin(2 * Math.PI * ph);
      return {
        torso: [-4, 0, 0],
        head: [8, 0, 0],
        upper_arm_l: [0, 0, z],
        lower_arm_l: [elbow, 0, 0],
        upper_arm_r: [0, 0, -z],
        lower_arm_r: [elbow, 0, 0],
      };
    }),
  };
}

function emoteClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 1.2;
  return {
    action: 'emote',
    duration: dur,
    frames: [
      { t: 0, joints: {}, ease: 'inOut' },
      { t: dur * 0.4, joints: { torso: [-6, 0, 0], head: [-8, 0, 0], upper_arm_l: [-30, 0, 18], lower_arm_l: [60, 0, 0], upper_arm_r: [-30, 0, -18], lower_arm_r: [60, 0, 0] }, ease: 'inOut' },
      { t: dur, joints: { torso: [-3, 0, 0], upper_arm_l: [-16, 0, 12], lower_arm_l: [40, 0, 0], upper_arm_r: [-16, 0, -12], lower_arm_r: [40, 0, 0] } },
    ],
  };
}

function idleClip(params: ClipParams): PoseClip {
  const dur = params.dur ?? 2.0;
  return {
    action: 'idle',
    duration: dur,
    frames: [
      { t: 0, joints: {} },
      { t: dur, joints: {} },
    ],
  };
}

const YAW_BAKING = new Set<AllowedAction>(['walk', 'run', 'turn']);

export function buildClip(action: AllowedAction, params: ClipParams = {}): PoseClip {
  const clip = buildClipInner(action, params);
  if (!YAW_BAKING.has(action)) {
    const y0 = wrapDeg(params.yaw0 ?? 0);
    for (const f of clip.frames) f.yaw = y0;
  }
  return clip;
}

function buildClipInner(action: AllowedAction, params: ClipParams): PoseClip {
  switch (action) {
    case 'walk':
      return walkClip('walk', params);
    case 'run':
      return walkClip('run', params);
    case 'turn':
      return turnClip(params);
    case 'look':
      return lookClip(params);
    case 'point':
      return pointClip(params);
    case 'wave':
      return waveClip(params);
    case 'talk':
      return talkClip(params);
    case 'sit':
      return sitClip(params);
    case 'stand':
      return standClip(params);
    case 'jump':
      return jumpClip(params);
    case 'fall':
      return fallClip(params);
    case 'cheer':
      return cheerClip(params);
    case 'shrug':
      return shrugClip(params);
    case 'emote':
      return emoteClip(params);
    case 'idle':
      return idleClip(params);
    default:
      return fail(action as string, 'unknown action');
  }
}

export function blendBetweenClips(a: PoseClip, ta: number, b: PoseClip, tb: number, w: number): Pose {
  const pa = evalKeyframes(a, Math.min(Math.max(ta, 0), a.duration));
  const pb = evalKeyframes(b, Math.min(Math.max(tb, 0), b.duration));
  return blendPoses(pa, pb, w);
}

function blendPoses(a: Pose, b: Pose, w: number): Pose {
  const out: Pose = {
    yaw: wrapDeg(a.yaw + wrapDeg(b.yaw - a.yaw) * w),
    rootOffset: [
      a.rootOffset[0] + (b.rootOffset[0] - a.rootOffset[0]) * w,
      a.rootOffset[1] + (b.rootOffset[1] - a.rootOffset[1]) * w,
      a.rootOffset[2] + (b.rootOffset[2] - a.rootOffset[2]) * w,
    ],
    joints: {},
  };
  for (const joint of new Set([...Object.keys(a.joints), ...Object.keys(b.joints)]) as Set<RigJoint>) {
    const ja = a.joints[joint] ?? [0, 0, 0];
    const jb = b.joints[joint] ?? [0, 0, 0];
    out.joints[joint] = [
      ja[0] + (jb[0] - ja[0]) * w,
      ja[1] + (jb[1] - ja[1]) * w,
      ja[2] + (jb[2] - ja[2]) * w,
    ];
  }
  return out;
}