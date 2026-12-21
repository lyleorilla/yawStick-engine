import assert from 'node:assert/strict';
import test from 'node:test';
import { loadAssetDefs } from '../src/core/loader.js';
import { renderFrame, pointInFrame, type Shot } from '../src/core/render.js';
import { RIG_JOINTS } from '../src/core/rig.js';
import { DEFAULT_BLEND_SECONDS } from '../src/core/pose.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();

function ctxFor(shot: Shot) {
  return { assets: loadAssetDefs(root, shot.place.map((p) => p.asset)) };
}

const BASE: Shot = {
  id: 't',
  duration_s: 4,
  light: 'day',
  place: [{ id: 'ground', asset: 'ground', pos: [0, 0, 0] }],
  actors: [{ id: 'a', character: 'a', pos: [0, 0, 0] }],
  actions: [],
  camera: [{ t: 0, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 }],
  proposals: [],
};

function clone(shot: Shot): Shot {
  return JSON.parse(JSON.stringify(shot)) as Shot;
}

function frameFraction(shot: Shot, actorId: string, t: number): number {
  const frame = renderFrame(shot, t, ctxFor(shot));
  const actor = frame.actors.find((a) => a.id === actorId)!;
  const inside = RIG_JOINTS.filter((j) => pointInFrame(frame.camera, actor.positions[j])).length;
  return inside / RIG_JOINTS.length;
}

test('vertical fov with 9:16 aspect: actor at the look target is fully in frame, at x=2.5 fully out', () => {
  const inShot = clone(BASE);
  assert.ok(frameFraction(inShot, 'a', 0.5) >= 0.95, `expected about 1, got ${frameFraction(inShot, 'a', 0.5)}`);
  const outShot = clone(BASE);
  outShot.actors[0].pos = [2.5, 0, 0];
  assert.ok(frameFraction(outShot, 'a', 0.5) <= 0.05, `expected about 0, got ${frameFraction(outShot, 'a', 0.5)}`);
});

test('walk with a concurrent talk keeps root motion from walk and mouth from talk', () => {
  const shot = clone(BASE);
  shot.actors[0].pos = [0, 0, 0];
  shot.actions = [
    { t: 0, actor: 'a', do: 'walk', dur: 2, to: [2, 0, 0] },
    { t: 0, actor: 'a', do: 'talk', dur: 1.5, line: 'Hello there friend' },
  ];
  const frame = renderFrame(shot, 1.0, ctxFor(shot));
  const actor = frame.actors[0];
  assert.equal(actor.action, 'walk');
  assert.ok(actor.pos[0] > 0.9 && actor.pos[0] < 1.1, `root motion from walk: ${actor.pos[0]}`);
  const talking = renderFrame(shot, 1.125, ctxFor(shot)).actors[0];
  assert.equal(talking.action, 'walk', 'the talk overlay does not replace the walk action');
  assert.ok(talking.mouthOpen > 0.4, `mouth openness mid-syllable from talk: ${talking.mouthOpen}`);
  const quiet = renderFrame(shot, 1.9, ctxFor(shot));
  assert.ok(quiet.actors[0].mouthOpen < talking.mouthOpen, 'mouth returns to resting after the talk');
  assert.equal(quiet.actors[0].action, 'walk', 'talk overlay ends before the walk');
});

test('talk alone plays its own gesture clip', () => {
  const shot = clone(BASE);
  shot.actions = [{ t: 0, actor: 'a', do: 'talk', dur: 1.5, line: 'Hi' }];
  const frame = renderFrame(shot, 1.0, ctxFor(shot));
  assert.equal(frame.actors[0].action, 'talk');
  assert.ok(frame.actors[0].joints.lower_arm_l !== undefined, 'gesture clip bends the arm');
});

