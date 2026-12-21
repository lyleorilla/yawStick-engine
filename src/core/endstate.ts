import { renderFrame, type Shot } from './render.js';
import type { Vec3 } from './rig.js';

export type EndState = {
  shot: string;
  light: string;
  actors: Array<{
    id: string;
    character: string;
    pos: Vec3;
    yaw: number;
    face: string;
    seated: boolean;
    fallen: boolean;
    joints: Record<string, [number, number, number]>;
  }>;
};

export function computeEndState(shot: Shot, ctx: { root?: string; castSeeds?: Record<string, number> } = {}): EndState {
  const frame = renderFrame(shot, shot.duration_s, ctx);
  return {
    shot: shot.id,
    light: frame.light,
    actors: frame.actors.map((a) => ({
      id: a.id,
      character: a.character,
      pos: a.pos,
      yaw: a.yaw,
      face: a.face,
      seated: a.seated,
      fallen: a.fallen,
      joints: a.joints as Record<string, [number, number, number]>,
    })),
  };
}
