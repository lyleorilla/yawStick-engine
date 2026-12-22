import assert from 'node:assert/strict';
import test from 'node:test';
import { assetCatalog } from '../src/core/catalog.js';
import { loadAssetDefs } from '../src/core/loader.js';
import { assetBoxes, renderFrame, type Shot } from '../src/core/render.js';
import { shotReport } from '../src/core/report.js';
import { validateShot } from '../src/core/shot.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();
const ALL_ASSETS = assetCatalog(root).map((e) => e.id);

function ctxFor(shot: Shot, cast?: string[]) {
  return {
    assets: loadAssetDefs(root, ALL_ASSETS),
    schema_errors: validateShot(shot, { cast, assets: ALL_ASSETS }).errors,
  };
}

function baseShot(): Shot {
  return {
    id: 't',
    duration_s: 4,
    light: 'day',
    place: [{ id: 'ground', asset: 'ground', pos: [0, 0, 0] }],
    actors: [{ id: 'a', character: 'a', pos: [0, 0, 0] }],
    actions: [],
    camera: [{ t: 0, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 }],
    proposals: [],
  };
}

test('asset box math: identity equals the stored box, scale doubles, rot_y 90 swaps width and depth', () => {
  const shot = baseShot();
  shot.place = [{ id: 'h', asset: 'house_small', pos: [10, 0, -6] }];
  const defs = loadAssetDefs(root, ['house_small']);
  const identity = assetBoxes(shot, defs)[0].box;
  assert.deepEqual(identity.min, [10 - 1.7, 0, -6 - 1.5]);
  assert.deepEqual(identity.max, [10 + 1.7, 2.6, -6 + 1.5]);
  const scaled = assetBoxes({ ...shot, place: [{ id: 'h', asset: 'house_small', pos: [10, 0, -6], scale: 2 }] }, defs)[0].box;
  assert.deepEqual(scaled.min, [10 - 3.4, 0, -6 - 3]);
  assert.deepEqual(scaled.max, [10 + 3.4, 5.2, -6 + 3]);
  const rotated = assetBoxes({ ...shot, place: [{ id: 'h', asset: 'house_small', pos: [10, 0, -6], rot_y: 90 }] }, defs)[0].box;
  assert.ok(Math.abs((rotated.max[0] - rotated.min[0]) - 3) < 1e-9, `width ${rotated.max[0] - rotated.min[0]}`);
  assert.ok(Math.abs((rotated.max[2] - rotated.min[2]) - 3.4) < 1e-9, `depth ${rotated.max[2] - rotated.min[2]}`);
});

test('an actor standing on walkable ground or road never appears in overlaps', () => {
  const shot = baseShot();
  shot.place = [
    { id: 'ground', asset: 'ground', pos: [0, 0, 0] },
    { id: 'road', asset: 'road_straight', pos: [0, 0, 0] },
    { id: 'bench', asset: 'bench', pos: [4, 0, 0] },
  ];
  shot.actors = [
    { id: 'a', character: 'a', pos: [0, 0, 0] },
    { id: 'b', character: 'b', pos: [0.9, 0, 0] },
  ];
  const report = shotReport(shot, ctxFor(shot, ['a', 'b']));
  assert.deepEqual(report.overlaps, [], JSON.stringify(report.overlaps));
  const touching: Shot = { ...shot, actors: [{ id: 'a', character: 'a', pos: [3.4, 0, 0] }] };
  const hit = shotReport(touching, ctxFor(touching, ['a']));
  assert.deepEqual(hit.overlaps, [{ a: 'a', b: 'bench', time: 0 }], JSON.stringify(hit.overlaps));
});

test('speed warnings flag out-of-range walk and run speeds', () => {
  const shot = baseShot();
  shot.actions = [
    { t: 0, actor: 'a', do: 'walk', dur: 1, to: [3, 0, 0] },
    { t: 1.2, actor: 'a', do: 'walk', dur: 1, to: [4.4, 0, 0] },
    { t: 2.4, actor: 'a', do: 'run', dur: 1, to: [2.5, 0, 0] },
  ];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  assert.equal(report.speed_warnings.length, 2, JSON.stringify(report.speed_warnings));
  assert.equal(report.speed_warnings[0].index, 0);
  assert.equal(report.speed_warnings[0].action, 'walk');
  assert.ok(report.speed_warnings[0].speed > 2.0);
  assert.equal(report.speed_warnings[1].index, 2);
  assert.equal(report.speed_warnings[1].action, 'run');
  assert.ok(report.speed_warnings[1].speed < 3.0);
  assert.ok(report.ends_after_duration === false);
});

test('camera inside a non-walkable asset and occluded actors are reported with times', () => {
  const shot = baseShot();
  shot.duration_s = 3;
  shot.place = [
    { id: 'ground', asset: 'ground', pos: [0, 0, 0] },
    { id: 'house', asset: 'house_small', pos: [0, 0, -4] },
    { id: 'actor_house', asset: 'house_small', pos: [0, 0, -8] },
  ];
  shot.actors = [{ id: 'a', character: 'a', pos: [0, 0, -6] }];
  shot.camera = [
    { t: 0, pos: [0, 1.6, 2], look: [0, 1, -6], fov: 40 },
    { t: 3, pos: [0, 1.5, -8], look: [0, 1, -6], fov: 40 },
  ];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  assert.equal(report.camera_inside_asset, true, 'the dolly passes through the house boxes');
  assert.ok(report.occluded_actors.some((o) => o.actor === 'a' && o.asset === 'house'), JSON.stringify(report.occluded_actors));
  assert.ok(report.occluded_actors.every((o) => o.time < 3), JSON.stringify(report.occluded_actors));
  const clear: Shot = {
    ...shot,
    actors: [{ id: 'a', character: 'a', pos: [0, 0, 2] }],
    camera: [{ t: 0, pos: [0, 1.6, 2], look: [0, 1, 2], fov: 40 }],
  };
  const clearReport = shotReport(clear, ctxFor(clear, ['a']));
  assert.equal(clearReport.camera_inside_asset, false);
  assert.deepEqual(clearReport.occluded_actors, [], JSON.stringify(clearReport.occluded_actors));
});

