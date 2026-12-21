import { talkMismatch, validateShot } from './shot.js';
import {
  actorBoxAt,
  boxesIntersect,
  pointInBox,
  pointInFrame,
  rayBoxFirstHit,
  renderFrame,
  type ActorFrame,
  type Box,
  type FrameState,
  type Shot,
} from './render.js';
import { RIG_JOINTS } from './rig.js';
import type { Vec3 } from './rig.js';

export type ReportContext = {
  root?: string;
  cast?: string[];
  assets?: string[];
  castSeeds?: Record<string, number>;
};

export type ShotReport = {
  schema_errors: string[];
  talk_mismatch: string[];
  actors_in_frame: Record<string, { start: number; middle: number; end: number }>;
  camera_inside_asset: boolean;
  overlaps: Array<{ a: string; b: string; time: number }>;
  ends_after_duration: boolean;
  occluded_actors: Array<{ actor: string; asset: string; time: number }>;
  speed_warnings: Array<{ actor: string; index: number; action: string; speed: number }>;
};

export function sampleTimes(shot: Shot): number[] {
  const set = new Set<number>([0, shot.duration_s / 2, shot.duration_s]);
  for (const a of shot.actions) {
    for (let k = 0; k < 5; k++) {
      const t = a.t + (a.dur * k) / 4;
      if (t >= -1e-9 && t <= shot.duration_s + 1e-9) set.add(Math.min(Math.max(t, 0), shot.duration_s));
    }
  }
  for (let k = 0; k < 5; k++) set.add((shot.duration_s * k) / 4);
  return [...set].sort((x, y) => x - y);
}

export function shotReport(shot: Shot, ctx: ReportContext = {}): ShotReport {
  const root = ctx.root;
  const validation = validateShot(shot, { cast: ctx.cast, assets: ctx.assets });
  const times = sampleTimes(shot);
  const frames = new Map<number, FrameState>();
  for (const t of times) frames.set(t, renderFrame(shot, t, { root, castSeeds: ctx.castSeeds }));

  const threeTimes = [0, shot.duration_s / 2, shot.duration_s];
  const actors_in_frame: Record<string, { start: number; middle: number; end: number }> = {};
  for (const actor of shot.actors) {
    actors_in_frame[actor.id] = { start: 0, middle: 0, end: 0 };
  }
  threeTimes.forEach((tt, i) => {
    const key = i === 0 ? 'start' : i === 1 ? 'middle' : 'end';
    const frame = frames.get(threeTimes[i])!;
    for (const actor of frame.actors) {
      const inside = RIG_JOINTS.filter((joint) => pointInFrame(frame.camera, actor.positions[joint])).length;
      actors_in_frame[actor.id][key] = inside / RIG_JOINTS.length;
    }
  });

  const nonWalkable = frames.get(0)!.assets.filter((a) => !a.walkable);
  let camera_inside_asset = false;
  for (const t of times) {
    const frame = frames.get(t)!;
    if (nonWalkable.some((a) => pointInBox(frame.camera.pos, a.box))) {
      camera_inside_asset = true;
      break;
    }
  }

  const overlaps: Array<{ a: string; b: string; time: number }> = [];
  const seenPairs = new Set<string>();
  for (const t of times) {
    const frame = frames.get(t)!;
    for (let i = 0; i < frame.actors.length; i++) {
      const ai = actorBoxAt(frame.actors[i]);
      for (let j = i + 1; j < frame.actors.length; j++) {
        const aj = actorBoxAt(frame.actors[j]);
        const key = `actor:${frame.actors[i].id}|actor:${frame.actors[j].id}`;
        if (!seenPairs.has(key) && boxesIntersect(ai, aj)) {
          seenPairs.add(key);
          overlaps.push({ a: frame.actors[i].id, b: frame.actors[j].id, time: round3(t) });
        }
      }
      for (const asset of nonWalkable) {
        const key = `actor:${frame.actors[i].id}|asset:${asset.id}`;
        if (!seenPairs.has(key) && boxesIntersect(ai, asset.box)) {
          seenPairs.add(key);
          overlaps.push({ a: frame.actors[i].id, b: asset.id, time: round3(t) });
        }
      }
    }
  }
  overlaps.sort((x, y) => x.time - y.time);

  const occluded_actors: Array<{ actor: string; asset: string; time: number }> = [];
  const seenOcclusions = new Set<string>();
  for (const t of times) {
    const frame = frames.get(t)!;
    for (const actor of frame.actors) {
      const target = actor.positions.head;
      const dir: Vec3 = [target[0] - frame.camera.pos[0], target[1] - frame.camera.pos[1], target[2] - frame.camera.pos[2]];
      for (const asset of nonWalkable) {
        if (pointInBox(frame.camera.pos, asset.box)) continue;
        const hit = rayBoxFirstHit(frame.camera.pos, dir, asset.box);
        if (hit !== null && hit < 0.99) {
          const key = `${actor.id}|${asset.id}`;
          if (!seenOcclusions.has(key)) {
            seenOcclusions.add(key);
            occluded_actors.push({ actor: actor.id, asset: asset.id, time: round3(t) });
          }
        }
      }
    }
  }
  occluded_actors.sort((x, y) => x.time - y.time);

  const ends_after_duration = shot.actions.some((a) => a.t + a.dur > shot.duration_s + 1e-9);

  const speed_warnings: ShotReport['speed_warnings'] = [];
  for (const actor of shot.actors) {
    let pos: Vec3 = [...actor.pos] as Vec3;
    shot.actions.forEach((a, index) => {
      if (a.actor !== actor.id) return;
      if (a['do'] === 'walk' || a['do'] === 'run') {
        const to = a.to ?? pos;
        const dist = Math.hypot(to[0] - pos[0], to[1] - pos[1], to[2] - pos[2]);
        const speed = dist / Math.max(a.dur, 1e-6);
        const lo = a['do'] === 'walk' ? 0.8 : 3.0;
        const hi = a['do'] === 'walk' ? 2.0 : 5.0;
        if (speed < lo - 1e-9 || speed > hi + 1e-9) {
          speed_warnings.push({ actor: actor.id, index, action: a['do'], speed: round3(speed) });
        }
        pos = [...to] as Vec3;
      }
    });
  }

  return {
    schema_errors: validation.errors,
    talk_mismatch: talkMismatch(shot as unknown as Record<string, unknown>),
    actors_in_frame,
    camera_inside_asset,
    overlaps,
    ends_after_duration,
    occluded_actors,
    speed_warnings,
  };
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export type { ActorFrame, Box, FrameState };