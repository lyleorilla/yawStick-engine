import { DEFAULT_BLEND_SECONDS, applyEase, blendPose, evalKeyframes, forwardKinematics, lerpWrap, neutralPose, wrapDeg, type Pose } from './pose.js';
import { buildClip, walkTurnSeconds, type ClipParams } from './clips.js';
import { applyIdleLayer, blink, faceState, type EmoteFace } from './life.js';
import { talkOpenness, talkTiming } from './mouth.js';
import type { AssetDef } from './catalog.js';
import type { RigJoint, Vec3 } from './rig.js';

export type Box = { min: Vec3; max: Vec3 };

export type ShotAction = {
  t: number;
  actor: string;
  do: string;
  dur: number;
  to?: Vec3;
  at?: Vec3 | string;
  face_toward?: Vec3 | string;
  line?: string;
  face?: string;
};

export type ShotActor = { id: string; character: string; pos: Vec3; face?: string };
export type ShotPlace = { id: string; asset: string; pos: Vec3; rot_y?: number; scale?: number };
export type ShotCameraKey = { t: number; pos: Vec3; look: Vec3; fov: number; ease?: 'linear' | 'in' | 'out' | 'inOut' };

export type Shot = {
  id: string;
  duration_s: number;
  light: string;
  place: ShotPlace[];
  actors: ShotActor[];
  actions: ShotAction[];
  camera: ShotCameraKey[];
  proposals?: unknown[];
};

export type FrameContext = {
  assets: Record<string, AssetDef>;
  castSeeds?: Record<string, number>;
};

export type ActorFrame = {
  id: string;
  character: string;
  pos: Vec3;
  yaw: number;
  joints: Partial<Record<RigJoint, Vec3>>;
  positions: Record<RigJoint, Vec3>;
  face: string;
  eyesOpen: number;
  mouthOpen: number;
  seated: boolean;
  fallen: boolean;
  action: string | null;
};

export type FrameState = {
  t: number;
  duration_s: number;
  light: string;
  camera: { pos: Vec3; look: Vec3; fov: number };
  actors: ActorFrame[];
  assets: Array<{ id: string; asset: string; pos: Vec3; rot_y: number; scale: number; box: Box; walkable: boolean }>;
};

export const OVERLAY_ACTIONS = new Set(['talk', 'emote', 'look']);
export const FRAME_ASPECT = 9 / 16;

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function lerp(a: number, b: number, w: number): number {
  return a + (b - a) * w;
}

function lerpVec(a: Vec3, b: Vec3, w: number): Vec3 {
  return [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)];
}

function stringHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function aimYawAbs(from: Vec3, to: Vec3): number {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  if (Math.abs(dx) < 1e-9 && Math.abs(dz) < 1e-9) return 0;
  return wrapDeg((Math.atan2(-dx, -dz) * 180) / Math.PI);
}

export function yawToward(from: Vec3, to: Vec3): number {
  return aimYawAbs(from, to);
}

export function assetBoxes(shot: Shot, defs: Record<string, AssetDef>): FrameState['assets'] {
  return shot.place.map((p) => {
    const def = defs[p.asset];
    if (!def) throw new Error(`asset definition missing for "${p.asset}" — pass it in FrameContext.assets`);
    const scale = p.scale ?? 1;
    const rotY = ((p.rot_y ?? 0) * Math.PI) / 180;
    const [w, h, d] = [def.bbox[0] * scale, def.bbox[1] * scale, def.bbox[2] * scale];
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const cx of [-w / 2, w / 2]) {
      for (const cy of [0, h]) {
        for (const cz of [-d / 2, d / 2]) {
          const wx = p.pos[0] + cx * cos + cz * sin;
          const wz = p.pos[2] + -cx * sin + cz * cos;
          const wy = p.pos[1] + cy;
          min[0] = Math.min(min[0], wx);
          max[0] = Math.max(max[0], wx);
          min[1] = Math.min(min[1], wy);
          max[1] = Math.max(max[1], wy);
          min[2] = Math.min(min[2], wz);
          max[2] = Math.max(max[2], wz);
        }
      }
    }
    return { id: p.id, asset: p.asset, pos: [...p.pos] as Vec3, rot_y: p.rot_y ?? 0, scale, box: { min, max }, walkable: def.walkable };
  });
}