test('root path sampling catches a late overlap and reports its first time', () => {
  const shot = baseShot();
  shot.duration_s = 3;
  shot.place = [
    { id: 'ground', asset: 'ground', pos: [0, 0, 0] },
    { id: 'post', asset: 'lamp_post', pos: [2, 0, 0] },
  ];
  shot.actions = [{ t: 0, actor: 'a', do: 'walk', dur: 3, to: [2, 0, 0] }];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  assert.equal(report.overlaps.length, 1, JSON.stringify(report.overlaps));
  assert.equal(report.overlaps[0].b, 'post');
  assert.ok(report.overlaps[0].time > 1.5, `first hit time should be mid-walk: ${report.overlaps[0].time}`);
});

test('ends_after_duration catches an action running past the shot', () => {
  const shot = baseShot();
  shot.duration_s = 3;
  shot.actions = [{ t: 2, actor: 'a', do: 'wave', dur: 2 }];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  assert.equal(report.ends_after_duration, true);
  const ok = { ...shot, actions: [{ t: 2, actor: 'a', do: 'wave', dur: 1 }] };
  assert.equal(shotReport(ok, ctxFor(ok, ['a'])).ends_after_duration, false);
});

test('talk_mismatch appears in the report for a badly sized talk only', () => {
  const shot = baseShot();
  shot.actions = [{ t: 0, actor: 'a', do: 'talk', dur: 4, line: 'Hi' }];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  assert.equal(report.talk_mismatch.length, 1, JSON.stringify(report.talk_mismatch));
  const good = { ...shot, actions: [{ t: 0, actor: 'a', do: 'talk', dur: 1.0, line: 'Hi' }] };
  assert.deepEqual(shotReport(good, ctxFor(good, ['a'])).talk_mismatch, []);
});

test('an actor that exits frame only at the end shows high start/middle and a failing end', () => {
  const shot = baseShot();
  shot.actions = [{ t: 2, actor: 'a', do: 'walk', dur: 2, to: [2, 0, 0] }];
  const report = shotReport(shot, ctxFor(shot, ['a']));
  const aif = report.actors_in_frame.a;
  assert.ok(aif.start >= 0.9, `start ${aif.start}`);
  assert.ok(aif.middle >= 0.9, `middle ${aif.middle}`);
  assert.ok(aif.end <= 0.1, `end ${aif.end}`);
});

const SLIP_CASES: Array<{ action: 'walk' | 'run'; dist: number; dur: number; tol: number }> = [
  { action: 'walk', dist: 2.0, dur: 2.5, tol: 0.2 },
  { action: 'walk', dist: 4.0, dur: 2.5, tol: 0.35 },
  { action: 'run', dist: 8.0, dur: 2.0, tol: 0.5 },
];

test('planted feet do not slide: worst stance-foot speed stays under measured x1.5 per case', () => {
  const dt = 1 / 60;
  for (const c of SLIP_CASES) {
    const shot = baseShot();
    shot.duration_s = c.dur;
    shot.actions = [{ t: 0, actor: 'a', do: c.action, dur: c.dur, to: [c.dist, 0, 0] }];
    const bodySpeed = c.dist / c.dur;
    let prev: ReturnType<typeof renderFrame> | null = null;
    let sampled = 0;
    let worst = 0;
    for (let t = 0.3; t <= c.dur - 0.05 + 1e-9; t += dt) {
      const frame = renderFrame(shot, Math.min(t, c.dur), ctxFor(shot));
      const actor = frame.actors[0];
      if (prev) {
        const actorPrev = prev.actors[0];
        for (const foot of ['foot_l', 'foot_r'] as const) {
          const other = foot === 'foot_l' ? 'foot_r' : 'foot_l';
          if (actor.positions[foot][1] > actor.positions[other][1] + 1e-6) continue;
          const speed = Math.hypot(
            actor.positions[foot][0] - actorPrev.positions[foot][0],
            actor.positions[foot][2] - actorPrev.positions[foot][2],
          ) / dt;
          sampled++;
          if (speed > worst) worst = speed;
        }
      }
      prev = frame;
    }
    assert.ok(sampled > 80, `${c.action} ${bodySpeed} m/s: sampled only ${sampled} planted-foot steps`);
    assert.ok(
      worst <= c.tol,
      `${c.action} at ${bodySpeed.toFixed(2)} m/s: worst planted-foot speed ${worst.toFixed(3)} m/s exceeds tolerance ${c.tol} m/s`,
    );
    const start = renderFrame(shot, 0, ctxFor(shot)).actors[0].pos;
    const end = renderFrame(shot, c.dur, ctxFor(shot)).actors[0].pos;
    const displacement = Math.hypot(end[0] - start[0], end[2] - start[2]);
    assert.ok(Math.abs(displacement - c.dist) <= 0.01, `${c.action}: root displacement ${displacement} should equal ${c.dist}`);
  }
});