test('no active action: position holds at the last to; sit and fall persist until stand', () => {
  const walk = clone(BASE);
  walk.actions = [{ t: 0, actor: 'a', do: 'walk', dur: 1, to: [2, 0, 0] }];
  const afterWalk = renderFrame(walk, 3, ctxFor(walk));
  assert.deepEqual(afterWalk.actors[0].pos, [2, 0, 0]);
  assert.equal(afterWalk.actors[0].action, null);
  assert.equal(afterWalk.actors[0].seated, false);

  const sit = clone(BASE);
  sit.actions = [{ t: 0, actor: 'a', do: 'sit', dur: 1 }];
  const afterSit = renderFrame(sit, 3, ctxFor(sit));
  assert.equal(afterSit.actors[0].seated, true);
  assert.ok(afterSit.actors[0].positions.hips[1] < 0.7, `seated root height ${afterSit.actors[0].positions.hips[1]}`);

  const sitStand = clone(BASE);
  sitStand.duration_s = 3;
  sitStand.actions = [
    { t: 0, actor: 'a', do: 'sit', dur: 1 },
    { t: 1.2, actor: 'a', do: 'stand', dur: 1.2 },
  ];
  const afterStand = renderFrame(sitStand, 2.9, ctxFor(sitStand));
  assert.equal(afterStand.actors[0].seated, false);
  assert.ok(afterStand.actors[0].positions.hips[1] > 0.8, `standing root height ${afterStand.actors[0].positions.hips[1]}`);

  const fall = clone(BASE);
  fall.actions = [{ t: 0, actor: 'a', do: 'fall', dur: 1.2 }];
  const afterFall = renderFrame(fall, 3, ctxFor(fall));
  assert.equal(afterFall.actors[0].fallen, true);
  const fallStand = clone(BASE);
  fallStand.duration_s = 3;
  fallStand.actions = [
    { t: 0, actor: 'a', do: 'fall', dur: 1.2 },
    { t: 1.4, actor: 'a', do: 'stand', dur: 1.2 },
  ];
  assert.equal(renderFrame(fallStand, 2.9, ctxFor(fallStand)).actors[0].fallen, false);
});

test('consecutive body actions blend over 0.15 s so walk to wave does not pop', () => {
  const shot = clone(BASE);
  shot.actions = [
    { t: 0, actor: 'a', do: 'walk', dur: 1, to: [1, 0, 0] },
    { t: 1, actor: 'a', do: 'wave', dur: 1 },
  ];
  const before = renderFrame(shot, 0.999, ctxFor(shot)).actors[0].joints.upper_arm_l![2];
  const justAfter = renderFrame(shot, 1.02, ctxFor(shot)).actors[0].joints.upper_arm_l![2];
  assert.equal(DEFAULT_BLEND_SECONDS, 0.15);
  assert.ok(Math.abs(justAfter - before) < 12, `blend continuity: ${before} -> ${justAfter}`);
  const midBlend = renderFrame(shot, 1.075, ctxFor(shot)).actors[0].joints.upper_arm_l![2];
  assert.ok(midBlend < 60, `mid-blend should be between walk and wave: ${midBlend}`);
  const waved = renderFrame(shot, 1.16, ctxFor(shot)).actors[0].joints.upper_arm_l![2];
  assert.ok(waved > 60, `fully blended into the wave: ${waved}`);
});

test('FrameState is JSON-serializable, finite and deterministic', () => {
  const shot = clone(BASE);
  shot.actions = [
    { t: 0, actor: 'a', do: 'walk', dur: 2, to: [2, 0, 0] },
    { t: 0, actor: 'a', do: 'talk', dur: 1.5, line: 'Hello there friend' },
    { t: 2.2, actor: 'a', do: 'emote', dur: 1, face: 'happy' },
  ];
  for (const t of [0, 0.7, 1.4, 2.4, 3.3, 4]) {
    const a = renderFrame(shot, t, ctxFor(shot));
    const b = renderFrame(shot, t, ctxFor(shot));
    assert.deepEqual(a, b, `deterministic at t=${t}`);
    const round = JSON.parse(JSON.stringify(a)) as unknown;
    assert.deepEqual(a, round, `json round-trip at t=${t}`);
  }
  const text = JSON.stringify(renderFrame(shot, 1.1, ctxFor(shot)));
  assert.ok(!text.includes('NaN') && !text.includes('Infinity') && !text.includes('null'), 'no NaN/Infinity/null leaks');
});

test('camera interpolates with the destination ease and clamps to the shot', () => {
  const shot = clone(BASE);
  shot.duration_s = 2;
  shot.camera = [
    { t: 0, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 },
    { t: 2, pos: [0, 1.6, 5], look: [0, 1, 0], fov: 50, ease: 'in' },
  ];
  const mid = renderFrame(shot, 1, ctxFor(shot)).camera;
  assert.ok(mid.pos[2] > 5.74 && mid.pos[2] < 5.9, `ease-in holds back early: ${mid.pos[2]}`);
  assert.ok(mid.fov > 40 && mid.fov < 43, `fov mostly holds early: ${mid.fov}`);
  assert.deepEqual(renderFrame(shot, 5, ctxFor(shot)).camera.pos, [0, 1.6, 5], 'clamped past the end');
  assert.deepEqual(renderFrame(shot, -1, ctxFor(shot)).camera.pos, [0, 1.6, 6], 'clamped before the start');
});