export function boxCenter(box: Box): Vec3 {
  return [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
}

function resolveAim(
  target: Vec3 | string | undefined,
  actorPositions: Map<string, Vec3>,
  assets: FrameState['assets'],
): Vec3 | null {
  if (target === undefined) return null;
  if (typeof target === 'string') {
    const actorPos = actorPositions.get(target);
    if (actorPos) return actorPos;
    const place = assets.find((a) => a.id === target);
    if (place) return boxCenter(place.box);
    return null;
  }
  return isVec3(target) ? target : null;
}

type SequencedAction = {
  action: ShotAction;
  index: number;
  startPos: Vec3;
  startYaw: number;
  clip: ReturnType<typeof buildClip>;
};

function sequenceActor(shot: Shot, actor: ShotActor, assets: FrameState['assets'], actorPositions: Map<string, Vec3>): SequencedAction[] {
  const actions = shot.actions
    .map((a, index) => ({ a, index }))
    .filter(({ a }) => a.actor === actor.id && !OVERLAY_ACTIONS.has(a['do']))
    .sort((x, y) => x.a.t - y.a.t);
  const out: SequencedAction[] = [];
  let pos = [...actor.pos] as Vec3;
  let yaw = 0;
  for (const { a, index } of actions) {
    const params: ClipParams = { dur: a.dur, yaw0: wrapDeg(yaw) };
    if (a['do'] === 'walk' || a['do'] === 'run') {
      const to = a.to ?? pos;
      params.disp = [to[0] - pos[0], to[2] - pos[2]];
    }
    if (a['do'] === 'turn') {
      const target = resolveAim(a.face_toward, actorPositions, assets);
      params.faceYaw = target ? yawToward(pos, target) : yaw;
    }
    if (a['do'] === 'point') {
      const target = resolveAim(a.at, actorPositions, assets);
      if (target) {
        params.aimYaw = wrapDeg(aimYawAbs(pos, target) - yaw);
        const horiz = Math.hypot(target[0] - pos[0], target[2] - pos[2]);
        params.aimPitch = (Math.atan2(target[1] - 1.35, Math.max(horiz, 0.05)) * 180) / Math.PI;
      } else {
        params.aimYaw = 0;
        params.aimPitch = 0;
      }
    }
    const clip = buildClip(a['do'] as never, params);
    out.push({ action: a, index, startPos: [...pos] as Vec3, startYaw: wrapDeg(yaw), clip });
    if (a['do'] === 'walk' || a['do'] === 'run') {
      pos = [...(a.to ?? pos)] as Vec3;
      yaw = yawToward(out[out.length - 1].startPos, pos);
    } else if (a['do'] === 'turn') {
      yaw = wrapDeg(params.faceYaw ?? yaw);
    }
  }
  return out;
}

function poseForSequence(seq: SequencedAction, t: number): Pose {
  const localT = Math.min(Math.max(t - seq.action.t, 0), seq.clip.duration);
  return evalKeyframes(seq.clip, localT);
}

export function renderFrame(shot: Shot, t: number, ctx: FrameContext): FrameState {
  const tc = Math.min(Math.max(t, 0), shot.duration_s);
  const assets = assetBoxes(shot, ctx.assets);
  const actorIds = new Set(shot.actors.map((a) => a.id));

  const motionPass = new Map<string, { pos: Vec3; yaw: number; seqs: SequencedAction[] }>();
  for (const actor of shot.actors) {
    const seqs = sequenceActor(shot, actor, assets, new Map(shot.actors.map((a) => [a.id, a.pos])));
    let pos = [...actor.pos] as Vec3;
    let yaw = 0;
    for (const seq of seqs) {
      const a = seq.action;
      if (a.t > tc) break;
      if ((a['do'] === 'walk' || a['do'] === 'run') && isVec3(a.to)) {
        const w = Math.min(1, (tc - a.t) / a.dur);
        pos = lerpVec(seq.startPos, a.to, w);
        yaw = lerpWrap(seq.startYaw, yawToward(seq.startPos, a.to), Math.min(1, (tc - a.t) / walkTurnSeconds(a.dur)));
        if (w >= 1) {
          pos = [...a.to] as Vec3;
          yaw = yawToward(seq.startPos, a.to);
        }
      } else if (a['do'] === 'turn') {
        const target = resolveAim(a.face_toward, motionPassPoses(motionPass), assets);
        const targetYaw = target ? yawToward(pos, target) : seq.startYaw;
        const w = Math.min(1, (tc - a.t) / a.dur);
        yaw = lerpWrap(seq.startYaw, targetYaw, w);
      }
    }
    motionPass.set(actor.id, { pos, yaw, seqs });
  }

  function motionPassPoses(m: Map<string, { pos: Vec3; yaw: number; seqs: SequencedAction[] }>): Map<string, Vec3> {
    return new Map([...m.entries()].map(([id, v]) => [id, v.pos]));
  }

  const actors: ActorFrame[] = [];
  for (const actor of shot.actors) {
    const motion = motionPass.get(actor.id)!;
    const charSeed = ctx.castSeeds?.[actor.character] ?? stringHash(actor.character);
    const overlays = shot.actions
      .map((a, index) => ({ a, index }))
      .filter(({ a }) => a.actor === actor.id && OVERLAY_ACTIONS.has(a['do']))
      .sort((x, y) => x.a.t - y.a.t);
    const look = [...overlays].reverse().find(({ a }) => a['do'] === 'look' && a.t <= tc && tc < a.t + a.dur);
    const emote = [...overlays].reverse().find(({ a }) => a['do'] === 'emote' && a.t <= tc && tc < a.t + a.dur);
    const talk = [...overlays].reverse().find(({ a }) => a['do'] === 'talk' && a.t <= tc && tc < a.t + a.dur);

    const activeSeq = [...motion.seqs].reverse().find((s) => s.action.t <= tc);
    const activeStillRunning = activeSeq !== undefined && tc < activeSeq.action.t + activeSeq.action.dur;
    let pose: Pose;
    let seated = false;
    let fallen = false;
    let idleStanding = false;
    let actionName: string | null = null;

    if (activeSeq && activeStillRunning) {
      actionName = activeSeq.action['do'];
      pose = poseForSequence(activeSeq, tc);
      const seqPos = motion.seqs.indexOf(activeSeq);
      const sinceStart = tc - activeSeq.action.t;
      if (sinceStart < DEFAULT_BLEND_SECONDS) {
        const prev = seqPos > 0 ? motion.seqs[seqPos - 1] : null;
        const from = prev ? evalKeyframes(prev.clip, prev.clip.duration) : neutralPose(activeSeq.startYaw);
        pose = blendPose(from, pose, Math.max(0, sinceStart) / DEFAULT_BLEND_SECONDS);
      }
      if (actionName === 'sit') seated = true;
      if (actionName === 'fall') fallen = true;
    } else if (!activeSeq) {
      pose = neutralPose(wrapDeg(motion.yaw));
      idleStanding = true;
      actionName = null;
    } else {
      const last = activeSeq;
      if (last.action['do'] === 'sit') {
        pose = evalKeyframes(last.clip, last.clip.duration);
        seated = true;
        actionName = 'sit';
      } else if (last.action['do'] === 'fall') {
        pose = evalKeyframes(last.clip, last.clip.duration);
        fallen = true;
        actionName = 'fall';
      } else {
        pose = neutralPose(wrapDeg(motion.yaw));
        idleStanding = true;
        actionName = null;
      }
    }

    if (talk && idleStanding) {
      const params: ClipParams = { dur: talk.a.dur, yaw0: wrapDeg(motion.yaw) };
      const gesture = buildClip('talk', params);
      const localT = Math.min(Math.max(tc - talk.a.t, 0), gesture.duration);
      const gesturePose = evalKeyframes(gesture, localT);
      const w = Math.min(1, (tc - talk.a.t) / DEFAULT_BLEND_SECONDS);
      pose = blendPose(pose, gesturePose, w);
      actionName = actionName ?? 'talk';
      seated = false;
      fallen = false;
      idleStanding = false;
    }

    if (look) {
      const target = resolveAim(look.a.at, motionPassPoses(motionPass), assets);
      if (target) {
        const headYaw = Math.max(-80, Math.min(80, wrapDeg(aimYawAbs(motion.pos, target) - motion.yaw)));
        const horiz = Math.hypot(target[0] - motion.pos[0], target[2] - motion.pos[2]);
        const headPitch = Math.max(-50, Math.min(50, (Math.atan2(target[1] - 1.57, Math.max(horiz, 0.05)) * 180) / Math.PI));
        pose = { ...pose, joints: { ...pose.joints, head: [headPitch, headYaw, 0] } };
      }
    }

    if (idleStanding) {
      pose = applyIdleLayer(pose, tc, charSeed + stringHash(actor.id));
    }

    const faceName = (emote?.a.face ?? actor.face ?? 'neutral') as EmoteFace;
    const look2 = faceState(faceName);
    const seedFor = (index: number): number => (charSeed ^ stringHash(actor.id)) + index * 7919;
    let mouthOpen = look2.restingMouthOpen;
    if (talk) {
      const timing = talkTiming(talk.a.line ?? '', talk.a.dur);
      mouthOpen = Math.max(mouthOpen, talkOpenness(tc - talk.a.t, timing, seedFor(talk.index)));
    }

    const positions = forwardKinematics(pose, 0, motion.pos);
    actors.push({
      id: actor.id,
      character: actor.character,
      pos: [...motion.pos] as Vec3,
      yaw: wrapDeg(pose.yaw),
      joints: JSON.parse(JSON.stringify(pose.joints)) as Partial<Record<RigJoint, Vec3>>,
      positions,
      face: faceName,
      eyesOpen: blink(tc, charSeed + stringHash(actor.id)) ? 0 : 1,
      mouthOpen,
      seated,
      fallen,
      action: actionName,
    });
  }

  return {
    t: tc,
    duration_s: shot.duration_s,
    light: shot.light,
    camera: cameraAt(shot, tc),
    actors,
    assets,
  };
}

export function cameraAt(shot: Shot, t: number): { pos: Vec3; look: Vec3; fov: number } {
  const cams = [...shot.camera].sort((a, b) => a.t - b.t);
  const tc = Math.min(Math.max(t, 0), shot.duration_s);
  let i = 0;
  while (i < cams.length - 1 && cams[i + 1].t <= tc) i++;
  const a = cams[i];
  const b = cams[Math.min(i + 1, cams.length - 1)];
  const span = b.t - a.t;
  const w = span <= 0 ? 0 : applyEase((tc - a.t) / span, b.ease);
  return {
    pos: lerpVec(a.pos, b.pos, w),
    look: lerpVec(a.look, b.look, w),
    fov: lerp(a.fov, b.fov, w),
  };
}

export function pointInFrame(cam: { pos: Vec3; look: Vec3; fov: number }, p: Vec3): boolean {
  const fwd = normalize(sub(cam.look, cam.pos));
  const right = normalize(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  const d = sub(p, cam.pos);
  const z = dot(d, fwd);
  if (z <= 0.05) return false;
  const halfH = z * Math.tan((cam.fov / 2) * (Math.PI / 180));
  const halfW = halfH * FRAME_ASPECT;
  const x = dot(d, right);
  const y = dot(d, up);
  return Math.abs(x) <= halfW && Math.abs(y) <= halfH;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function pointInBox(p: Vec3, box: Box): boolean {
  return p[0] >= box.min[0] && p[0] <= box.max[0] && p[1] >= box.min[1] && p[1] <= box.max[1] && p[2] >= box.min[2] && p[2] <= box.max[2];
}

export function rayBoxFirstHit(origin: Vec3, dir: Vec3, box: Box): number | null {
  let tmin = 0;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const d = dir[i];
    if (Math.abs(d) < 1e-12) {
      if (origin[i] < box.min[i] || origin[i] > box.max[i]) return null;
      continue;
    }
    let t1 = (box.min[i] - origin[i]) / d;
    let t2 = (box.max[i] - origin[i]) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

export function actorBoxAt(frame: ActorFrame): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of Object.values(frame.positions)) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max };
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return a.min[0] <= b.max[0] && a.max[0] >= b.min[0] && a.min[1] <= b.max[1] && a.max[1] >= b.min[1] && a.min[2] <= b.max[2] && a.max[2] >= b.min[2];
}